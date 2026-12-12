#!/usr/bin/env bash
# Gate 6: an approval stops a hands-off run. The person's note reaches the next step, and the other
# exit goes back.
#
# draft hands off, the approval step check waits with the exits ship (to publish) and revise (back
# to draft), and publish hands off the note it received. The run starts with --hands-off. The
# person first picks revise with a note, which sends the run back to draft. The run then waits at
# the approval again, and the person picks ship with a second note. The proof: the run waits each
# time with the approval, the entries go draft, check, draft, check, publish, and the notes are
# in the input.md of draft.2 and publish.1 and in the agents' messages.
#
# H is the harness of the two agent steps, Claude Code by default.
#
#   bash docs/proof/steps/slice-1/gate-6.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa1/packages/engine/dist/dev.js"}
H=${H:-claude}
GATE=6
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harness: $H"

cat >"$PROJECT/.sous/workflows/publish.yaml" <<EOF
name: publish
defaults: { harness: $H, model: $(model_of "$H"), effort: $EFFORT }
steps:
  - id: draft
    prompt: |
      Call the tool handoff once and do nothing else. Its message is "DRAFT, entry N", where N is the entry number of this step from the line "This is entry N" of this message. If this message holds a note from the person, add a second line to your message: "Note: " and the note, word for word.
  - id: check
    approval: Read the draft. Ship it, or send it back with a note.
    to:
      - step: publish
        name: ship
      - step: draft
        name: revise
        when: The draft needs changes. The note says which.
  - id: publish
    prompt: |
      Call the tool handoff once and do nothing else. Its message is the note the person wrote at the approval step, word for word.
EOF
commit_project publish
cp "$PROJECT/.sous/workflows/publish.yaml" "$EVIDENCE/"
NOTE1=REVISE-NOTE-$RANDOM
NOTE2=SHIP-NOTE-$RANDOM

start_run publish --hands-off || finish
same "run.json says hands-off" "$(jq -r .handsOff "$RUN_DIR/run.json")" true

wait_run "$RUN"
echo "$WAITED" | jq -c '{status, waits}'
same "the hands-off run waits at the approval" "$(jq -r .status <<<"$WAITED")" waiting
same "wait exit code" "$WAIT_CODE" 3
same "what it waits for" "$(jq -r '[.waits[]? | .entry] | join(" ")' <<<"$WAITED")" check.1
sous status "$RUN" >"$EVIDENCE/status-1.txt" 2>&1
cat "$EVIDENCE/status-1.txt"
has "status shows the approval's text" "$EVIDENCE/status-1.txt" "Read the draft. Ship it, or send it back with a note."
has "status shows the exit ship" "$EVIDENCE/status-1.txt" "ship"
has "status shows the exit revise" "$EVIDENCE/status-1.txt" "revise"

echo "== approve --exit revise --note $NOTE1"
sous approve "$RUN" --exit revise --note "$NOTE1"
same "approve exit code" "$?" 0
wait_run "$RUN"
same "the run waits at the approval again" "$(jq -r .status <<<"$WAITED")" waiting
same "what it waits for now" "$(jq -r '[.waits[]? | .entry] | join(" ")' <<<"$WAITED")" check.2

echo "== approve --exit ship --note $NOTE2"
sous approve "$RUN" --exit ship --note "$NOTE2"
same "approve exit code" "$?" 0
wait_run "$RUN"
keep_run run
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exit code" "$WAIT_CODE" 0

same "the entries, in order" "$(jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "draft.1 check.1 draft.2 check.2 publish.1 "
same "the exits the person picked" "$(jq -r 'select(.kind=="approved") | .entry + ">" + .exit' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "check.1>revise check.2>ship "
d2=$RUN_DIR/steps/draft/2/input.md
p1=$RUN_DIR/steps/publish/1/input.md
has "draft.2 received the choice" "$d2" "The person chose the exit revise at the approval step check."
has "draft.2 received the note" "$d2" "$NOTE1"
has "draft.2's message carries the note" "$RUN_DIR/steps/draft/2/message.md" "$NOTE1"
has "publish.1 received the choice" "$p1" "The person chose the exit ship at the approval step check."
has "publish.1 received the note" "$p1" "$NOTE2"
lacks "publish.1 did not get the first note" "$p1" "$NOTE1"
has "the run's result is the second note" <(jq -r .result <<<"$WAITED") "$NOTE2"
jq -c 'select(.kind=="approval" or .kind=="approved" or .kind=="status" or .kind=="question")' "$RUN_DIR/events.jsonl" | cut -c1-240

finish
