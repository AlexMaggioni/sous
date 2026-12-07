#!/usr/bin/env bash
# Gate 8: three missed rounds give one run. Nothing from before the turn-on fires.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-08.sh
# It drives the built sous on the fake programs in a temporary home (world.sh), in Tokyo time, which
# has whole hours. Each round is `sous _round --at <time>`, worked out from the `handled` that
# `sous schedule on` wrote from the real clock. The script checks that handled is the minute of the
# real turn-on, read around the call. Then it runs the tests that cover the gate. Output
# goes to the terminal and to docs/proof/schedules/gate-08/run.log. It exits non-zero when any step
# fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-08"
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

echo "# gate 08, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

FINISH='[{"calls":[{"tool":"handoff","args":{"to":"done","message":"Found none."}}],"answer":"Done."}]'

# want_eq <label> <got> <want>
want_eq() { if [ "$2" = "$3" ]; then echo "     $1: $2"; else echo "     WANT $1: $3"; echo "     got: $2"; return 1; fi; }

# scout <cron>: the workflow scout, on that cron line.
scout() {
  printf -- '---\nplace: folder\non:\n  schedule: "%s"\nteam:\n  scout:\n    to: [done]\n---\nLook for tickets.\n' "$1" | workflow scout
}

now_ms() { "$NODE" -e 'console.log(Date.now())'; }

# turn_on <workflow>: sous schedule on, with the real clock read before and after the call. The
# entry's handled must be the start of a minute between the two, so it is the minute of the
# turn-on and not an older time, and the rounds after it, worked out from handled, follow the real
# turn-on. Sets H to handled.
H=""
turn_on() {
  local before; before=$(now_ms)
  call schedule on "$1"; want_code 0 || return 1
  local after; after=$(now_ms)
  H=$(handled "$1")
  if [ $(( H % MINUTE )) = 0 ] && [ "$H" -ge $(( before / MINUTE * MINUTE )) ] && [ "$H" -le "$after" ]; then
    echo "     handled $(iso "$H"), the start of the minute of the turn-on, between $(iso "$before") and $(iso "$after")"
  else
    echo "     WANT handled the start of a minute between $(iso "$before") and $(iso "$after"), got: $(iso "$H")"; return 1
  fi
}

# want_one_for <minute>: the last round fired one run, and its mark is that minute.
want_one_for() {
  [ "$(fired_count)" = 1 ] || { echo "     WANT one id from the round, got: $FIRED"; return 1; }
  want_eq "run $FIRED's minute" "$(record "$FIRED" r.schedule.minute)" "\"$(iso "$1")\"" || return 1
  call wait "$FIRED" --timeout 30; want_code 0 || return 1
}

# 1. An hourly schedule, and a round after three of its hours went by.
case_three_missed() {
  new_world
  scout "0 * * * *"
  echo "$FINISH" | rules
  turn_on scout || return 1
  local h=$H
  local h1; h1=$(next_step "$h" "$HOUR")
  echo "   handled $(iso "$h"); the hours $(iso "$h1"), $(iso $((h1 + HOUR))) and $(iso $((h1 + 2 * HOUR))) go by with no round"

  echo "   a round twenty minutes after the third hour fires one run, for the third hour"
  round $((h1 + 2 * HOUR + 20 * MINUTE)) || return 1
  want_one_for $((h1 + 2 * HOUR)) || return 1
  local r1=$FIRED
  want_runs "$r1" || return 1
  want_eq "handled" "$(entry scout e.handled)" "\"$(iso $((h1 + 2 * HOUR)))\"" || return 1
  want_eq "skips" "$(entry scout 'e.skips ?? []')" "[]" || return 1

  echo "   the same time again fires nothing"
  round $((h1 + 2 * HOUR + 20 * MINUTE)) || return 1
  want_eq "fired" "$FIRED" "" || return 1

  echo "   the next hour fires as usual"
  round $((h1 + 3 * HOUR)) || return 1
  want_one_for $((h1 + 3 * HOUR)) || return 1
  local r2=$FIRED

  echo "   a day with no round, then one: one run, for the last hour"
  round $((h1 + 27 * HOUR + 5 * MINUTE)) || return 1
  want_one_for $((h1 + 27 * HOUR)) || return 1
  want_runs "$r1" "$r2" "$FIRED" || return 1
}
step "an hourly schedule: three missed hours give one run, for the last of them; the same time again gives none; a missed day gives one" case_three_missed

# 2. A cron line that matches each minute. Every minute before the turn-on matched, and none fires.
case_before_turn_on() {
  new_world
  scout "* * * * *"
  echo "$FINISH" | rules
  turn_on scout || return 1
  local h=$H
  echo "   a round a day before the turn-on fires nothing"
  round $((h - 24 * HOUR)) || return 1
  want_eq "fired" "$FIRED" "" || return 1
  echo "   a round an hour before the turn-on fires nothing"
  round $((h - HOUR)) || return 1
  want_eq "fired" "$FIRED" "" || return 1
  echo "   a round in the minute of the turn-on fires nothing"
  round $((h + 30 * 1000)) || return 1
  want_eq "fired" "$FIRED" "" || return 1
  want_runs || return 1
  want_eq "handled, as the turn-on wrote it" "$(entry scout e.handled)" "\"$(iso "$h")\"" || return 1
  echo "   a round in the next minute fires one run, for that minute"
  round $((h + MINUTE + 10 * 1000)) || return 1
  want_one_for $((h + MINUTE)) || return 1
  want_runs "$FIRED" || return 1
}
step "a schedule of each minute: rounds a day before, an hour before and in the minute of the turn-on fire nothing; the next minute fires one" case_before_turn_on

# 3. A schedule that was on, then off for five hours, then on again. The hours while it was off are
# before the new turn-on, so none of them fires.
case_off_then_on() {
  new_world
  scout "0 * * * *"
  echo "$FINISH" | rules
  turn_on scout || return 1
  call schedule off scout; want_code 0 || return 1
  "$NODE" -e 'const fs=require("fs");const f=process.argv[1];const s=JSON.parse(fs.readFileSync(f,"utf8"));const e=s.schedules[0];e.since=new Date(Date.parse(e.since)-5*3600000).toISOString();e.handled=new Date(Date.parse(e.handled)-5*3600000).toISOString();fs.writeFileSync(f,JSON.stringify(s,null,2)+"\n")' "$W/sous/schedule-state.json"
  echo "   by hand, while off: since and handled five hours back, as if it was turned off five hours ago"
  echo "     on $(entry scout e.on), handled $(entry scout e.handled)"
  echo "   a round now, while off, fires nothing"
  round "$("$NODE" -e 'console.log(Date.now())')" || return 1
  want_eq "fired" "$FIRED" "" || return 1
  echo "   on again"
  turn_on scout || return 1
  local h=$H
  echo "   a round at the turn-on's minute fires nothing, though five hours went by since the old handled"
  round "$h" || return 1
  want_eq "fired" "$FIRED" "" || return 1
  want_runs || return 1
  echo "   the next hour fires one run, for that hour"
  local h1; h1=$(next_step "$h" "$HOUR")
  round "$h1" || return 1
  want_one_for "$h1" || return 1
  want_runs "$FIRED" || return 1
}
step "a schedule turned off for five hours and on again: nothing from the hours before the new turn-on fires; the next hour fires one" case_off_then_on

step "round-fire.test.ts: several minutes fire once, for the last" \
  cli_test --test-name-pattern "a round after several cron minutes fires once" test/round-fire.test.ts

if [ "$failed" = 0 ]; then echo "gate 08: all steps passed" | tee -a "$LOG"; else echo "gate 08: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
