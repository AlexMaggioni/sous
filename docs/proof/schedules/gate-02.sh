#!/usr/bin/env bash
# Gate 2: a route command that calls `sous` is not limited. A run that a limited member started
# with `sous run` has members and route commands that are not refused under the starter's name. A
# helper with no line takes its starter's.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-02.sh
# It drives the built sous on the fake programs in a temporary home (world.sh), then runs the
# tests that cover the gate. Output goes to the terminal and to docs/proof/schedules/gate-02/run.log.
# It exits non-zero when any step fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-02"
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

echo "# gate 02, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

# A route script that records its marker, calls sous status and sous log on its run, and exits
# with the first failing code, so a refused call also fails the handoff.
route_script() {
  cat > "$W/route.sh" <<EOF
printf '%s %s\n' "\${SOUS_MEMBER-unset}" "\${SOUS_RUN_ID-unset}" > "$W/out/\$1.env"
sous status "\$SOUS_RUN_ID" > "$W/out/\$1.status.out" 2> "$W/out/\$1.status.err"; s=\$?
sous log "\$SOUS_RUN_ID" > "$W/out/\$1.log.out" 2> "$W/out/\$1.log.err"; l=\$?
echo "\$s \$l" > "$W/out/\$1.codes"
[ \$s = 0 ] && [ \$l = 0 ]
EOF
}

# 1. A route command of a member with sous: false calls sous status and sous log.
case_route() {
  new_world
  route_script
  workflow closed <<EOF
---
team:
  quiet:
    sous: false
    to:
      done:
        run: bash $W/route.sh closed
---
Triage the issues.
EOF
  rules <<EOF
[{"match":"Triage the issues","run":"sous status \"\$SOUS_RUN_ID\" > $W/out/turn.out 2> $W/out/turn.err; echo \$? > $W/out/turn.code","calls":[{"tool":"handoff","args":{"to":"done","message":"Finished."}}],"answer":"Done."}]
EOF
  call run --wait --json closed; want_code 0 || return 1
  local id; id=$(last_run)
  echo "   the member's own turn: sous status is refused, so the line holds in this run"
  want_file "$W/out/turn.code" 2 || return 1
  want_file "$W/out/turn.err" "sous: The member quiet may not call sous, other than sous help and sous version. sous status is refused." || return 1
  echo "   its route command, bash route.sh, called sous status and sous log"
  want_file "$W/out/closed.env" "unset $id" || return 1
  want_file "$W/out/closed.codes" "0 0" || return 1
  want_file "$W/out/closed.status.err" "" || return 1
  want_file "$W/out/closed.log.err" "" || return 1
  grep -q "$id" "$W/out/closed.status.out" && echo "     sous status printed run $id" || return 1
  [ "$(record "$id" r.status)" = '"done"' ] && echo "     run $id is done: the handoff went through" || return 1
  [ "$(notes "$id" | grep -c "sous: line does not allow")" = 1 ] && echo "     one refusal note in run $id, the turn's" || { notes "$id"; return 1; }
}
step "a route command of a sous: false member calls sous status and sous log and is not limited" case_route

# 2. A scout with sous: [run] starts a second run with sous run from its shell. The second run's
# worker starts, its member calls sous status and sous log (which the scout's line leaves out),
# and its route command calls them too. Nothing is refused, and nothing names the scout.
case_started_run() {
  new_world
  route_script
  workflow scout <<'EOF'
---
place: folder
team:
  scout:
    sous: [run]
    to: [done]
---
Scout the issues.
EOF
  workflow second <<EOF
---
place: folder
team:
  worker:
    to:
      done:
        run: bash $W/route.sh second
---
Do the second task.
EOF
  rules <<EOF
[{"match":"Scout the issues","run":"sous run second > $W/out/started.out 2> $W/out/started.err; echo \$? > $W/out/started.code; sous status > $W/out/scout-status.out 2> $W/out/scout-status.err","calls":[{"tool":"handoff","args":{"to":"done","message":"Started the second run."}}],"answer":"Done."},
 {"match":"Do the second task","run":"printf '%s %s' \"\$SOUS_MEMBER\" \"\$SOUS_RUN_ID\" > $W/out/worker.env; sous status \"\$SOUS_RUN_ID\" > $W/out/worker.out 2> $W/out/worker.err; s=\$?; sous log \"\$SOUS_RUN_ID\" > /dev/null 2>> $W/out/worker.err; echo \$s \$? > $W/out/worker.codes","calls":[{"tool":"handoff","args":{"to":"done","message":"Finished."}}],"answer":"Done."}]
EOF
  call run --wait --json scout; want_code 0 || return 1
  local scout; scout=$(last_run)
  echo "   the scout's turn ran sous run second, then sous status"
  want_file "$W/out/started.code" 0 || return 1
  want_file "$W/out/started.err" "" || return 1
  local second; second=$(tr -d '[:space:]' < "$W/out/started.out")
  [ -n "$second" ] && [ "$second" != "$scout" ] && echo "     second run: $second" || return 1
  want_file "$W/out/scout-status.err" "sous: The member scout may call sous run. sous status is not one of them." || return 1
  call wait "$second" --timeout 30; want_code 0 || return 1
  [ "$(record "$second" r.status)" = '"done"' ] && echo "     run $second is done, so its worker was not refused as the scout" || return 1
  echo "   the second run's member, in its own turn"
  want_file "$W/out/worker.env" "worker $second" || return 1
  want_file "$W/out/worker.codes" "0 0" || return 1
  want_file "$W/out/worker.err" "" || return 1
  echo "   the second run's route command"
  want_file "$W/out/second.env" "unset $second" || return 1
  want_file "$W/out/second.codes" "0 0" || return 1
  want_file "$W/out/second.status.err" "" || return 1
  no_refusal_note "$second" || return 1
  [ "$(notes "$scout" | grep -c "sous: line does not allow")" = 1 ] && echo "     one refusal note in run $scout, the scout's own sous status" || { notes "$scout"; return 1; }
  ! grep -rq "member scout" "$W/sous/runs/$second" && echo "     nothing in run $second names the scout" || return 1
}
step "a run a sous: [run] scout starts: its worker, member and route command call sous unlimited" case_started_run

# The starter lead starts the helper reader from a prompt. reader's turn calls sous status and
# sous log on its own run.
helper_rules() {
  rules <<EOF
[{"system":"You are lead,","match":"Parser read\\\\.","calls":[{"tool":"handoff","args":{"to":"done","message":"Planned."}}],"answer":"Done."},
 {"system":"You are lead,","match":"Plan the work\\\\.","calls":[{"tool":"start","args":{"name":"$1","prompt":"Read the parser."}}],"answer":"Started a reader."},
 {"system":"You are reader,","run":"sous status \"\$SOUS_RUN_ID\" > /dev/null 2> $W/out/status.err; echo \$? > $W/out/status.code; sous log \"\$SOUS_RUN_ID\" > /dev/null 2> $W/out/log.err; echo \$? > $W/out/log.code","calls":[{"tool":"handoff","args":{"to":"done","message":"Parser read."}}],"answer":"Done."}]
EOF
}

# The helper run of the newest run, once both are done. Sets HELPER.
helper_of() {
  call run --wait --json plan; want_code 0 || return 1
  local lead; lead=$(last_run)
  [ "$(record "$lead" 'r.helpers ? r.helpers.length : 0')" = 1 ] || { echo "     WANT one helper of run $lead"; return 1; }
  HELPER=$(record "$lead" 'r.helpers[0].id' | tr -d '"')
  [ -n "$HELPER" ] || { echo "     no helper"; return 1; }
  echo "     helper run $HELPER: top line $(record "$HELPER" r.team.sous), reader's own line $(record "$HELPER" 'r.team.members.reader.sous ?? null')"
}

# 3. A helper from a prompt, whose team has no line, takes the starter member's line.
case_helper_prompt() {
  new_world
  workflow plan <<'EOF'
---
sous: false
team:
  lead:
    sous: [log]
    to: [done]
---
Plan the work.
EOF
  helper_rules reader
  helper_of || return 1
  [ "$(record "$HELPER" r.team.sous)" = '["log"]' ] || { echo "     WANT top line [\"log\"], lead's own line"; return 1; }
  want_file "$W/out/status.code" 2 || return 1
  want_file "$W/out/status.err" "sous: The member reader may call sous log. sous status is not one of them." || return 1
  want_file "$W/out/log.code" 0 || return 1
  has_note "$HELPER" "The member reader called sous status, which its sous: line does not allow. It may call sous log." || return 1
}
step "a helper from a prompt takes its starter's line: reader may call sous log, sous status exits 2" case_helper_prompt

# 4. A helper from a workflow with no line takes the starter's line, here the starter team's top line.
case_helper_workflow() {
  new_world
  workflow plan <<'EOF'
---
sous: [status]
team:
  lead:
    to: [done]
---
Plan the work.
EOF
  workflow reader <<'EOF'
---
team:
  reader:
    to: [done]
---
Read the files.
EOF
  helper_rules reader
  helper_of || return 1
  [ "$(record "$HELPER" r.team.sous)" = '["status"]' ] || return 1
  want_file "$W/out/status.code" 0 || return 1
  want_file "$W/out/log.code" 2 || return 1
  want_file "$W/out/log.err" "sous: The member reader may call sous status. sous log is not one of them." || return 1
}
step "a helper from a workflow with no line takes its starter's: reader may call sous status, sous log exits 2" case_helper_workflow

# 5. A starter with no line gives none: the helper's member may call any command.
case_helper_open() {
  new_world
  workflow plan <<'EOF'
---
team:
  lead:
    to: [done]
---
Plan the work.
EOF
  helper_rules reader
  helper_of || return 1
  [ "$(record "$HELPER" 'r.team.sous ?? null')" = 'null' ] || return 1
  want_file "$W/out/status.code" 0 || return 1
  want_file "$W/out/log.code" 0 || return 1
  no_refusal_note "$HELPER" || return 1
}
step "a starter with no line gives none: the helper's member calls sous status and sous log" case_helper_open

# 6. The tests that cover the gate.
step "sous-line-removal.test.ts" cli_test test/sous-line-removal.test.ts
step "sous-line-helpers.test.ts" cli_test test/sous-line-helpers.test.ts
step "example-workflows.test.ts: the implement-ticket guards refuse a member's shell" \
  cli_test --test-name-pattern "refuse a member's shell" test/example-workflows.test.ts

if [ "$failed" = 0 ]; then echo "gate 02: all steps passed" | tee -a "$LOG"; else echo "gate 02: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
