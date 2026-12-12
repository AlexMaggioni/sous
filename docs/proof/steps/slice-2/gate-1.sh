#!/usr/bin/env bash
# Gate 1: a handoff with a declared output missing is refused in the same turn, and goes through
# once the file is saved.
#
# The step build declares two outputs, report.md and words.txt. Its prompt tells the agent to call
# handoff before it saves anything, read the reply, save each file the reply names in the folder
# the reply names, and call handoff again, all in one turn. The proof is in the run's files: the
# refusal in the transcript, with both files and the entry's output folder, both calls and their
# replies in turn 1, entry.json with one turn, the events refused (why outputs) then handoff, and
# both files in the entry's out/ in the run's folder with the lines the prompt gave.
#
# H is the step's harness, Claude Code by default.
#
#   bash docs/proof/steps/slice-2/gate-1.sh
#   H=codex bash docs/proof/steps/slice-2/gate-1.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa2/packages/engine/dist/dev.js"}
H=${H:-claude}
GATE=1
if [ "$H" != claude ]; then NAME=gate-1-$H; fi
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harness: $H"

LINE_R=REPORT-$RANDOM$RANDOM
LINE_W=WORDS-$RANDOM$RANDOM
cat >"$PROJECT/.sous/workflows/save.yaml" <<EOF
name: save
steps:
  - id: build
    harness: $H
    model: $(model_of "$H")
    effort: $EFFORT
    outputs:
      report.md: The one line $LINE_R.
      words.txt: The one line $LINE_W.
    prompt: |
      This is a test of sous's handoff check. Do these in order, all in this one turn, without ending your turn in between:
      1. Before you save any file, call the tool handoff with the message "first try". It is refused.
      2. Read the reply. It names the files this step must save and the folder to save them in.
      3. Save each file it names in that folder. Each file holds the one line its description in this message gives.
      4. Call the tool handoff again with the message "second try".
EOF
commit_project save
cp "$PROJECT/.sous/workflows/save.yaml" "$EVIDENCE/"

start_run save || finish
wait_run "$RUN"
keep_run run
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exit code" "$WAIT_CODE" 0

folder=$(jq -r .folder "$RUN_DIR/run.json")
out=$folder/.sous/out/$RUN/build.1
note "the entry's output folder: $out"
has "the message names the output folder" "$RUN_DIR/steps/build/1/input.md" "Before you hand off, save these files in $out"

t=$RUN_DIR/steps/build/1/transcript.jsonl
jq -c 'select(.role!="user") | {turn, kind, toolName, text: (.text[0:220])}' "$t"
refusal=$(jq -r 'select(.kind=="toolResult" and (.text|test("did not go through"))) | .text' "$t" | head -1)
echo "--   the refusal: $refusal"
same "the refusal" "$refusal" "The handoff did not go through. This step must save report.md and words.txt in $out first. Save them and call handoff again."
has "a later reply accepts the handoff" <(jq -r 'select(.kind=="toolResult") | .text' "$t") "Handed off. This was the last step, so the run ends with your message as its result."
same "handoff calls" "$(jq -r 'select(.kind=="toolCall" and (.toolName // "" | test("handoff"))) | .text | fromjson | .message' "$t" | tr '\n' '|')" "first try|second try|"
same "the turns of the handoff calls and their replies" "$(jq -r 'select((.kind=="toolCall" and (.toolName // "" | test("handoff"))) or (.kind=="toolResult" and (.text|test("did not go through|Handed off")))) | .turn' "$t" | sort -u | tr '\n' ' ')" "1 "
same "entry.json counts one turn" "$(entry_field build/1 .turns)" 1

# The order of the calls: the refused handoff, then the saves, then the accepted handoff.
order=$(jq -r 'select(.kind=="toolCall") | if (.toolName // "" | test("handoff")) then "handoff" else "other" end' "$t" | uniq | tr '\n' ' ')
same "the calls in order: handoff, the saves, handoff" "$order" "handoff other handoff "

same "the events of build.1" "$(jq -r 'select(.entry=="build.1") | .kind + (if .why then ":" + .why else "" end)' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "entered refused:outputs handoff "
has "the run's result is the second message" <(jq -r .result <<<"$WAITED") "second try"

# The saved files went into the entry's out/ in the run's folder.
same "report.md in the run's folder" "$(tr -d '\r' <"$RUN_DIR/steps/build/1/out/report.md" 2>/dev/null | sed '/^$/d')" "$LINE_R"
same "words.txt in the run's folder" "$(tr -d '\r' <"$RUN_DIR/steps/build/1/out/words.txt" 2>/dev/null | sed '/^$/d')" "$LINE_W"
same "the run's artifacts" "$(jq -r '.artifacts[] | .entry + " " + .file' <<<"$WAITED" | sort | tr '\n' '|')" "build.1 report.md|build.1 words.txt|"

finish
