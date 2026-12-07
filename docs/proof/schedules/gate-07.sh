#!/usr/bin/env bash
# Gate 7: the owner's example holds. An hourly triager starts two bugfix runs and ends. At the next
# hour the bugfix runs still go, and the triager fires. A round is skipped only while the last
# triager runs or waits, and the skip is recorded with its reason.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-07.sh
# It drives the built sous on the fake programs in a temporary home (world.sh), in Tokyo time, which
# has whole hours. Each hour is `sous _round --at <the top of the hour>`, worked out from the
# `handled` that `sous schedule on` wrote. The triager's turn runs `sous run bugfix` twice in its
# shell, as a model's Bash call would, and hands to done. The bugfix turns hold until the script
# writes a release file, so they go on for every hour of the story. Then it runs the tests that
# cover the gate. Output goes to the terminal and to docs/proof/schedules/gate-07/run.log. It exits
# non-zero when any step fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-07"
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

echo "# gate 07, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

# A time in Tokyo as YYYY-MM-DD HH:MM, as the list prints it.
tokyo() { "$NODE" -e 'const d=new Date(+process.argv[1]+9*3600000),p=n=>String(n).padStart(2,"0");console.log(`${d.getUTCFullYear()}-${p(d.getUTCMonth()+1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`)' "$1"; }

# want_eq <label> <got> <want>
want_eq() { if [ "$2" = "$3" ]; then echo "     $1: $2"; else echo "     WANT $1: $3"; echo "     got: $2"; return 1; fi; }

# status_of <run>: the run's status as sous status shows it, the second word of its first line.
status_of() { S sous status "$1" 2>/dev/null | head -n 1 | awk '{print $2}'; }

# want_status <label> <status> <runs...>
want_status() {
  local label=$1 want=$2; shift 2
  local id got=""
  for id in "$@"; do got="$got $(status_of "$id")"; done
  want_eq "$label" "${got# }" "$(printf "$want %.0s" "$@" | sed 's/ $//')"
}

# skips <workflow>: the entry's skips, as JSON.
skips() { entry "$1" 'e.skips ?? []'; }

# want_fired_one <label>: the last round printed one id, and it is a new run of the workflow given.
want_fired_one() {
  [ "$(fired_count)" = 1 ] || { echo "     WANT one id from the round, got: $FIRED"; return 1; }
  want_eq "$1 fired" "$(record "$FIRED" r.workflow.name)" "\"$2\"" || return 1
}

# The owner's triager: each hour, hands-off. The bugfix workflow it starts.
triager_files() {
  workflow triager <<'EOF'
---
place: folder
on:
  schedule: "0 * * * *"
  hands_off: true
team:
  triager:
    to: [done]
---
Triage the issues.
EOF
  workflow bugfix <<'EOF'
---
place: folder
team:
  fixer:
    to: [done]
---
Fix the bug.
EOF
}

# The fakes' rules: the triager's turn as $1, and a bugfix turn that holds until the release file.
BUGFIX='{"match":"Fix the bug","hold":"release","calls":[{"tool":"handoff","args":{"to":"done","message":"Fixed."}}],"answer":"Done."}'
triager_rule() { printf '[%s,%s]\n' "$1" "$BUGFIX" | rules; }

case_owner() {
  new_world
  triager_files
  local P; P=$(cd "$W/project" && pwd -P)
  local started="$W/bugfix-ids.txt"
  triager_rule "{\"match\":\"Triage the issues\",\"run\":\"sous run bugfix >> '$started' && sous run bugfix >> '$started'\",\"calls\":[{\"tool\":\"handoff\",\"args\":{\"to\":\"done\",\"message\":\"Started two fixes.\"}}],\"answer\":\"Done.\"}"
  call schedule on triager; want_code 0 || return 1
  local h; h=$(handled triager)
  local h1; h1=$(next_step "$h" "$HOUR")
  echo "   handled $(iso "$h"), so hour 1 is $(iso "$h1")"

  echo "   hour 1: the triager fires, starts two bugfix runs and ends"
  round "$h1" || return 1
  want_fired_one "hour 1" triager || return 1
  local t1=$FIRED
  call wait "$t1" --timeout 30; want_code 0 || return 1
  want_eq "triager $t1's handsOff" "$(record "$t1" r.handsOff)" true || return 1
  local i; for i in $(seq 1 50); do [ "$(grep -c . "$started" 2>/dev/null)" = 2 ] && break; sleep 0.2; done
  local b1 b2; b1=$(sed -n 1p "$started"); b2=$(sed -n 2p "$started")
  echo "     the triager's shell started $b1 and $b2"
  want_eq "bugfix runs' workflow" "$(record "$b1" r.workflow.name) $(record "$b2" r.workflow.name)" '"bugfix" "bugfix"' || return 1
  want_eq "bugfix runs' schedule mark" "$(record "$b1" 'r.schedule ?? null') $(record "$b2" 'r.schedule ?? null')" "null null" || return 1
  want_status "triager $t1" done "$t1" || return 1
  want_status "bugfix $b1 and $b2" running "$b1" "$b2" || return 1
  want_runs "$t1" "$b1" "$b2" || return 1
  want_eq "the entry's lastRun, the triager and not a bugfix run" "$(entry triager e.lastRun)" "\"$t1\"" || return 1

  echo "   hour 2: the bugfix runs still go, and the triager fires. Its turn now holds, so it runs into hour 3"
  triager_rule '{"match":"Triage the issues","hold":"release-triager"}'
  round $((h1 + HOUR)) || return 1
  want_fired_one "hour 2" triager || return 1
  local t2=$FIRED
  [ "$t2" != "$t1" ] || { echo "     WANT a new run"; return 1; }
  want_status "bugfix $b1 and $b2 at hour 2" running "$b1" "$b2" || return 1
  want_status "triager $t2" running "$t2" || return 1
  want_eq "skips after hour 2" "$(skips triager)" "[]" || return 1

  echo "   hour 3: the last triager runs, so the round is skipped and the skip recorded with its reason"
  round $((h1 + 2 * HOUR)) || return 1
  want_eq "fired at hour 3" "$FIRED" "" || return 1
  want_runs "$t1" "$b1" "$b2" "$t2" || return 1
  local reason="Its last run $t2 is running."
  want_eq "the skip's minute and reason" "$(entry triager '(e.skips ?? []).map(k=>[k.minute,k.reason])')" "[[\"$(iso $((h1 + 2 * HOUR)))\",\"$reason\"]]" || return 1
  want_eq "the skip's at, the round's own time" "$(entry triager e.skips[0].at)" "\"$(iso $((h1 + 2 * HOUR)))\"" || return 1
  call schedule; want_code 0 || return 1
  printf '%s\n' "$OUT_" | head -n 1 | grep -qF "Its last run $t2 is running. Skipped $(tokyo $((h1 + 2 * HOUR))): $reason" \
    && echo "     the list shows: Skipped $(tokyo $((h1 + 2 * HOUR))): $reason" || { echo "     WANT the skip in the list"; return 1; }
  call schedule --json; want_code 0 || return 1
  want_eq "--json lastSkip" "$("$NODE" -e 'const s=JSON.parse(process.argv[1]).schedules[0].lastSkip;console.log(s.minute+" "+s.reason)' "$OUT_")" "$(iso $((h1 + 2 * HOUR))) $reason" || return 1

  echo "   the triager stopped. Hour 4: a stopped last run does not skip, and the triager fires. This one fails"
  call stop "$t2"; want_code 0 || return 1
  want_status "triager $t2" stopped "$t2" || return 1
  triager_rule '{"match":"Triage the issues","fail":"The model is overloaded."}'
  round $((h1 + 3 * HOUR)) || return 1
  want_fired_one "hour 4" triager || return 1
  local t3=$FIRED
  call wait "$t3" --timeout 30; want_code 1 || return 1
  want_status "triager $t3" failed "$t3" || return 1

  echo "   hour 5: a failed last run does not skip, and the triager fires"
  triager_rule '{"match":"Triage the issues","calls":[{"tool":"handoff","args":{"to":"done","message":"Nothing to triage."}}],"answer":"Done."}'
  round $((h1 + 4 * HOUR)) || return 1
  want_fired_one "hour 5" triager || return 1
  local t4=$FIRED
  call wait "$t4" --timeout 30; want_code 0 || return 1
  want_status "bugfix $b1 and $b2 at hour 5" running "$b1" "$b2" || return 1
  want_eq "skips, still the one of hour 3" "$(entry triager '(e.skips ?? []).map(k=>k.minute)')" "[\"$(iso $((h1 + 2 * HOUR)))\"]" || return 1

  echo "   hour 6: the last triager is done, so it fires again"
  round $((h1 + 5 * HOUR)) || return 1
  want_fired_one "hour 6" triager || return 1
  local t5=$FIRED
  call wait "$t5" --timeout 30; want_code 0 || return 1
  want_runs "$t1" "$b1" "$b2" "$t2" "$t3" "$t4" "$t5" || return 1

  echo "   the bugfix runs, released, end done"
  : > "$W/release"
  call wait "$b1" --timeout 30; want_code 0 || return 1
  call wait "$b2" --timeout 30; want_code 0 || return 1
}
step "the owner's triager: it starts two bugfix runs and ends; the next hour fires while they go; only its own running last run skips, with the reason; stopped, failed and done do not" case_owner

# A schedule whose last run waits for the person skips, and fires again once that run ends.
case_waits() {
  new_world
  workflow asker <<'EOF'
---
place: folder
on:
  schedule: "0 * * * *"
team:
  asker:
    to: [done]
---
Pick a label.
EOF
  rules <<'EOF'
[{"match":"Use the bug label","calls":[{"tool":"handoff","args":{"to":"done","message":"Labelled."}}],"answer":"Done."},
 {"match":"Pick a label","calls":[{"tool":"handoff","args":{"to":"person","message":"Which label do you want?"}}],"answer":"Asked."}]
EOF
  call schedule on asker; want_code 0 || return 1
  local h1; h1=$(next_step "$(handled asker)" "$HOUR")
  echo "   hour 1: the asker fires and waits for the person"
  round "$h1" || return 1
  want_fired_one "hour 1" asker || return 1
  local a1=$FIRED
  call wait "$a1" --timeout 30; want_code 3 || return 1
  want_status "asker $a1" waiting "$a1" || return 1

  echo "   hour 2: it waits, so the round is skipped with its reason"
  round $((h1 + HOUR)) || return 1
  want_eq "fired at hour 2" "$FIRED" "" || return 1
  want_runs "$a1" || return 1
  want_eq "the skip's minute and reason" "$(entry asker '(e.skips ?? []).map(k=>[k.minute,k.reason])')" "[[\"$(iso $((h1 + HOUR)))\",\"Its last run $a1 is waiting for you.\"]]" || return 1

  echo "   the person answers, the run ends, and hour 3 fires"
  call tell "$a1" "Use the bug label."; want_code 0 || return 1
  call wait "$a1" --timeout 30; want_code 0 || return 1
  round $((h1 + 2 * HOUR)) || return 1
  want_fired_one "hour 3" asker || return 1
  local a2=$FIRED
  call wait "$a2" --timeout 30; want_code 3 || return 1
  want_eq "skips, still the one of hour 2" "$(entry asker '(e.skips ?? []).map(k=>k.minute)')" "[\"$(iso $((h1 + HOUR)))\"]" || return 1
  call stop "$a2"; want_code 0 || return 1
}
step "a last run that waits for the person skips the round, with the reason; once it is answered and done, the next hour fires" case_waits

step "round-skip.test.ts" cli_test test/round-skip.test.ts

if [ "$failed" = 0 ]; then echo "gate 07: all steps passed" | tee -a "$LOG"; else echo "gate 07: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
