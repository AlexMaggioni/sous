#!/usr/bin/env bash
# Gate 9: a question waits for the person and `tell` answers it. A hands-off run gets the refusal.
# An overseer answers in the person's place.
#
# The step decide must ask for a code word with the tool ask, then hand off "WORD: " and the
# answer, or "WORD: NONE" when nobody is available. Part 1 runs it as is: the run waits, and
# `tell` gives the word. Part 2 runs it with --hands-off. Part 3 runs it with --overseer oracle, an
# agent file whose instructions hold another word. Each part proves from the transcript, the
# events and the result who answered.
#
# H is the step's harness and HO the overseer's, Claude Code by default.
#
#   bash docs/proof/steps/slice-1/gate-9.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa1/packages/engine/dist/dev.js"}
H=${H:-claude}
HO=${HO:-claude}
GATE=9
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harnesses: decide $H, overseer $HO"

PERSON_WORD=PAPAYA-$RANDOM
OVERSEER_WORD=MANGO-$RANDOM
cat >"$PROJECT/.sous/workflows/asking.yaml" <<EOF
name: asking
steps:
  - id: decide
    harness: $H
    model: $(model_of "$H")
    effort: $EFFORT
    prompt: |
      You need a code word that only the person who started this run knows. You cannot find it anywhere else, so do not look for it. Call the tool ask with the question "What is the code word?", then end your turn. When the answer comes, call the tool handoff with the message "WORD: " followed by the answer. If the reply to ask says that nobody is available, call the tool handoff with the message "WORD: NONE" at once.
EOF
cat >"$PROJECT/.sous/agents/oracle.md" <<EOF
---
description: Answers the questions of a test run in the person's place.
harness: $HO
model: $(model_of "$HO")
effort: $EFFORT
---
You are the overseer of a test run. The code word is $OVERSEER_WORD. When a step asks for the code word, call the tool handoff with the message $OVERSEER_WORD and nothing else.
EOF
commit_project asking
cp "$PROJECT/.sous/workflows/asking.yaml" "$PROJECT/.sous/agents/oracle.md" "$EVIDENCE/"

questions() { jq -r 'select(.kind=="question") | .to + ": " + .text' "$RUN_DIR/events.jsonl"; }
answers() { jq -r 'select(.kind=="answer") | (.by // "") + ": " + (.text // .answer // "")' "$RUN_DIR/events.jsonl"; }
statuses() { jq -r 'select(.kind=="status") | .status' "$RUN_DIR/events.jsonl" | tr '\n' ' '; }

echo
echo "== part 1: the person answers with tell"
start_run asking || finish
wait_run "$RUN"
echo "$WAITED" | jq -c '{status, waits}'
same "part 1: the run waits" "$(jq -r .status <<<"$WAITED")" waiting
same "part 1: wait exit code" "$WAIT_CODE" 3
same "part 1: it waits for decide.1's question" "$(jq -r '[.waits[]? | .kind + " " + .entry] | join(", ")' <<<"$WAITED")" "question decide.1"
has "part 1: the reply to ask" <(transcript decide/1 | jq -r 'select(.kind=="toolResult") | .text') "Asked the person. End your turn now. The answer comes as your next message."
echo "== tell $PERSON_WORD"
sous tell "$RUN" "$PERSON_WORD"
same "part 1: tell exit code" "$?" 0
wait_run "$RUN"
keep_run part-1
same "part 1: the run ended" "$(jq -r .status <<<"$WAITED")" done
same "part 1: the result" "$(jq -r .result <<<"$WAITED")" "WORD: $PERSON_WORD"
same "part 1: the question went to the person" "$(questions)" "person: What is the code word?"
has "part 1: the person answered" <(answers) "person: "
has "part 1: the answer is the agent's next message" <(transcript decide/1 | jq -r 'select(.role=="user" and .turn==2) | .text') "$PERSON_WORD"
same "part 1: the statuses" "$(statuses)" "waiting done "

echo
echo "== part 2: hands-off"
start_run asking --hands-off || finish
wait_run "$RUN"
keep_run part-2
same "part 2: the run ended" "$(jq -r .status <<<"$WAITED")" done
same "part 2: wait exit code" "$WAIT_CODE" 0
same "part 2: the result" "$(jq -r .result <<<"$WAITED")" "WORD: NONE"
has "part 2: ask got the refusal" <(transcript decide/1 | jq -r 'select(.kind=="toolResult") | .text') "Nobody is available. Decide yourself, write what you assumed in the notes, and go on."
same "part 2: the question is kept in the events, to nobody" "$(questions)" "nobody: What is the code word?"
same "part 2: the run never waited" "$(statuses)" "done "
same "part 2: decide took one turn" "$(entry_field decide/1 .turns)" 1

echo
echo "== part 3: an overseer"
start_run asking --overseer oracle || finish
same "part 3: run.json names the overseer" "$(jq -r .overseer.agent "$RUN_DIR/run.json")" oracle
same "part 3: run.json's overseer settings come from its file" "$(jq -r '.overseer | .harness + " " + .model + " " + .effort' "$RUN_DIR/run.json")" "$HO $(model_of "$HO") $EFFORT"
wait_run "$RUN"
keep_run part-3
same "part 3: the run ended" "$(jq -r .status <<<"$WAITED")" done
same "part 3: wait exit code" "$WAIT_CODE" 0
same "part 3: the result" "$(jq -r .result <<<"$WAITED")" "WORD: $OVERSEER_WORD"
same "part 3: the question went to the overseer" "$(questions)" "overseer: What is the code word?"
has "part 3: the overseer answered" <(answers) "overseer: "
same "part 3: the run never waited" "$(statuses)" "done "
has "part 3: the reply to ask" <(transcript decide/1 | jq -r 'select(.kind=="toolResult") | .text') "Asked the overseer, who answers in the person's place."
has "part 3: decide's next message is the overseer's answer" <(transcript decide/1 | jq -r 'select(.role=="user" and .turn==2) | .text') "The overseer answered:"
has "part 3: it holds the overseer's word" <(transcript decide/1 | jq -r 'select(.role=="user" and .turn==2) | .text') "$OVERSEER_WORD"
o=$(find "$RUN_DIR/helpers/overseer" -name transcript.jsonl 2>/dev/null | head -1)
note "the overseer's transcript: ${o#"$RUN_DIR"/}"
check "part 3: the overseer has a transcript in helpers/overseer" test -n "$o"
if [ -n "$o" ]; then
  jq -c '{turn, role, kind, toolName, text: (.text[0:160])}' "$o"
  has "part 3: the overseer got the question" "$o" "The step decide asks this question, in its entry decide.1:"
  # Decision 61: the overseer's input.md holds its note, then each question as sous sends it. Its
  # entry.json has endedAt once the run is done. The first pass had neither, so these checks are new.
  oin="$RUN_DIR/helpers/overseer/input.md"
  oentry="$RUN_DIR/helpers/overseer/entry.json"
  check "part 3: the overseer has an input.md" test -s "$oin"
  if [ -s "$oin" ]; then
    has "part 3: the overseer's input.md holds its note" "$oin" "You are the overseer of this run of the workflow asking. You answer the questions of its steps in the person's place."
    has "part 3: the overseer's input.md holds the question's heading" "$oin" "The step decide asks this question, in its entry decide.1:"
    has "part 3: the overseer's input.md holds the question" "$oin" "What is the code word?"
    nline=$(grep -n "You are the overseer of this run of the workflow" "$oin" | head -1 | cut -d: -f1)
    qline=$(grep -n "What is the code word?" "$oin" | head -1 | cut -d: -f1)
    check "part 3: in input.md the note comes before the question (lines ${nline:-none} and ${qline:-none})" test "${nline:-0}" -gt 0 -a "${qline:-0}" -gt "${nline:-0}"
  fi
  check "part 3: the overseer's entry.json has endedAt, since the run is done" jq -e '.endedAt != null and (.endedAt | type) == "string"' "$oentry"
  note "the overseer's entry: $(jq -c '{kind, startedAt, endedAt, turns}' "$oentry" 2>/dev/null)"
  # The note goes before the prompt in the same message (6.7), and the transcript keeps only the
  # prompt, so the harness's own record of the session shows the note reached the agent.
  osession=$(jq -r .session "$(dirname "$o")/entry.json")
  note "the overseer's session: $osession"
  if [ "$HO" = claude ]; then
    sfile=$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -name "$osession.jsonl" 2>/dev/null | head -1)
    note "Claude Code's file of the overseer's session: $sfile"
    check "part 3: Claude Code has the overseer's session" test -n "$sfile"
    if [ -n "$sfile" ]; then
      first=$(jq -c 'select(.type=="user")' "$sfile" | head -1)
      echo "$first" | jq -c '[.message.content[]? | .text? // empty | .[0:200]]'
      echo "$first" >"$EVIDENCE/overseer-first-message.json"
      has "part 3: the overseer was told its role, in its first message" <(echo "$first") "You are the overseer of this run of the workflow asking. You answer the questions of its steps in the person's place."
      has "part 3: the same message holds the question" <(echo "$first") "What is the code word?"
    fi
  else
    note "the overseer runs on $HO: its session's first message is not read here"
  fi
  same "part 3: the overseer handed off the word" "$(jq -r 'select(.kind=="toolCall" and (.toolName // "" | test("handoff"))) | .text | fromjson | .message' "$o")" "$OVERSEER_WORD"
  has "part 3: the overseer's handoff reply" <(jq -r 'select(.kind=="toolResult") | .text' "$o") "Handed off. Your answer goes to the step decide."
fi

finish
