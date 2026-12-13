#!/usr/bin/env bash
# Gate 2: a question inside a nested workflow shows with its entry path, and `tell` answers it.
#
# The workflow `qouter` has the workflow step `wrap`, which runs `qinner`, then the agent step
# `after`. qinner's agent step `asker`, on real Claude Code (haiku, low effort), asks the person
# for a code word with the tool ask. The script then reads where the question shows: the exit 3
# line of `sous2 wait` and its --json answer, `sous2 status` (the list, the run, and --tree), and
# `GET /api/v1/runs/<id>` of the API. Each must name the entry wrap.1/asker.1. It answers with
# `sous2 tell <run> wrap.1/asker.1 <answer>`, and the entry must go on in the same session with
# "The person answered:" and the answer, hand it off, and the run must end done with it.
#
#   bash docs/proof/steps/slice-4/gate-2.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa4/packages/cli2/dist/cli.js"}
GATE=2
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

ANSWER=PELICAN-$RANDOM
QUESTION="What is the code word?"
cat >"$PROJECT/.sous/workflows/qouter.yaml" <<'EOF'
name: qouter
steps:
  - id: wrap
    workflow: qinner
  - id: after
    prompt: Call the tool handoff with the message "AFTER got " followed by the message you received, word for word.
EOF
cat >"$PROJECT/.sous/workflows/qinner.yaml" <<EOF
name: qinner
steps:
  - id: asker
    prompt: Call the tool ask with the question "$QUESTION" and end your turn. When the answer comes, call the tool handoff with the answer as your message, exactly.
EOF
commit_project gate-2
cp "$PROJECT/.sous/workflows/qouter.yaml" "$PROJECT/.sous/workflows/qinner.yaml" "$EVIDENCE/"
note "the answer: $ANSWER"
ENTRY=wrap.1/asker.1

start_run qouter || finish

echo
echo "== sous2 wait"
sous wait "$RUN" --timeout "$WAIT_S" >"$EVIDENCE/wait.out" 2>"$EVIDENCE/wait.err"
code=$?
cat "$EVIDENCE/wait.out" "$EVIDENCE/wait.err"
same "sous2 wait exits 3 for the question" "$code" 3
has "the exit 3 line of sous2 wait shows the question" "$EVIDENCE/wait.out" "$QUESTION"
has "the exit 3 line of sous2 wait names the entry path $ENTRY" "$EVIDENCE/wait.out" "$ENTRY"
wait_run "$RUN" 30
echo "$WAITED" | jq . >"$EVIDENCE/wait.json"
same "sous2 wait --json exits 3" "$WAIT_CODE" 3
same "sous2 wait --json names the question's entry and text" "$(jq -r '.waits | map(.kind + " " + .entry + " " + .text) | join(",")' <<<"$WAITED")" "question $ENTRY $QUESTION"

echo
echo "== sous2 status"
sous status | tee "$EVIDENCE/status-list.txt"
has "the list shows the question with its entry path" "$EVIDENCE/status-list.txt" "  $ENTRY asks: $QUESTION"
sous status "$RUN" --tree | tee "$EVIDENCE/status-tree.txt"
same "the run shows waiting" "$(shown "$RUN")" waiting
has "status <run> shows the question with its entry path" "$EVIDENCE/status-tree.txt" "$ENTRY asks: $QUESTION"
has "status <run> gives the command that answers it" "$EVIDENCE/status-tree.txt" "sous2 tell $RUN $ENTRY \"<answer>\""
has "status --tree shows the nested entry waiting under wrap" "$EVIDENCE/status-tree.txt" "    asker  waiting  ($ENTRY waiting)"

echo
echo "== GET /api/v1/runs/<id>"
api GET "/runs/$RUN" >"$WORLD/get.txt"
same "GET /runs/<id> answers 200" "$(tail -1 "$WORLD/get.txt")" 200
sed '$d' "$WORLD/get.txt" | jq . >"$EVIDENCE/get-run.json"
jq -c '{status, at, waits}' "$EVIDENCE/get-run.json"
same "the API's waits name the entry path" "$(jq -r '.waits | map(.kind + " " + .entry + " " + .text) | join(",")' "$EVIDENCE/get-run.json")" "question $ENTRY $QUESTION"
same "the API's frames hold the entry waiting in wrap.1's child frame" \
  "$(jq -r '.frame.steps[] | select(.id=="wrap") | .entries[0].frames[0] | .path + " " + .kind + " " + (.steps[0].entries[0] | .path + " " + .state)' "$EVIDENCE/get-run.json")" "wrap.1 workflow $ENTRY waiting"
same "the question event names the entry and the child frame" \
  "$(jq -r 'select(.kind=="question") | [.frame, .entry, .to, .text] | join(" | ")' "$RUN_DIR/events.jsonl")" "wrap.1 | $ENTRY | person | $QUESTION"
session=$(entry_field "$ENTRY" .session)
note "asker's session: $session"

echo
echo "== sous2 tell $RUN $ENTRY $ANSWER"
sous tell "$RUN" "$ENTRY" "$ANSWER" | tee "$EVIDENCE/tell.out"
same "sous2 tell exits 0" "${PIPESTATUS[0]}" 0
wait_run "$RUN"
keep_run run
sous status "$RUN" --tree | tee "$EVIDENCE/status-tree-done.txt"
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exits 0" "$WAIT_CODE" 0
same "the answer event names the entry, by the person" "$(jq -r 'select(.kind=="answer") | [.frame, .entry, .by, .text] | join(" | ")' "$RUN_DIR/events.jsonl")" "wrap.1 | $ENTRY | person | $ANSWER"
transcript "$ENTRY" | jq -c '{turn, role, kind, toolName, text: (.text[0:160])}' | tee "$EVIDENCE/asker-transcript-short.txt"
same "asker called ask with the question" "$(transcript "$ENTRY" | jq -r 'select(.kind=="toolCall" and .toolName=="mcp__sous__ask") | .text | fromjson | .question')" "$QUESTION"
has "asker's next turn got the answer as \"The person answered:\"" <(transcript "$ENTRY" | jq -r 'select(.role=="user") | .text') "The person answered:

$ANSWER"
same "the entry went on in the same session" "$(entry_field "$ENTRY" .session)" "$session"
same "the entry had two turns: the question, then the answer" "$(entry_field "$ENTRY" .turns)" 2
same "asker handed off the answer" "$(cat "$(entry_dir "$ENTRY")/message.md")" "$ANSWER"
same "each entry entered once" "$(entered)" "wrap.1 $ENTRY after.1 "
has "after got the answer as the nested workflow's last message" "$(entry_dir after.1)/input.md" "The workflow step wrap ended. Its last step said:

$ANSWER"
has "the run's result carries the answer" <(jq -r .result <<<"$WAITED") "$ANSWER"

finish
