#!/usr/bin/env bash
# Gate 9: two processes that run the round at once start one run.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-09.sh
# It drives the built sous on the fake programs in a temporary home (world.sh), in Tokyo time, which
# has whole hours. Two (then three) `sous _round --at <time>` processes start at once with the same
# time, each in a process of its own. The workflow runs in a worktree, the default place, and the
# project's post-checkout hook logs a line and sleeps two seconds, so the first round is still
# starting its run when the others read the entry. The script records when each process started
# and ended, to show they overlapped. Then it runs the test that covers the gate. Output goes to
# the terminal and to docs/proof/schedules/gate-09/run.log. It exits non-zero when any step fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-09"
mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0
WORLD_TZ=Asia/Tokyo
trap drop_worlds EXIT

step() {
  local name="$1"; shift
  echo "== $name" | tee -a "$LOG"
  if "$@" >>"$LOG" 2>&1; then
    echo "   ok" | tee -a "$LOG"
  else
    echo "   FAILED (exit $?)" | tee -a "$LOG"
    failed=1
  fi
}

# Runs test files through the temp-HOME wrapper. It fails when no test ran or any failed, so a
# name pattern that matches nothing does not pass.
cli_test() {
  local tmp; tmp=$(mktemp "${TMPDIR:-/tmp}/sous-proof-test.XXXXXX")
  (cd "$ROOT/packages/cli" && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test "$@") > "$tmp" 2>&1
  local code=$?
  cat "$tmp"
  local passed; passed=$(sed -n 's/^ℹ pass \([0-9]*\)$/\1/p' "$tmp")
  rm -f "$tmp"
  [ "$code" = 0 ] && [ "${passed:-0}" -gt 0 ]
}

echo "# gate 09, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

FINISH='[{"calls":[{"tool":"handoff","args":{"to":"done","message":"Found none."}}],"answer":"Done."}]'

# want_eq <label> <got> <want>
want_eq() { if [ "$2" = "$3" ]; then echo "     $1: $2"; else echo "     WANT $1: $3"; echo "     got: $2"; return 1; fi; }

now_s() { perl -MTime::HiRes=time -e 'printf "%.3f\n", time'; }

# at_once <n> <ms>: starts n `sous _round --at <ms as ISO>` at once, waits for all, and prints each
# one's exit code, times and output. Sets IDS to every id they printed, one per line.
IDS=""
at_once() {
  local n=$1 at; at=$(iso "$2")
  local i
  echo "   $n processes at once: sous _round --at $at"
  for i in $(seq 1 "$n"); do
    (
      now_s > "$W/out/r$i.start"
      S sous _round --at "$at" > "$W/out/r$i.out" 2> "$W/out/r$i.err"
      echo $? > "$W/out/r$i.code"
      now_s > "$W/out/r$i.end"
    ) &
  done
  wait
  local bad=0
  IDS=""
  for i in $(seq 1 "$n"); do
    echo "     process $i: started $(cat "$W/out/r$i.start"), ended $(cat "$W/out/r$i.end"), exit $(cat "$W/out/r$i.code"), stdout [$(tr '\n' ' ' < "$W/out/r$i.out" | sed 's/ $//')], stderr [$(cat "$W/out/r$i.err")]"
    [ "$(cat "$W/out/r$i.code")" = 0 ] || bad=1
    [ -s "$W/out/r$i.err" ] && bad=1
    IDS="$IDS$(cat "$W/out/r$i.out")"$'\n'
  done
  IDS=$(printf '%s' "$IDS" | grep . || true)
  [ "$bad" = 0 ] || { echo "     WANT each process to exit 0 with nothing on stderr"; return 1; }
}

# overlapped <n>: every process started before any of them ended, so all n ran at once, and each
# process that started nothing ended before the one that started the run, so it read the entry
# while that run was still starting.
overlapped() {
  "$NODE" -e '
const fs=require("fs");const [dir,n]=process.argv.slice(1);
const t=[...Array(+n)].map((_,i)=>({s:+fs.readFileSync(`${dir}/r${i+1}.start`,"utf8"),e:+fs.readFileSync(`${dir}/r${i+1}.end`,"utf8"),fired:fs.readFileSync(`${dir}/r${i+1}.out`,"utf8").trim()!==""}));
const lastStart=Math.max(...t.map(x=>x.s)),firstEnd=Math.min(...t.map(x=>x.e));
console.log(`     the last start was ${(firstEnd-lastStart).toFixed(3)} s before the first end`);
const winner=t.find(x=>x.fired);const early=winner?t.filter(x=>!x.fired).every(x=>x.e<winner.e):false;
if(winner)console.log(`     the processes that started nothing ended ${t.filter(x=>!x.fired).map(x=>(winner.e-x.e).toFixed(3)+" s").join(" and ")} before the one that started the run`);
process.exit(lastStart<firstEnd&&early?0:1)' "$W/out" "$1" \
    && echo "     the processes overlapped" || { echo "     WANT the processes to overlap, and the ones that started nothing to end first"; return 1; }
}

case_two_at_once() {
  new_world
  workflow scout <<'EOF'
---
on:
  schedule: "0 * * * *"
team:
  scout:
    to: [done]
---
Look for tickets.
EOF
  echo "$FINISH" | rules
  local hook="$W/project/.git/hooks/post-checkout"
  printf '#!/bin/sh\necho "checkout $(date +%%s)" >> "%s"\nsleep 2\n' "$W/hook.log" > "$hook"
  chmod +x "$hook"
  echo "   the post-checkout hook logs a line and sleeps 2 s"
  local P; P=$(cd "$W/project" && pwd -P)
  call schedule on scout; want_code 0 || return 1
  local h1; h1=$(next_step "$(handled scout)" "$HOUR")

  local m
  for m in "$h1:2" "$((h1 + HOUR)):3"; do
    local minute=${m%%:*} n=${m##*:}
    : > "$W/hook.log"
    at_once "$n" $((minute + 5 * MINUTE)) || return 1
    overlapped "$n" || return 1
    want_eq "ids across the $n processes" "$(printf '%s' "$IDS" | grep -c .)" 1 || return 1
    local id=$IDS
    want_eq "run $id's mark" "$(record "$id" r.schedule)" "$("$NODE" -e 'console.log(JSON.stringify({project:process.argv[1],workflow:"scout",minute:process.argv[2]}))' "$P" "$(iso "$minute")")" || return 1
    want_eq "the entry's lastRun" "$(entry scout e.lastRun)" "\"$id\"" || return 1
    want_eq "the entry's handled" "$(entry scout e.handled)" "\"$(iso "$minute")\"" || return 1
    want_eq "skips" "$(entry scout 'e.skips ?? []')" "[]" || return 1
    want_eq "worktree checkouts, from the hook" "$(grep -c . "$W/hook.log")" 1 || return 1
    want_eq "run $id's place" "$(record "$id" r.place)" '"worktree"' || return 1
    call wait "$id" --timeout 30; want_code 0 || return 1
  done
  echo "   the home holds the two runs, one per hour"
  [ "$(runs_in_home | grep -c .)" = 2 ] && echo "     runs in the home: $(runs_in_home | tr '\n' ' ')" || { echo "     WANT two runs in the home, got: $(runs_in_home | tr '\n' ' ')"; return 1; }
}
step "two _round processes at once start one run for the hour, while the worktree is slow to make; three at once at the next hour start one more" case_two_at_once

step "round-race.test.ts" cli_test test/round-race.test.ts

if [ "$failed" = 0 ]; then echo "gate 09: all steps passed" | tee -a "$LOG"; else echo "gate 09: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
