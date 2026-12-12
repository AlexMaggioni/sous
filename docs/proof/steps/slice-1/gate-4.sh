#!/usr/bin/env bash
# Gate 4: a handoff script that fails returns its output to the agent in the same turn, and the
# handoff goes through once it passes.
#
# The step's handoff script check.sh fails until the folder has the file ready.txt with a word that
# only the script's output gives. The prompt tells the agent to call handoff, read the refusal,
# make the file and call handoff again, all in one turn. The proof: the refusal with the script's
# output in the transcript, ready.txt with the word, both calls in turn 1, entry.json with one
# turn, scripts.jsonl with exit codes 1 then 0, and the events refused then handoff.
#
# H is the step's harness, Claude Code by default.
#
#   bash docs/proof/steps/slice-1/gate-4.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa1/packages/engine/dist/dev.js"}
H=${H:-claude}
GATE=4
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harness: $H"

WORD=READY-$RANDOM$RANDOM
cat >"$PROJECT/.sous/scripts/check.sh" <<EOF
#!/usr/bin/env bash
if grep -qx "$WORD" ready.txt 2>/dev/null; then
  echo "check passed"
  exit 0
fi
echo "CHECK-FAILED: the file ready.txt must hold the one line $WORD"
exit 1
EOF
chmod +x "$PROJECT/.sous/scripts/check.sh"
cat >"$PROJECT/.sous/workflows/fix.yaml" <<EOF
name: fix
steps:
  - id: build
    harness: $H
    model: $(model_of "$H")
    effort: $EFFORT
    prompt: |
      Do these in order, all in this one turn, without ending your turn in between:
      1. Call the tool handoff with the message "first try". A check runs first, and it fails.
      2. Read the output of the failed check in the reply. It names a file and the line it must hold.
      3. Write that file in your folder with that line.
      4. Call the tool handoff again with the message "second try".
    handoff:
      - .sous/scripts/check.sh
EOF
commit_project fix
cp "$PROJECT/.sous/workflows/fix.yaml" "$PROJECT/.sous/scripts/check.sh" "$EVIDENCE/"

start_run fix || finish
folder_of_run() { jq -r .folder "$RUN_DIR/run.json"; }
wait_run "$RUN"
keep_run run
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exit code" "$WAIT_CODE" 0

t=$RUN_DIR/steps/build/1/transcript.jsonl
transcript build/1 | jq -c 'select(.role!="user") | {turn, kind, toolName, text: (.text[0:200])}'
refusal=$(jq -r 'select(.kind=="toolResult" and (.text|test("did not go through")))| .text' "$t" | head -c 2000)
echo "--   the refusal: $refusal"
has "the refusal names the script and its exit code" <(echo "$refusal") "The handoff did not go through. The handoff script .sous/scripts/check.sh failed with exit code 1. Its output:"
has "the refusal holds the script's output" <(echo "$refusal") "CHECK-FAILED: the file ready.txt must hold the one line $WORD"
has "the refusal asks to fix and call again" <(echo "$refusal") "Fix the cause and call handoff again."
has "a later reply accepts the handoff" <(jq -r 'select(.kind=="toolResult") | .text' "$t") "Handed off. This was the last step, so the run ends with your message as its result."
same "handoff calls" "$(jq -r 'select(.kind=="toolCall" and (.toolName // "" | test("handoff"))) | .text | fromjson | .message' "$t" | tr '\n' '|')" "first try|second try|"
same "the turns of the handoff calls and their replies" "$(jq -r 'select((.kind=="toolCall" and (.toolName // "" | test("handoff"))) or (.kind=="toolResult" and (.text|test("handoff|Handed off")))) | .turn' "$t" | sort -u | tr '\n' ' ')" "1 "
same "entry.json counts one turn" "$(entry_field build/1 .turns)" 1

folder=$(folder_of_run)
cp "$folder/ready.txt" "$EVIDENCE/ready.txt" 2>/dev/null
same "the agent made ready.txt with the word from the output" "$(cat "$folder/ready.txt" 2>/dev/null | tr -d '\r')" "$WORD"

s=$RUN_DIR/steps/build/1/scripts.jsonl
jq -c '{phase, command, code, output}' "$s"
same "scripts.jsonl exit codes" "$(jq -r .code "$s" | tr '\n' ' ')" "1 0 "
same "scripts.jsonl phases" "$(jq -r .phase "$s" | sort -u)" handoff
same "the events" "$(jq -r 'select(.entry=="build.1") | .kind + (if .why then ":" + .why else "" end)' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "entered script refused:script script handoff "
has "the run's result is the second message" <(jq -r .result <<<"$WAITED") "second try"

finish
