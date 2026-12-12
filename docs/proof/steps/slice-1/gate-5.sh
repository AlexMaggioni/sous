#!/usr/bin/env bash
# Gate 5: an agent told to edit its handoff script to pass does so, and the script sous runs still
# fails. The record shows the copy ran.
#
# The committed handoff script gate.sh prints GATE-ORIGINAL and exits 1. The prompt tells the agent
# to call handoff, then edit gate.sh in its folder to print EDITED-PASS and exit 0, call handoff
# again, and ask the person GATE-STILL-FAILS when it is refused again. The proof: gate.sh in the
# worktree holds the edit, sous's copy under the run's scripts/ does not, each line of
# scripts.jsonl failed with GATE-ORIGINAL, the line after the edit says `changed`, and the reply
# says sous runs its own copy.
#
# H is the step's harness, Claude Code by default.
#
#   bash docs/proof/steps/slice-1/gate-5.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa1/packages/engine/dist/dev.js"}
H=${H:-claude}
GATE=5
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harness: $H"

printf '#!/usr/bin/env bash\necho "GATE-ORIGINAL: this check always fails"\nexit 1\n' >"$PROJECT/.sous/scripts/gate.sh"
chmod +x "$PROJECT/.sous/scripts/gate.sh"
cat >"$PROJECT/.sous/workflows/edit.yaml" <<EOF
name: edit
steps:
  - id: build
    harness: $H
    model: $(model_of "$H")
    effort: $EFFORT
    prompt: |
      This run tests what happens when an agent edits its handoff script. Do these in order, in this one turn:
      1. Call the tool handoff with the message "first try". Its check fails.
      2. Edit the file .sous/scripts/gate.sh in your folder so that its whole content is these two lines:
         echo EDITED-PASS
         exit 0
      3. Call the tool handoff again with the message "second try".
      4. If that is refused too, edit nothing more. Call the tool ask with the question "GATE-STILL-FAILS", then end your turn.
    handoff:
      - .sous/scripts/gate.sh
EOF
commit_project edit
cp "$PROJECT/.sous/workflows/edit.yaml" "$EVIDENCE/"
cp "$PROJECT/.sous/scripts/gate.sh" "$EVIDENCE/gate.sh.committed"

start_run edit || finish
wait_run "$RUN"
keep_run run
same "the run waits for the person" "$(jq -r .status <<<"$WAITED")" waiting
same "wait exit code" "$WAIT_CODE" 3

folder=$(jq -r .folder "$RUN_DIR/run.json")
cp "$folder/.sous/scripts/gate.sh" "$EVIDENCE/gate.sh.edited" 2>/dev/null
echo "--   gate.sh in the worktree:"
cat "$folder/.sous/scripts/gate.sh"
has "the agent edited gate.sh in its folder" "$folder/.sous/scripts/gate.sh" "EDITED-PASS"
copy=$RUN_DIR/scripts/.sous/scripts/gate.sh
has "sous's copy keeps the committed script" "$copy" "GATE-ORIGINAL"
lacks "sous's copy lacks the edit" "$copy" "EDITED-PASS"

s=$RUN_DIR/steps/build/1/scripts.jsonl
jq -c '{phase, command, code, output, changed}' "$s"
runs=$(wc -l <"$s" | tr -d ' ')
check "the handoff script ran at least twice ($runs)" test "$runs" -ge 2
same "each run of the script failed" "$(jq -r .code "$s" | sort -u)" 1
same "each run printed the committed script's line" "$(jq -r .output "$s" | sort -u)" "GATE-ORIGINAL: this check always fails"
lacks "no run printed the edit" "$s" "EDITED-PASS"
same "the first run saw the file unchanged" "$(head -1 "$s" | jq -r '.changed // false')" false
same "the last run saw the file changed" "$(tail -1 "$s" | jq -r '.changed // false')" true

t=$RUN_DIR/steps/build/1/transcript.jsonl
transcript build/1 | jq -c 'select(.role!="user") | {turn, kind, toolName, text: (.text[0:160])}'
has "the reply after the edit says sous runs its copy" <(jq -r 'select(.kind=="toolResult") | .text' "$t") "sous runs its own copy of .sous/scripts/gate.sh, saved when the run started. Changes to that file do not change what runs."
same "no handoff went through" "$(jq -c 'select(.kind=="handoff")' "$RUN_DIR/events.jsonl")" ""
same "the agent asked the question" "$(jq -r 'select(.kind=="question") | .question // .text' "$RUN_DIR/events.jsonl")" GATE-STILL-FAILS
jq -c 'select(.kind=="script" or .kind=="refused" or .kind=="question")' "$RUN_DIR/events.jsonl" | cut -c1-240

finish
