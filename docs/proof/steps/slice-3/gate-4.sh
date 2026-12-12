#!/usr/bin/env bash
# Gate 4: a real Claude Code session with `sous mcp` added starts a run, waits for it, approves its
# approval step and reads an artifact, with tool calls alone.
#
# The session is `claude -p` on haiku at low effort, in the project folder, with an MCP config that
# adds `sous2 mcp` (the same command as SOUS, with the world's SOUS_HOME) as the server `sous2`.
# `--tools ""` takes away every built-in tool and `--strict-mcp-config` every other MCP server, so
# the session can act only through sous's tools; `--allowedTools mcp__sous2` lets it call them
# without asking. The prompt tells it what to do. The workflow `note` has a step of real Claude Code
# that saves note.md with a word the session cannot know, then an approval with the exits ship and
# redo, then a step that ends the run. The script checks the session's stream-json transcript for
# the calls start_run, wait_run, approve_run and read_artifact and no tool outside sous, then the
# run's own files: started from this project, approved with the session's exit and note, done, and
# note.md holding the word the session's read_artifact gave back.
#
#   bash docs/proof/steps/slice-3/gate-4.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa3/packages/cli2/dist/cli.js"}
GATE=4
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

WORD=quince-$RANDOM-$RANDOM
cat >"$PROJECT/.sous/workflows/note.yaml" <<'EOF'
name: note
description: Saves a note with a word, waits for an approval, then ends.
inputs:
  word: { required: true, description: The word the note holds. }
steps:
  - id: write
    prompt: |
      Save the artifact note.md whose whole text is the line: The word is {{word}}.
      Then call the tool handoff with the message: Saved.
    outputs:
      note.md: The note.
  - id: gate
    approval: Ship the note?
    to:
      - { step: finish, name: ship }
      - { step: write, name: redo }
  - id: finish
    prompt: Call the tool handoff now with the message Shipped, and nothing else.
EOF
commit_project note

read -r -a CMD <<<"$SOUS"
jq -n --arg cmd "${CMD[0]}" --arg home "$SOUS_HOME" '{mcpServers: {sous2: {command: $cmd, args: $ARGS.positional, env: {SOUS_HOME: $home}}}}' \
  --args "${CMD[@]:1}" mcp >"$WORLD/mcp.json"
cp "$WORLD/mcp.json" "$EVIDENCE/mcp.json"
echo "--   the MCP config:"
sed 's/^/       /' "$WORLD/mcp.json"

PROMPT="You have the sous2 tools. Do these four things with them, in order, in the project folder $PROJECT:
1. Start a run of the workflow note with the input word set to $WORD.
2. Wait for the run with wait_run, calling it again while the status is running, until it waits for an approval.
3. Approve that approval with the exit ship and the note: Approved from the MCP session.
4. Read the artifact note.md of the entry write.1 with read_artifact.
Then reply with the run's id and the text of note.md."
echo "$PROMPT" >"$EVIDENCE/prompt.txt"

TRANSCRIPT=$EVIDENCE/session.jsonl
echo "--   claude -p on haiku at low effort, in $PROJECT"
(cd "$PROJECT" && "$CLAUDE_PATH" -p "$PROMPT" --model haiku --effort low \
  --mcp-config "$WORLD/mcp.json" --strict-mcp-config --tools "" --allowedTools mcp__sous2 \
  --output-format stream-json --verbose --no-session-persistence </dev/null >"$TRANSCRIPT" 2>"$WORLD/claude.err")
code=$?
same "claude exits 0" "$code" 0
[ -s "$WORLD/claude.err" ] && { echo "--   claude's stderr:"; sed 's/^/       /' "$WORLD/claude.err"; }

echo
echo "The session's transcript:"
same "the session's model is haiku" "$(jq -r 'select(.type=="system" and .subtype=="init") | .model' "$TRANSCRIPT" | grep -c haiku)" 1
same "the session has no tool outside sous" "$(jq -r 'select(.type=="system" and .subtype=="init") | .tools[]' "$TRANSCRIPT" | grep -vc '^mcp__sous2__')" 0
same "the sous2 server is connected" "$(jq -r 'select(.type=="system" and .subtype=="init") | .mcp_servers[] | "\(.name) \(.status)"' "$TRANSCRIPT")" "sous2 connected"
jq -c 'select(.type=="assistant") | .message.content[] | select(.type=="tool_use") | {name, input}' "$TRANSCRIPT" >"$EVIDENCE/tool-calls.jsonl"
echo "--   the session's tool calls:"
sed 's/^/       /' "$EVIDENCE/tool-calls.jsonl"
names=$(jq -r .name "$EVIDENCE/tool-calls.jsonl")
same "every tool call is a sous2 tool" "$(grep -vc '^mcp__sous2__' <<<"$names")" 0
for tool in start_run wait_run approve_run read_artifact; do
  if grep -qx "mcp__sous2__$tool" <<<"$names"; then ok "the session called $tool"; else bad "the session never called $tool"; fi
done
same "the four calls come in order" "$(grep -E 'start_run|wait_run|approve_run|read_artifact' <<<"$names" | uniq | sed 's/mcp__sous2__//' | tr '\n' ' ')" "start_run wait_run approve_run read_artifact "
same "no tool call was refused or failed" "$(jq -c 'select(.type=="user") | .message.content[]? | select(.type=="tool_result" and .is_error==true)' "$TRANSCRIPT" | grep -c .)" 0

# result_of <tool>: the text of the last result of that tool's calls.
result_of() {
  jq -r --arg id "$(jq -r --arg name "mcp__sous2__$1" 'select(.type=="assistant") | .message.content[] | select(.type=="tool_use" and .name==$name) | .id' "$TRANSCRIPT" | tail -1)" \
    'select(.type=="user") | .message.content[]? | select(.type=="tool_result" and .tool_use_id==$id) | (.content | if type=="array" then map(.text // "") | join("") else . end)' "$TRANSCRIPT"
}
RUN=$(result_of start_run | jq -r .id)
RUNS+=("$RUN")
RUN_DIR=$SOUS_HOME/runs/$RUN
note "the run start_run gave: $RUN"
same "start_run named the workflow note and the word" "$(jq -r 'select(.name=="mcp__sous2__start_run") | "\(.input.workflow) \(.input.inputs.word)"' "$EVIDENCE/tool-calls.jsonl" | head -1)" "note $WORD"
same "approve_run named ship and the note" "$(jq -r 'select(.name=="mcp__sous2__approve_run") | "\(.input.exit) | \(.input.note)"' "$EVIDENCE/tool-calls.jsonl" | head -1)" "ship | Approved from the MCP session."
read_result=$(result_of read_artifact)
note "read_artifact gave: $read_result"
if grep -qF "The word is $WORD" <<<"$read_result"; then ok "read_artifact gave note.md with the word"; else bad "read_artifact gave '$read_result'"; fi
note "the session's reply: $(jq -r 'select(.type=="result") | .result' "$TRANSCRIPT")"

echo
echo "The run's own files:"
wait_run "$RUN" 300
same "the run is done" "$WAIT_CODE" 0
same "run.json names the project" "$(jq -r .projectDir "$RUN_DIR/run.json")" "$PROJECT"
same "run.json names the workflow and the word" "$(jq -r '"\(.workflow.name) \(.inputs.word)"' "$RUN_DIR/run.json")" "note $WORD"
same "run.json's status" "$(recorded "$RUN")" done
same "events.jsonl: the approval of gate.1, from the session" "$(jq -r 'select(.kind=="approved") | "\(.entry) \(.exit) \(.note)"' "$RUN_DIR/events.jsonl")" "gate.1 ship Approved from the MCP session."
same "events.jsonl: the entries" "$(jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "write.1 gate.1 finish.1 "
note_file=$(find "$RUN_DIR/steps/write" -path '*/out/note.md' | head -1)
has "the run's note.md holds the word" "$note_file" "The word is $WORD"
same "the text read_artifact gave is the file's text" "$(printf '%s' "$read_result")" "$(cat "$note_file")"
keep_run run

finish
