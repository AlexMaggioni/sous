#!/usr/bin/env bash
# Gate 2: the next step's message names the artifact with a path it can read, on Claude Code and on
# Codex, and that step uses the file's content.
#
# Four agent steps. save-1 saves code.md with a code word drawn when the script starts, CODE1, and
# hands off a message without it. use-1, the next step, must read code.md from the path its message
# names and hand off its line. save-2 does the same with CODE2. use-2, the next step, also declares
# the input save-1/code.md, so its message names two files: save-2's, which the sending step just
# saved, then save-1's, a declared input (decision 64). It must hand off the line of each.
#
# A code word is only in the prompt of the step that saves it and in the file. The proof: the
# reading step's input.md names the file with its absolute path in the run's folder and does not
# hold the word, its transcript has a tool call that reads that path, and its handoff message
# holds the word.
#
# H1 is the harness of save-1 and use-1, H2 of save-2 and use-2. The gate needs H1=claude and
# H2=codex, the defaults. While Codex is at its usage limit, H2=claude runs the rest of the gate
# and writes gate-2-on-claude.log, which is no proof of the Codex part.
#
#   bash docs/proof/steps/slice-2/gate-2.sh
#   H2=claude bash docs/proof/steps/slice-2/gate-2.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa2/packages/engine/dist/dev.js"}
H1=${H1:-claude}
H2=${H2:-codex}
GATE=2
NAME=gate-2
if [ "$H1" = claude ] && [ "$H2" = claude ]; then NAME=gate-2-on-claude; elif [ "$H1" != claude ] || [ "$H2" != codex ]; then NAME=gate-2-$H1-$H2; fi
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harnesses: save-1 and use-1 $H1, save-2 and use-2 $H2"

CODE1=CODE-$RANDOM$RANDOM
CODE2=CODE-$RANDOM$RANDOM
save_prompt() {
  echo "This is a test of how sous passes files. Save the file code.md in the folder this message names, with the one line $1. Then call the tool handoff with the message \"Saved code.md.\" exactly. Do not write the line of the file in the message. Do nothing else."
}
use_prompt="This is a test of how sous passes files. Read each file listed under \"Files you can read\" in this message, from the path the list gives. Then call the tool handoff with a message that holds the line of each file, one per line, in the order of the list. Do nothing else."
cat >"$PROJECT/.sous/workflows/pass.yaml" <<EOF
name: pass
steps:
  - id: save-1
    harness: $H1
    model: $(model_of "$H1")
    effort: $EFFORT
    outputs:
      code.md: The code word.
    prompt: |
      $(save_prompt "$CODE1")
  - id: use-1
    harness: $H1
    model: $(model_of "$H1")
    effort: $EFFORT
    prompt: |
      $use_prompt
  - id: save-2
    harness: $H2
    model: $(model_of "$H2")
    effort: $EFFORT
    outputs:
      code.md: The code word.
    prompt: |
      $(save_prompt "$CODE2")
  - id: use-2
    harness: $H2
    model: $(model_of "$H2")
    effort: $EFFORT
    inputs: [save-1/code.md]
    prompt: |
      $use_prompt
EOF
commit_project pass
cp "$PROJECT/.sous/workflows/pass.yaml" "$EVIDENCE/"
note "code words: CODE1 $CODE1, CODE2 $CODE2"

start_run pass || finish
wait_run "$RUN"
keep_run run
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exit code" "$WAIT_CODE" 0
for step in save-1 use-1 save-2 use-2; do
  note "$step runs on $(jq -r --arg s "$step" '.plan.steps[] | select(.id==$s) | .settings.harness' "$RUN_DIR/run.json"), model $(entry_field "$step/1" .model)"
done
same "use-1 runs on" "$(jq -r '.plan.steps[] | select(.id=="use-1") | .settings.harness' "$RUN_DIR/run.json")" "$H1"
same "use-2 runs on" "$(jq -r '.plan.steps[] | select(.id=="use-2") | .settings.harness' "$RUN_DIR/run.json")" "$H2"

# The artifacts are in the run's folder with the words.
P1=$RUN_DIR/steps/save-1/1/out/code.md
P2=$RUN_DIR/steps/save-2/1/out/code.md
same "save-1's code.md" "$(tr -d '\r' <"$P1" 2>/dev/null | sed '/^$/d')" "$CODE1"
same "save-2's code.md" "$(tr -d '\r' <"$P2" 2>/dev/null | sed '/^$/d')" "$CODE2"
lacks "save-1's message does not hold its word" "$RUN_DIR/steps/save-1/1/message.md" "$CODE1"
lacks "save-2's message does not hold its word" "$RUN_DIR/steps/save-2/1/message.md" "$CODE2"

# uses <step> <list of the files to read, as the message must give them> <words, in order>
uses() {
  local step=$1 list=$2 words=$3 input=$RUN_DIR/steps/$1/1/input.md
  local t=$RUN_DIR/steps/$1/1/transcript.jsonl
  echo "--   $step's files to read:"
  sed -n '/^Files you can read:/,/^$/p' "$input"
  same "$step's message names the files with their paths in the run's folder" "$(sed -n '/^Files you can read:/,/^$/p' "$input")" "$list"
  local word path
  for word in $words; do lacks "$step's message does not hold $word" "$input" "$word"; done
  for path in $(sed -n '/^Files you can read:/,/^$/p' "$input" | sed -n 's/^- [^:]*: //p'); do
    local reads
    reads=$(jq -c --arg p "$path" 'select(.kind=="toolCall" and (.text // "" | contains($p))) | {toolName, text: (.text[0:300])}' "$t")
    echo "--   $step's tool calls on $path: $reads"
    check "$step's transcript reads $path" test -n "$reads"
  done
  local message
  message=$(tr -d '\r' <"$RUN_DIR/steps/$step/1/message.md" 2>/dev/null)
  echo "--   $step handed off: $(tr '\n' '|' <<<"$message")"
  same "$step handed off the files' lines, in order" "$(grep -oE 'CODE-[0-9]+' <<<"$message" | tr '\n' ' ')" "$words "
}
uses use-1 "Files you can read:
- save-1/code.md: $P1
  The code word." "$CODE1"
uses use-2 "Files you can read:
- save-2/code.md: $P2
  The code word.
- save-1/code.md: $P1
  The code word." "$CODE2 $CODE1"

has "the run's result holds CODE2" <(jq -r .result <<<"$WAITED") "$CODE2"
has "the run's result holds CODE1" <(jq -r .result <<<"$WAITED") "$CODE1"

finish
