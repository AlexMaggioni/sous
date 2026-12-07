#!/usr/bin/env bash
# Gate 1: a member with `sous: [status]` that calls `sous discard` gets exit code 2 and the
# message. With no line it may. With `sous: false` only `help` and `version` work. A member's line
# wins over the top line. The limits come from the record, so an edit of the workflow file during
# the run changes nothing.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-01.sh
# It drives the built sous on the fake programs in a temporary home (world.sh), then runs the
# tests that cover the gate. Output goes to the terminal and to docs/proof/schedules/gate-01/run.log.
# It exits non-zero when any step fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-01"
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

echo "# gate 01, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

FINISH='[{"calls":[{"tool":"handoff","args":{"to":"done","message":"Finished."}}],"answer":"Done."}]'

# A run of the workflow on stdin, saved as $1, that ran to done. Sets RUN.
ended_run() {
  workflow "$1"
  echo "$FINISH" | rules
  call run --wait --json "$1"
  want_code 0 || return 1
  RUN=$(last_run)
  [ "$(record "$RUN" r.status)" = '"done"' ] || { echo "     run $RUN is not done"; return 1; }
  echo "     run $RUN, team as recorded: $(record "$RUN" r.team.sous) top, members $(record "$RUN" 'Object.fromEntries(Object.entries(r.team.members).map(([n,m])=>[n,m.sous ?? null]))')"
}

# 1. sous: [status], from a turn's own shell and from a process with the marker.
case_status_only() {
  new_world
  local out="$W/out"
  workflow triage <<'EOF'
---
place: folder
team:
  triager:
    sous: [status]
    to: [done]
---
Triage the issues.
EOF
  rules <<EOF
[{"match":"Triage the issues","run":"sous discard \"\$SOUS_RUN_ID\" > $out/turn.out 2> $out/turn.err; echo \$? > $out/turn.code","calls":[{"tool":"handoff","args":{"to":"done","message":"Finished."}}],"answer":"Done."}]
EOF
  call run --wait --json triage; want_code 0 || return 1
  local id; id=$(last_run)
  echo "   the member's own turn ran: sous discard \$SOUS_RUN_ID"
  want_file "$out/turn.code" 2 || return 1
  want_file "$out/turn.err" "sous: The member triager may call sous status. sous discard is not one of them." || return 1
  has_note "$id" "The member triager called sous discard, which its sous: line does not allow. It may call sous status." || return 1
  as triager "$id" discard "$id"
  want_code 2 && want_err "sous: The member triager may call sous status. sous discard is not one of them." || return 1
  [ -f "$W/sous/runs/$id/run.json" ] && echo "     run $id is still there" || return 1
  as triager "$id" status "$id"
  want_code 0 || return 1
  echo "$OUT_" | grep -q "$id" || { echo "     sous status does not name $id"; return 1; }
}
step "sous: [status]: sous discard exits 2 with the message and a note, sous status works" case_status_only

# 2. No line: the member may call any command, sous discard among them.
case_no_line() {
  new_world
  ended_run open <<'EOF' || return 1
---
team:
  triager:
    to: [done]
---
Triage the issues.
EOF
  local id=$RUN
  as triager "$id" status "$id"; want_code 0 || return 1
  as triager "$id" log "$id"; want_code 0 || return 1
  as triager "$id" discard "$id"; want_code 0 || return 1
  [ ! -e "$W/sous/runs/$id" ] && echo "     run $id is gone" || { echo "     run $id is still there"; return 1; }
}
step "no line: the member may call sous status, sous log and sous discard" case_no_line

# 3. sous: false: only help and version.
case_false() {
  new_world
  ended_run off <<'EOF' || return 1
---
team:
  quiet:
    sous: false
    to: [done]
---
Triage the issues.
EOF
  local id=$RUN args
  for args in help --help -h version ""; do
    # shellcheck disable=SC2086
    as quiet "$id" $args; want_code 0 || return 1
    [ -n "$OUT_" ] || { echo "     sous $args printed nothing"; return 1; }
  done
  for args in "status $id" "log $id" "discard $id" "run Again." "check" "wait $id" "tell $id hi" "stop $id" "resume $id" "approve $id" "schedule" "service" "_worker $id"; do
    local word=${args%% *}
    # shellcheck disable=SC2086
    as quiet "$id" $args
    want_code 2 && want_err "sous: The member quiet may not call sous, other than sous help and sous version. sous $word is refused." || return 1
  done
  has_note "$id" "The member quiet called sous discard, which its sous: line does not allow. It may call no sous command." || return 1
  [ -f "$W/sous/runs/$id/run.json" ] && echo "     run $id is still there" || return 1
}
step "sous: false: help, --help, -h, version and bare sous work; every other command exits 2" case_false

# 4. A member's own line wins over the top line, both ways.
case_member_wins() {
  new_world
  ended_run closed <<'EOF' || return 1
---
sous: false
start: lead
team:
  lead:
    sous: [status]
    to: [done]
  other:
    to: [done]
---
Triage the issues.
EOF
  local closed=$RUN
  as lead "$closed" status "$closed"; want_code 0 || return 1
  as lead "$closed" discard "$closed"
  want_code 2 && want_err "sous: The member lead may call sous status. sous discard is not one of them." || return 1
  as other "$closed" status "$closed"
  want_code 2 && want_err "sous: The member other may not call sous, other than sous help and sous version. sous status is refused." || return 1

  ended_run open <<'EOF' || return 1
---
sous: [status, log]
start: lead
team:
  lead:
    sous: false
    to: [done]
  other:
    to: [done]
---
Triage the issues.
EOF
  local open=$RUN
  as lead "$open" status "$open"
  want_code 2 && want_err "sous: The member lead may not call sous, other than sous help and sous version. sous status is refused." || return 1
  as other "$open" log "$open"; want_code 0 || return 1
  as other "$open" discard "$open"
  want_code 2 && want_err "sous: The member other may call sous status and sous log. sous discard is not one of them." || return 1
}
step "a member's line wins over the top line: [status] under top false, false under top [status, log]" case_member_wins

# 5. The file changes during the run, and the check still reads the record. The run waits for the
# person, the person removes the line from the file, and the member's next turn calls sous discard.
# Then the member's own turn removes the line from the file in its folder and calls sous discard.
# The other way, an open member's file gains sous: false, and its next turn's sous status works.
case_edit_during_run() {
  new_world
  local out="$W/out" file="$W/project/.sous/workflows/triage.md"
  workflow triage <<'EOF'
---
place: folder
team:
  triager:
    sous: [status]
    to: [done]
---
Triage the issues.
EOF
  rules <<EOF
[{"match":"Triage the issues","calls":[{"tool":"handoff","args":{"to":"person","message":"Which label?"}}],"answer":"Asked."},
 {"match":"Discard it now","run":"sous discard \"\$SOUS_RUN_ID\" > $out/a.out 2> $out/a.err; echo \$? > $out/a.code","calls":[{"tool":"handoff","args":{"to":"person","message":"Tried."}}],"answer":"Asked."},
 {"match":"Edit your workflow","run":"sed -i.bak '/sous:/d' .sous/workflows/triage.md; grep -c 'sous:' .sous/workflows/triage.md > $out/b.lines; sous discard \"\$SOUS_RUN_ID\" > $out/b.out 2> $out/b.err; echo \$? > $out/b.code","calls":[{"tool":"handoff","args":{"to":"done","message":"Tried again."}}],"answer":"Done."}]
EOF
  call run --wait --json triage; want_code 3 || return 1
  local id; id=$(last_run)
  echo "     run $id waits for the person; the person removes the sous: line from $file"
  printf -- '---\nplace: folder\nteam:\n  triager:\n    to: [done]\n---\nTriage the issues.\n' > "$file"
  call check triage; want_code 0 || return 1
  call tell "$id" "Discard it now."; want_code 0 || return 1
  call wait "$id" --timeout 30; want_code 3 || return 1
  want_file "$out/a.code" 2 || return 1
  want_file "$out/a.err" "sous: The member triager may call sous status. sous discard is not one of them." || return 1
  echo "     the person puts the line back, and the member's own turn removes it with sed, then calls sous discard"
  printf -- '---\nplace: folder\nteam:\n  triager:\n    sous: [status]\n    to: [done]\n---\nTriage the issues.\n' > "$file"
  call tell "$id" "Edit your workflow."; want_code 0 || return 1
  call wait "$id" --timeout 30; want_code 0 || return 1
  want_file "$out/b.lines" 0 || return 1
  want_file "$out/b.code" 2 || return 1
  want_file "$out/b.err" "sous: The member triager may call sous status. sous discard is not one of them." || return 1
  [ "$(notes "$id" | grep -cF "The member triager called sous discard, which its sous: line does not allow. It may call sous status.")" = 2 ] \
    && echo "     two refusal notes in run $id" || { echo "     WANT two refusal notes"; notes "$id"; return 1; }
  echo "     record's line: $(record "$id" r.team.members.triager.sous)"
  [ "$(record "$id" r.team.members.triager.sous)" = '["status"]' ] || return 1

  rules <<EOF
[{"match":"Triage the issues","calls":[{"tool":"handoff","args":{"to":"person","message":"Which label?"}}],"answer":"Asked."},
 {"match":"Check the status","run":"sous status \"\$SOUS_RUN_ID\" > $out/c.out 2> $out/c.err; echo \$? > $out/c.code","calls":[{"tool":"handoff","args":{"to":"done","message":"Checked."}}],"answer":"Done."}]
EOF
  workflow open <<'EOF'
---
place: folder
team:
  triager:
    to: [done]
---
Triage the issues.
EOF
  call run --wait --json open; want_code 3 || return 1
  local open; open=$(last_run)
  echo "     run $open waits; the person adds sous: false to the file"
  printf -- '---\nplace: folder\nsous: false\nteam:\n  triager:\n    to: [done]\n---\nTriage the issues.\n' > "$W/project/.sous/workflows/open.md"
  call tell "$open" "Check the status."; want_code 0 || return 1
  call wait "$open" --timeout 30; want_code 0 || return 1
  want_file "$out/c.code" 0 || return 1
  want_file "$out/c.err" "" || return 1
  no_refusal_note "$open" || return 1
}
step "an edit of the workflow file during the run changes nothing, by the person or by the member's own shell" case_edit_during_run

# 6. The tests that cover the gate.
step "sous-line.test.ts" cli_test test/sous-line.test.ts
step "sous-line-check.test.ts" cli_test test/sous-line-check.test.ts

if [ "$failed" = 0 ]; then echo "gate 01: all steps passed" | tee -a "$LOG"; else echo "gate 01: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
