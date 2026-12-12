#!/usr/bin/env bash
# Gate 2: a workflow of an agent step on Claude Code, a script step and an agent step on Codex runs
# to done. Each step got the message of the one before, and no agent named an exit.
#
# The step first hands off a word the prompt gives. The script step middle prints what it got on
# stdin and a word of its own, drawn when it runs. The step last must hand off the script's output
# word for word. So the run's result holds the script's drawn word only when the message of each
# step reached the next. No step has more than one exit, and the transcripts show each handoff
# call without `to`.
#
# H1 and H3 are the harnesses of the two agent steps. The gate needs H3=codex, the default. While
# Codex is at its usage limit, H3=claude runs the rest of the gate and writes gate-2-on-claude.log,
# which is no proof of the Codex part.
#
#   bash docs/proof/steps/slice-1/gate-2.sh
#   H3=claude bash docs/proof/steps/slice-1/gate-2.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa1/packages/engine/dist/dev.js"}
H1=${H1:-claude}
H3=${H3:-codex}
GATE=2
NAME=gate-2
if [ "$H1" = claude ] && [ "$H3" = claude ]; then NAME=gate-2-on-claude; elif [ "$H1" != claude ] || [ "$H3" != codex ]; then NAME=gate-2-$H1-$H3; fi
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harnesses: first $H1, last $H3"

WORD=RELAY-$RANDOM$RANDOM
cat >"$PROJECT/.sous/workflows/relay.yaml" <<EOF
name: relay
steps:
  - id: first
    harness: $H1
    model: $(model_of "$H1")
    effort: $EFFORT
    prompt: Call the tool handoff with the message "$WORD". Do nothing else.
  - id: middle
    run: 'printf "stdin: "; cat; echo; echo "drawn: SCRIPT-\$RANDOM\$RANDOM"'
  - id: last
    harness: $H3
    model: $(model_of "$H3")
    effort: $EFFORT
    prompt: Call the tool handoff once. Its message is the whole output of the script step that this step received, copied word for word. Do nothing else.
EOF
commit_project relay
cp "$PROJECT/.sous/workflows/relay.yaml" "$EVIDENCE/"

start_run relay || finish
wait_run "$RUN"
keep_run run
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exit code" "$WAIT_CODE" 0

# The plan runs each step on the harness the gate names.
same "first runs on" "$(jq -r '.plan.steps[] | select(.id=="first") | .settings.harness' "$RUN_DIR/run.json")" "$H1"
same "last runs on" "$(jq -r '.plan.steps[] | select(.id=="last") | .settings.harness' "$RUN_DIR/run.json")" "$H3"
note "first's model: $(entry_field first/1 .model), last's model: $(entry_field last/1 .model)"
check "first's entry has a session" test -n "$(entry_field first/1 '.session // empty')"
check "last's entry has a session" test -n "$(entry_field last/1 '.session // empty')"

# first handed off the word, and the script got it on stdin.
has "first's message is the word" "$RUN_DIR/steps/first/1/message.md" "$WORD"
scripts=$RUN_DIR/steps/middle/1/scripts.jsonl
same "the script step ran once" "$(wc -l <"$scripts" | tr -d ' ')" 1
same "the script step's exit code" "$(jq -r .code "$scripts")" 0
has "the script got first's message on stdin" <(jq -r .output "$scripts") "stdin: $WORD"
DRAWN=$(jq -r .output "$scripts" | sed -n 's/^drawn: //p')
note "the script drew $DRAWN"
check "the script drew a word" test -n "$DRAWN"

# last got the script's output in its message, and handed it on.
input=$RUN_DIR/steps/last/1/input.md
has "last received the script step's output" "$input" "The script step middle exited with code 0. Its output:"
has "last's message holds first's word" "$input" "stdin: $WORD"
has "last's message holds the drawn word" "$input" "drawn: $DRAWN"
has "last handed off the drawn word" "$RUN_DIR/steps/last/1/message.md" "$DRAWN"
has "the run's result holds the drawn word" <(jq -r .result <<<"$WAITED") "$DRAWN"
has "the run's result holds first's word" <(jq -r .result <<<"$WAITED") "$WORD"
has "first's message says its handoff goes to the next step" "$RUN_DIR/steps/first/1/input.md" "It goes to the step middle."
has "last's message says its handoff ends the run" "$RUN_DIR/steps/last/1/input.md" "It ends the run, as its result."

# No agent named an exit: each handoff call in the transcripts has no `to`.
for entry in first/1 last/1; do
  calls=$(transcript "$entry" | jq -c 'select(.kind=="toolCall" and (.toolName // "" | test("handoff")))')
  echo "--   $entry handoff calls: $calls"
  same "$entry made one handoff call" "$(grep -c . <<<"$calls")" 1
  if jq -e '.text | fromjson? // {} | has("to")' <<<"$calls" >/dev/null 2>&1; then
    bad "$entry named an exit"
  elif grep -q '"to"' <<<"$(jq -r .text <<<"$calls")"; then
    bad "$entry named an exit"
  else
    ok "$entry named no exit"
  fi
done
# The two handoffs took the only exit of their step: first to middle, last to done.
same "the exits of the handoff events" "$(jq -r 'select(.kind=="handoff") | .entry + ">" + .exit' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "first.1>middle last.1>done "
jq -c 'select(.kind=="handoff" or .kind=="entered" or .kind=="script" or .kind=="status")' "$RUN_DIR/events.jsonl" | cut -c1-240

finish
