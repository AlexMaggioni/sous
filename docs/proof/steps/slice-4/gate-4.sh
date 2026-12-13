#!/usr/bin/env bash
# Gate 4: with `helpers: ask`, the helper starts only after the person approves. With `off`, a start
# is refused. A start past `max` is refused with the cap.
#
# Three runs, one per mode, side by side in one home, each with one agent step on real Claude Code
# (haiku, low effort).
#
# ask: the step `lead` (`helpers: ask`) starts the helper scout and ends its turn. The script checks
# the reply to start, the approval in `sous2 status`, and the `approval` event, which carries the
# starter's entry lead.1 in `entry` and the helper's frame path lead.1/~scout in `helper`
# (decision 116). It waits 20 seconds and checks that the run's files hold no frame of the helper
# and no folder of it, and that no helper event was written. Then `sous2 approve <run>
# lead.1/~scout`, and the `approved` event with the same `entry` and `helper`; the helper's
# `started` event comes after it, its frame and folder appear, and scout's code reaches lead.
#
# off: the step `solo` (`helpers: off`) calls start. Its reply must read, word for word, "This step
# does not allow helpers. Do the side task yourself.", and the run holds no helper.
#
# max: the step `capped` (`helpers: { mode: on, max: 1 }`) starts scout1, then scout2. The second
# reply must be, word for word, decision 116's refusal with the cap of 1 and where it is set.
#
#   bash docs/proof/steps/slice-4/gate-4.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa4/packages/cli2/dist/cli.js"}
GATE=4
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

SCOUT=SCOUT-$RANDOM$RANDOM
cat >"$PROJECT/.sous/workflows/asking.yaml" <<EOF
name: asking
steps:
  - id: lead
    helpers: ask
    prompt: |
      1. Call the tool start with name "scout", why "finds the code", and prompt: Call the tool handoff with the message "$SCOUT".
      2. End your turn now, without a handoff. The helper's result comes to you as a message.
      3. When scout's result comes, call the tool handoff with the message "scout said " followed by scout's message.
EOF
cat >"$PROJECT/.sous/workflows/refusing.yaml" <<'EOF'
name: refusing
steps:
  - id: solo
    helpers: off
    prompt: |
      1. Call the tool start with name "scout" and prompt: Call the tool handoff with the message "hi".
      2. Then call the tool handoff with the message "start answered: " followed by the text start answered, word for word.
EOF
cat >"$PROJECT/.sous/workflows/capping.yaml" <<'EOF'
name: capping
steps:
  - id: capped
    helpers:
      mode: on
      max: 1
    prompt: |
      1. Call the tool start with name "scout1" and prompt: Call the tool handoff with the message "ONE".
      2. Call the tool start with name "scout2" and prompt: Call the tool handoff with the message "TWO".
      3. End your turn now, without a handoff. A helper's result comes to you as a message.
      4. When scout1's result comes, call the tool handoff with the message "scout1 said " followed by scout1's message.
EOF
commit_project gate-4
cp "$PROJECT"/.sous/workflows/*.yaml "$EVIDENCE/"
note "scout's code: $SCOUT"

start_run asking || finish
ASK_RUN=$RUN
start_run refusing || finish
OFF_RUN=$RUN
start_run capping || finish
MAX_RUN=$RUN
CAP_SENTENCE='This entry started 1 helper already, the cap of the step capped, so scout2 does not start. Do the side task yourself. The cap is `max` under `helpers`. A step sets it in the workflow file, and `defaults` set it in the workflow, in `.sous/config.json` or in `~/.sous/config.json`.'

echo
echo "== ask: $ASK_RUN"
RUN=$ASK_RUN
RUN_DIR=$SOUS_HOME/runs/$RUN
sous wait "$RUN" --timeout "$WAIT_S" >"$EVIDENCE/ask-wait.out" 2>&1
same "sous2 wait exits 3: the run waits for the person" "$?" 3
cat "$EVIDENCE/ask-wait.out"
# wait returns once the approval shows, even while lead's turn goes on. The checks read the run once it rests.
for _ in $(seq 1 120); do [ "$(shown "$RUN")" = waiting ] && break; sleep 1; done
sous status "$RUN" --tree | tee "$EVIDENCE/ask-status-before.txt"
has "status shows the approval of lead.1/~scout" "$EVIDENCE/ask-status-before.txt" "lead.1/~scout needs approval: lead.1 asks to start the helper scout:"
has "status gives the command with the helper's frame path" "$EVIDENCE/ask-status-before.txt" "sous2 approve $RUN lead.1/~scout"
same "the start's reply, word for word" \
  "$(transcript lead.1 | jq -r 'select(.kind=="toolResult" and (.text|test("helper scout"))) | .text' | head -1)" \
  "Asked the person to approve the helper scout. It starts once they approve, and a refusal comes to you as a message. Go on with your work, or end your turn without a handoff to wait."
has "lead's note says the person approves each helper" "$(entry_dir lead.1)/input.md" "You may start helpers in this step, at most 8. The person approves each one first."
grep '"kind":"approval"' "$RUN_DIR/events.jsonl" | tee "$EVIDENCE/ask-approval-event.txt"
same "the approval event: entry is the starter's entry, helper is the helper's frame path, exits approve and refuse" \
  "$(jq -r 'select(.kind=="approval") | [.frame, .entry, .helper, (.exits|join(","))] | join(" | ")' "$RUN_DIR/events.jsonl")" " | lead.1 | lead.1/~scout | approve,refuse"
note "waiting 20 seconds with the approval open"
sleep 20
mkdir -p "$EVIDENCE/ask-before-approve"
cp "$RUN_DIR/state.json" "$RUN_DIR/events.jsonl" "$EVIDENCE/ask-before-approve/"
same "before the approval, the run's state has no frame of the helper" "$(jq -r '.frames | keys | map(select(test("~"))) | join(" ")' "$RUN_DIR/state.json")" ""
same "before the approval, the helper's record waits for approval" "$(jq -r '.helpers["lead.1/~scout"].waits' "$RUN_DIR/state.json")" approval
check "before the approval, lead.1 has no helpers folder" test ! -e "$RUN_DIR/steps/lead/1/helpers"
same "before the approval, no helper event and no helper entry was written" "$(grep -cE '"kind":"helper"|"entry":"lead\.1/~' "$RUN_DIR/events.jsonl")" 0
same "before the approval, the run still waits" "$(shown "$RUN")" waiting

sous approve "$RUN" lead.1/~scout | tee "$EVIDENCE/ask-approve.out"
same "sous2 approve <run> lead.1/~scout exits 0" "${PIPESTATUS[0]}" 0
wait_run "$RUN"
keep_run ask-run
same "the ask run ended" "$(jq -r .status <<<"$WAITED")" done
grep -E '"kind":"(approval|approved|helper)"' "$RUN_DIR/events.jsonl" | tee "$EVIDENCE/ask-helper-events.txt"
same "the approved event: entry is the starter's entry, helper is the helper's frame path, exit approve" \
  "$(jq -r 'select(.kind=="approved") | [.frame, .entry, .helper, .exit] | join(" | ")' "$RUN_DIR/events.jsonl")" " | lead.1 | lead.1/~scout | approve"
same "the helper started only after the approval: approval, approved, then started" \
  "$(jq -r 'select(.kind=="approval" or .kind=="approved" or (.kind=="helper" and .what=="started")) | .kind' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "approval approved helper "
same "the first entry of the helper came after the approval" \
  "$(jq -s -r '(map(select(.kind=="approved"))[0].seq) < (map(select(.kind=="entered" and (.entry|startswith("lead.1/~scout"))))[0].seq)' "$RUN_DIR/events.jsonl")" true
same "after the approval, the helper's frame is in the state" "$(jq -r '.frames | keys | map(select(test("~"))) | join(" ")' "$RUN_DIR/state.json")" "lead.1/~scout"
same "the helper handed off its code" "$(cat "$(entry_dir lead.1/~scout/main.1)/message.md")" "$SCOUT"
told lead.1 >"$EVIDENCE/lead-told.txt"
has "lead's session got scout's result with its note, as Claude Code's file of the session shows" "$EVIDENCE/lead-told.txt" "The helper scout is done. No helper of yours still works. The message below is from scout.

$SCOUT"
has "lead's handoff carries scout's code" "$(entry_dir lead.1)/message.md" "$SCOUT"

echo
echo "== off: $OFF_RUN"
RUN=$OFF_RUN
RUN_DIR=$SOUS_HOME/runs/$RUN
wait_run "$RUN"
keep_run off-run
same "the off run ended" "$(jq -r .status <<<"$WAITED")" done
transcript solo.1 | jq -c '{turn, role, kind, toolName, text: (.text[0:200])}' | tee "$EVIDENCE/off-transcript-short.txt"
same "solo called start" "$(transcript solo.1 | jq -r 'select(.kind=="toolCall" and .toolName=="mcp__sous__start") | .text | fromjson | .name')" scout
same "start's reply, word for word" "$(transcript solo.1 | jq -r 'select(.kind=="toolResult") | .text' | head -1)" "This step does not allow helpers. Do the side task yourself."
lacks "solo's note offers no helpers" "$(entry_dir solo.1)/input.md" "You may start helpers"
same "the off run has no helper frame, record or folder" "$(jq -r '((.frames|keys|map(select(test("~")))) + ((.helpers // {})|keys)) | join(" ")' "$RUN_DIR/state.json")$(ls "$RUN_DIR/steps/solo/1" | grep -c helpers)" "0"
same "the off run wrote no helper or approval event" "$(grep -cE '"kind":"(helper|approval)"' "$RUN_DIR/events.jsonl")" 0

echo
echo "== max: $MAX_RUN"
RUN=$MAX_RUN
RUN_DIR=$SOUS_HOME/runs/$RUN
wait_run "$RUN"
keep_run max-run
same "the max run ended" "$(jq -r .status <<<"$WAITED")" done
transcript capped.1 | jq -c '{turn, role, kind, toolName, text: (.text[0:200])}' | tee "$EVIDENCE/max-transcript-short.txt"
has "capped's note gives its cap" "$(entry_dir capped.1)/input.md" "You may start helpers in this step, at most 1."
same "capped called start for scout1, then scout2" "$(transcript capped.1 | jq -r 'select(.kind=="toolCall" and .toolName=="mcp__sous__start") | .text | fromjson | .name' | tr '\n' ' ')" "scout1 scout2 "
same "the reply to the first start" "$(transcript capped.1 | jq -r 'select(.kind=="toolResult") | .text' | head -1 | cut -c1-26)" "Started the helper scout1:"
same "the reply to the second start, word for word" "$(transcript capped.1 | jq -r 'select(.kind=="toolResult") | .text' | sed -n 2p)" "$CAP_SENTENCE"
same "the max run has the one helper scout1" "$(jq -r '.frames | keys | map(select(test("~"))) | join(" ")' "$RUN_DIR/state.json") / $(jq -r '.helpers | keys | join(" ")' "$RUN_DIR/state.json")" "capped.1/~scout1 / capped.1/~scout1"
same "the max run's helper events are scout1's only" "$(jq -r 'select(.kind=="helper") | "\(.name) \(.what)"' "$RUN_DIR/events.jsonl" | tr '\n' ',')" "scout1 started,scout1 ended,"
has "capped's handoff carries scout1's message" "$(entry_dir capped.1)/message.md" "ONE"

finish
