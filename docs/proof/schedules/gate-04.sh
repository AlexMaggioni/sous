#!/usr/bin/env bash
# Gate 4: `sous check` names a bad cron line, an unknown key under `on`, a wrong word in `sous:`, an
# unknown input and a missing required input.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-04.sh
# It drives the built sous in a temporary home (world.sh), each file checked with `sous check
# <name>` from the project's folder, then runs the tests that cover the gate. Output goes to the
# terminal and to docs/proof/schedules/gate-04/run.log. It exits non-zero when any step fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-04"
mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0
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

echo "# gate 04, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

# The workflow scout, from the lines of its frontmatter before `team:`. It has one required input,
# team, with no default, and one member.
scout() {
  { echo "---"; echo "inputs:"; echo "  team: { required: true }"; cat; echo "team:"; echo "  scout:"; echo "    to: [done]"; echo "---"; echo "Look for work of {{team}}."; } | workflow scout
}

# checked <problem>...: `sous check scout` exits 1, says how many problems the file has, and lists
# exactly these, each as "- <problem>", in this order.
checked() {
  call check scout
  want_code 1 || return 1
  local file="$W/project/.sous/workflows/scout.md" n=$#
  local head; [ "$n" = 1 ] && head="$file has a problem:" || head="$file has $n problems:"
  local want; want=$(printf '%s\n' "$head"; printf -- '- %s\n' "$@")
  if [ "$OUT_" = "$want" ]; then
    printf -- '     names: %s\n' "$@"
  else
    echo "     WANT stdout:"; echo "$want" | sed 's/^/       /'
    echo "     got:"; echo "$OUT_" | sed 's/^/       /'
    return 1
  fi
}

# fine: `sous check scout` exits 0 and says the file is fine.
fine() {
  call check scout
  want_code 0 || return 1
  [ "$OUT_" = "$W/project/.sous/workflows/scout.md is fine." ] || { echo "     WANT: <file> is fine."; return 1; }
}

# 1. A good block passes, so the cases below fail for the reason they name.
case_good() {
  new_world
  scout <<'EOF'
on:
  schedule: "0 * * * *"
  inputs: { team: platform }
  hands_off: true
  overseer: lead
sous: [run, status]
EOF
  fine
}
step "a scout whose block is right, with its required input in on.inputs, passes sous check" case_good

# 2. A bad cron line: each kind of problem the design lists, with the field and the reason.
case_bad_cron() {
  new_world
  local line want
  while IFS='|' read -r line want; do
    printf 'on:\n  schedule: "%s"\n  inputs: { team: platform }\n' "$line" | scout
    checked "on.schedule: $want" || return 1
  done <<'EOF'
0 24 * * *|the hour field has 24, and hours go from 0 to 23.
60 * * * *|the minute field has 60, and minutes go from 0 to 59.
0 0 32 * *|the day of month field has 32, and days of the month go from 1 to 31.
0 0 1 13 *|the month field has 13, and months go from 1 to 12.
0 0 * * 8|the day of week field has 8, and days of the week go from 0 to 7.
0 * * *|the line has 4 fields. A cron line has five: minute, hour, day of month, month and day of week.
0 9 * * mon|the day of week field has mon, and the fields take numbers.
@hourly|the line has @hourly, and the fields take numbers.
0 5-1 * * *|the hour field has the range 5-1, which runs backward.
*/0 * * * *|the minute field has the step 0, and a step is 1 or more.
5/15 * * * *|the minute field has 5/15, and a step goes after * or a range.
1,,2 * * * *|the minute field has an empty part.
EOF
  printf 'on:\n  schedule: "0 0 30 2 *"\n  inputs: { team: platform }\n' | scout
  checked "on.schedule matches no time in the next five years." || return 1
}
step "a bad cron line: sous check names the field and the reason, and a line that never matches" case_bad_cron

# 3. A cron line without quotes is not YAML, and sous check says the frontmatter is not.
case_unquoted() {
  new_world
  printf 'on:\n  schedule: * * * * *\n' | scout
  call check scout
  want_code 1 || return 1
  echo "$OUT_" | grep -q "^- The frontmatter is not valid YAML: " || { echo "     WANT: - The frontmatter is not valid YAML: ..."; return 1; }
}
step "a cron line without quotes: sous check exits 1 and says the frontmatter is not valid YAML" case_unquoted

# 4. An unknown key under on.
case_unknown_key() {
  new_world
  printf 'on:\n  schedule: "0 * * * *"\n  inputs: { team: platform }\n  when: daily\n' | scout
  checked "on: has the key when, which is not one of schedule, inputs, hands_off and overseer." || return 1
  printf 'on:\n  schedule: "0 * * * *"\n  inputs: { team: platform }\n  handsOff: true\n' | scout
  checked "on: has the key handsOff, which is not one of schedule, inputs, hands_off and overseer." || return 1
}
step "an unknown key under on: sous check names it and the four keys" case_unknown_key

# 5. A wrong word in sous:, at the top and on a member.
case_sous_word() {
  new_world
  local words="The commands are run, wait, status, log, tell, approve, join, stop, resume, discard, check, serve, schedule, service, help and version."
  printf 'on:\n  schedule: "0 * * * *"\n  inputs: { team: platform }\nsous: [status, dance]\n' | scout
  checked "sous: names dance, which is not a sous command. $words" || return 1
  printf -- '---\ninputs:\n  team: { required: true }\non:\n  schedule: "0 * * * *"\n  inputs: { team: platform }\nteam:\n  scout:\n    sous: [status, _worker]\n    to: [done]\n---\nLook for work of {{team}}.\n' | workflow scout
  call check scout; want_code 1 || return 1
  echo "$OUT_" | grep -qxF -- "- sous: in member scout names _worker, which is not a sous command. $words" \
    && echo "     names: sous: in member scout names _worker, ..." || { echo "     WANT the member's line named"; echo "$OUT_"; return 1; }
  printf 'on:\n  schedule: "0 * * * *"\n  inputs: { team: platform }\nsous: status\n' | scout
  checked "sous: takes false or a list of sous commands." || return 1
}
step "a wrong word in sous:, at the top and on a member, and a line of the wrong shape" case_sous_word

# 6. An unknown input in on.inputs.
case_unknown_input() {
  new_world
  printf 'on:\n  schedule: "0 * * * *"\n  inputs: { team: platform, colour: red }\n' | scout
  checked "on.inputs: scout has no input colour. Its inputs: team." || return 1
}
step "an unknown input: sous check names it and the inputs the workflow has" case_unknown_input

# 7. A required input with no default that on.inputs leaves out, with no inputs and with others.
case_missing_input() {
  new_world
  printf 'on:\n  schedule: "0 * * * *"\n' | scout
  checked "on.inputs: The input team is required. Give it as --team <value>." || return 1
  printf 'on:\n  schedule: "0 * * * *"\n  inputs: { colour: red }\n' | scout
  checked "on.inputs: scout has no input colour. Its inputs: team." "on.inputs: The input team is required. Give it as --team <value>." || return 1
  echo "   an input with a default is not missing"
  printf -- '---\ninputs:\n  team: { required: true, default: platform }\non:\n  schedule: "0 * * * *"\nteam:\n  scout:\n    to: [done]\n---\nLook for work of {{team}}.\n' | workflow scout
  fine || return 1
}
step "a missing required input: sous check names it, beside an unknown one; a default fills it" case_missing_input

# 8. All four in one file: sous check names each.
case_all() {
  new_world
  printf 'on:\n  schedule: "0 24 * * *"\n  inputs: { colour: red }\n  when: daily\nsous: [status, dance]\n' | scout
  checked \
    "sous: names dance, which is not a sous command. The commands are run, wait, status, log, tell, approve, join, stop, resume, discard, check, serve, schedule, service, help and version." \
    "on: has the key when, which is not one of schedule, inputs, hands_off and overseer." \
    "on.schedule: the hour field has 24, and hours go from 0 to 23." \
    "on.inputs: scout has no input colour. Its inputs: team." \
    "on.inputs: The input team is required. Give it as --team <value>."
}
step "a file with all five problems: sous check names each, and exits 1" case_all

# 9. The tests that cover the gate.
step "cron.test.ts" cli_test test/cron.test.ts
step "on-block.test.ts" cli_test test/on-block.test.ts

if [ "$failed" = 0 ]; then echo "gate 04: all steps passed" | tee -a "$LOG"; else echo "gate 04: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
