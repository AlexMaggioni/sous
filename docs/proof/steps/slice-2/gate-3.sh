#!/usr/bin/env bash
# Gate 3: a JSON output that breaks its schema is refused with the error, then accepted once fixed.
#
# The step decide declares verdict.json with a schema: an object with a boolean ship and an
# integer count of 1 or more, and no other key. Its prompt gives a first content that breaks the
# schema on both keys, then tells the agent to call handoff, read the errors in the reply, fix the
# file and call handoff again, all in one turn. The prompt does not say how to fix it: the message
# carries the schema and the reply the errors. The proof is in the run's files: the refusal with
# each error in the transcript, the accepted second call in the same turn, the events refused (why
# schema) then handoff, and the verdict.json in the entry's out/ that matches the schema.
#
# H is the step's harness, Claude Code by default.
#
#   bash docs/proof/steps/slice-2/gate-3.sh
#   H=codex bash docs/proof/steps/slice-2/gate-3.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa2/packages/engine/dist/dev.js"}
H=${H:-claude}
GATE=3
if [ "$H" != claude ]; then NAME=gate-3-$H; fi
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harness: $H"

cat >"$PROJECT/.sous/workflows/verdict.yaml" <<EOF
name: verdict
steps:
  - id: decide
    harness: $H
    model: $(model_of "$H")
    effort: $EFFORT
    outputs:
      verdict.json:
        description: The verdict.
        schema:
          type: object
          required: [ship, count]
          additionalProperties: false
          properties:
            ship: { type: boolean }
            count: { type: integer, minimum: 1 }
    prompt: |
      This is a test of sous's schema check. Do these in order, all in this one turn, without ending your turn in between:
      1. Save verdict.json in the folder this message names, with exactly this content: {"ship": "yes", "count": 0}
      2. Call the tool handoff with the message "first try". It is refused.
      3. Read the reply. It names what is wrong with the file. Change the file so it matches the JSON Schema this message gives.
      4. Call the tool handoff again with the message "second try".
EOF
commit_project verdict
cp "$PROJECT/.sous/workflows/verdict.yaml" "$EVIDENCE/"

check "sous check passes the workflow" sous check verdict
start_run verdict || finish
wait_run "$RUN"
keep_run run
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exit code" "$WAIT_CODE" 0

input=$RUN_DIR/steps/decide/1/input.md
has "the message carries the schema" "$input" "It must match this JSON Schema:"
has "the message carries the schema's keys" "$input" '"minimum": 1'

t=$RUN_DIR/steps/decide/1/transcript.jsonl
jq -c 'select(.role!="user") | {turn, kind, toolName, text: (.text[0:220])}' "$t"
refusal=$(jq -r 'select(.kind=="toolResult" and (.text|test("did not go through"))) | .text' "$t")
echo "--   the refusals: $refusal"
same "one refusal" "$(grep -c 'did not go through' <<<"$refusal")" 1
has "the refusal says verdict.json breaks its schema" <(echo "$refusal") "The handoff did not go through. verdict.json does not match its schema: "
has "the refusal names the error of ship" <(echo "$refusal") "ship"
has "the refusal names the error of count" <(echo "$refusal") "count"
has "the refusal asks to fix the file" <(echo "$refusal") "Fix the file and call handoff again."
has "a later reply accepts the handoff" <(jq -r 'select(.kind=="toolResult") | .text' "$t") "Handed off. This was the last step, so the run ends with your message as its result."
same "handoff calls" "$(jq -r 'select(.kind=="toolCall" and (.toolName // "" | test("handoff"))) | .text | fromjson | .message' "$t" | tr '\n' '|')" "first try|second try|"
same "the turns of the handoff calls and their replies" "$(jq -r 'select((.kind=="toolCall" and (.toolName // "" | test("handoff"))) or (.kind=="toolResult" and (.text|test("did not go through|Handed off")))) | .turn' "$t" | sort -u | tr '\n' ' ')" "1 "
same "the events of decide.1" "$(jq -r 'select(.entry=="decide.1") | .kind + (if .why then ":" + .why else "" end)' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "entered refused:schema handoff "

# The file sous kept matches the schema.
v=$RUN_DIR/steps/decide/1/out/verdict.json
echo "--   the saved verdict.json: $(cat "$v" 2>/dev/null)"
same "ship is a boolean" "$(jq -r '.ship | type' "$v" 2>/dev/null)" boolean
same "count is an integer of 1 or more" "$(jq -r '.count | (type == "number" and . == floor and . >= 1)' "$v" 2>/dev/null)" true
same "no other key" "$(jq -r 'keys | join(",")' "$v" 2>/dev/null)" "count,ship"
has "the run's result is the second message" <(jq -r .result <<<"$WAITED") "second try"

finish
