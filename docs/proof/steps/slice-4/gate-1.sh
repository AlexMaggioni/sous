#!/usr/bin/env bash
# Gate 1: a workflow step runs a nested workflow of two steps and returns its last message and
# artifact to the step after it. A kill and a resume inside the nested workflow go on from the
# same step.
#
# The workflow `outer` has the workflow step `wrap`, which runs `inner`, then the agent step
# `after`. `inner` has two agent steps on real Claude Code (haiku, low effort): `first` hands off,
# and `second` runs `bash nap.sh`, a committed script that sleeps 40 seconds, then saves
# result.txt with a code that only its own prompt holds, and hands off. While second's shell call
# has no result yet, the script kills the worker with SIGKILL, by the pid in run.json, and checks
# that the run shows interrupted. `sous2 resume` must go on in the child frame wrap.1, at the
# entry wrap.1/second.1, in the same Claude Code session, to done.
#
# Then the step after the workflow step: its input.md must hold the nested workflow's last
# message, the whole of second's message.md, and name the artifact result.txt by a path whose file
# is second's file, byte for byte. after's own handoff must repeat the code, which only that file
# and second's prompt hold, so the step read it.
#
#   bash docs/proof/steps/slice-4/gate-1.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa4/packages/cli2/dist/cli.js"}
GATE=1
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

CODE=CODE-$RANDOM$RANDOM
printf 'sleep 40\necho SLEPT\n' >"$PROJECT/nap.sh"
cat >"$PROJECT/.sous/workflows/outer.yaml" <<'EOF'
name: outer
steps:
  - id: wrap
    workflow: inner
  - id: after
    prompt: |
      Read the file that your message names, with your file reading tool. Then call the tool handoff with the message "AFTER saw " followed by the exact content of that file on one line.
EOF
cat >"$PROJECT/.sous/workflows/inner.yaml" <<EOF
name: inner
steps:
  - id: first
    prompt: Call the tool handoff with the message "FIRST-DONE".
  - id: second
    prompt: |
      1. Run the shell command "bash nap.sh" with your shell tool, in the foreground, and wait until it ends. It takes about 40 seconds. If your shell call was cut off before it ended, do not run it again: go on with step 2.
      2. Save the file result.txt in the folder your message names for saving, with the one line $CODE and nothing else.
      3. Call the tool handoff with the message "SECOND-DONE: the code is saved in result.txt."
    outputs:
      result.txt: One line with a code.
EOF
commit_project gate-1
cp "$PROJECT/.sous/workflows/outer.yaml" "$PROJECT/.sous/workflows/inner.yaml" "$PROJECT/nap.sh" "$EVIDENCE/"
note "the code: $CODE"

sous check outer >"$WORLD/check.txt"
same "sous2 check outer exits 0" "$?" 0

echo
echo "== the run, and a kill inside the nested workflow"
start_run outer || finish

# Waits until second's shell call has started and has no result yet. Prints the call's line.
in_the_middle() {
  local t i
  t=$(entry_dir wrap.1/second.1)/transcript.jsonl
  for i in $(seq 1 400); do
    if [ -f "$t" ] && jq -s -e 'map(select(.kind=="toolCall" or .kind=="toolResult")) | length > 0 and (last | .kind=="toolCall" and (.text|test("nap\\.sh")))' "$t" >/dev/null 2>&1; then
      tail -1 "$t" | cut -c1-200
      return 0
    fi
    sleep 1
  done
  return 1
}
call=$(in_the_middle) || {
  bad "the nested step second reached its shell call"
  keep_run killed-never
  finish
}
ok "the nested step second is in the middle of its shell call: $call"
pid=$(jq -r .pid "$RUN_DIR/run.json")
session=$(jq -r '.frames["wrap.1"].sessions.second.id // empty' "$RUN_DIR/state.json")
first_session=$(jq -r '.frames["wrap.1"].sessions.first.id // empty' "$RUN_DIR/state.json")
children=$(tree_of "$pid" | tr '\n' ' ')
note "worker pid $pid, its processes: $children; session of second: $session"
if [ -n "$session" ]; then ok "second has a session before the kill: $session"; else bad "second has a session before the kill"; fi
same "before the kill, the entries entered" "$(entered)" "wrap.1 wrap.1/first.1 wrap.1/second.1 "
same "before the kill, the run is at wrap.1/second.1" "$(sous status "$RUN" --json | jq -r '.at | join(" ")')" "wrap.1/second.1"

kill -9 "$pid"
for _ in $(seq 1 20); do alive "$pid" || break; sleep 0.5; done
check "the worker $pid is dead after kill -9" sh -c "! kill -0 $pid 2>/dev/null"
mkdir -p "$EVIDENCE/killed"
cp "$RUN_DIR/run.json" "$RUN_DIR/state.json" "$RUN_DIR/events.jsonl" "$EVIDENCE/killed/"
same "after the kill, run.json still says running" "$(recorded "$RUN")" running
same "after the kill, the run shows interrupted" "$(shown "$RUN")" interrupted
sous status "$RUN" --tree | tee "$EVIDENCE/killed/status-tree.txt"
has "status --tree shows the nested entry wrap.1/second.1 stopped" "$EVIDENCE/killed/status-tree.txt" "wrap.1/second.1 stopped"
left=
for p in $children; do alive "$p" && left="$left $p"; done
note "processes of the killed worker still alive: ${left:-none}"
for p in $left; do kill "$p" 2>/dev/null; done

echo
echo "== resume"
sous resume "$RUN"
same "sous2 resume exits 0" "$?" 0
wait_run "$RUN"
keep_run run
sous status "$RUN" --tree | tee "$EVIDENCE/status-tree-done.txt"
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exits 0" "$WAIT_CODE" 0
same "the resume went on from the same step: each entry entered once" "$(entered)" "wrap.1 wrap.1/first.1 wrap.1/second.1 after.1 "
same "the run's frames are the root and the one child frame wrap.1" "$(jq -r '.frames | keys | join(" ")' "$RUN_DIR/state.json")" " wrap.1"
same "the child frame entered second once" "$(jq -r '.frames["wrap.1"].counts.second' "$RUN_DIR/state.json")" 1
same "the workflow step was entered once" "$(jq -r '.frames[""].counts.wrap' "$RUN_DIR/state.json")" 1
same "no second entry folder of wrap or second" "$(ls "$RUN_DIR/steps/wrap" | tr '\n' ' ')$(ls "$RUN_DIR/steps/wrap/1/steps/second" | tr '\n' ' ')" "1 1 "
same "second kept its session in the child frame's state" "$(jq -r '.frames["wrap.1"].sessions.second.id' "$RUN_DIR/state.json")" "$session"
same "second's entry.json names the same session" "$(entry_field wrap.1/second.1 .session)" "$session"
same "first kept its own session" "$(jq -r '.frames["wrap.1"].sessions.first.id' "$RUN_DIR/state.json")" "$first_session"
transcript wrap.1/second.1 | jq -c '{turn, role, kind, toolName, text: (.text[0:140])}' | tee "$EVIDENCE/second-transcript-short.txt"
has "the cut turn of second went on with \"Continue the task.\"" <(transcript wrap.1/second.1 | jq -r 'select(.role=="user") | .text') "Continue the task."
file=$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -name "$session.jsonl" 2>/dev/null | head -1)
if [ -n "$file" ]; then
  check "Claude Code's file of that session holds second's task and \"Continue the task.\"" sh -c "grep -q 'nap.sh' '$file' && grep -q 'Continue the task.' '$file'"
  grep -c '"type":"user"' "$file" | sed 's/^/--   user lines in the session file: /'
else
  bad "Claude Code's file of the session $session was found"
fi
grep -E '"kind":"(status|note)"' "$RUN_DIR/events.jsonl" | tee "$EVIDENCE/status-events.txt"

echo
echo "== what the step after the workflow step received"
SECOND=$(entry_dir wrap.1/second.1)
AFTER=$(entry_dir after.1)
same "second saved result.txt with the code" "$(cat "$SECOND/out/result.txt" | tr -d '\n')" "$CODE"
same "the nested workflow's last step was second" "$(jq -r '.frames["wrap.1"].ended.entry' "$RUN_DIR/state.json")" wrap.1/second.1
same "wrap.1's message.md is second's message.md, whole" "$(cmp -s "$SECOND/message.md" "$(entry_dir wrap.1)/message.md" && echo same || echo differs)" same
same "the handoff event of wrap.1 carries second's message and artifact" \
  "$(jq -r --rawfile m "$SECOND/message.md" 'select(.kind=="handoff" and .entry=="wrap.1") | [(.message == $m), (.artifacts|join(",")), .to] | join(" ")' "$RUN_DIR/events.jsonl")" "true result.txt after"
# The block after's note must hold: second's whole message, then the artifact with the path of second's file.
EXPECTED="$WORLD/expected.txt"
{
  printf 'The workflow step wrap ended. Its last step said:\n\n'
  cat "$SECOND/message.md"
  printf '\n\nFiles you can read:\n- wrap/result.txt: %s\n  One line with a code.\n' "$SECOND/out/result.txt"
} >"$EXPECTED"
cp "$EXPECTED" "$EVIDENCE/after-expected-block.txt"
cp "$AFTER/input.md" "$EVIDENCE/after-input.md"
cp "$SECOND/message.md" "$EVIDENCE/second-message.md"
cp "$SECOND/out/result.txt" "$EVIDENCE/second-result.txt"
check "after.1/input.md holds the whole message of second and its artifact's path, as expected" \
  node -e 'const fs=require("fs");process.exit(fs.readFileSync(process.argv[1],"utf8").includes(fs.readFileSync(process.argv[2],"utf8"))?0:1)' "$AFTER/input.md" "$EXPECTED"
path=$(sed -n 's/^- wrap\/result.txt: //p' "$AFTER/input.md")
same "the path after.1 read names a file identical to second's result.txt" "$(cmp -s "$path" "$SECOND/out/result.txt" && echo same || echo differs)" same
check "after.1's transcript has a Read call on that path" sh -c "jq -r 'select(.kind==\"toolCall\") | .text' '$AFTER/transcript.jsonl' | grep -qF '$path'"
has "after.1's handoff repeats the code, which only the artifact gave it" "$AFTER/message.md" "$CODE"
lacks "after.1's input.md does not hold the code itself" "$AFTER/input.md" "$CODE"
same "the run's result is after's message" "$(jq -r .result <<<"$WAITED")" "$(cat "$AFTER/message.md")"
same "the run's artifacts list second's result.txt" "$(jq -r '.artifacts | map(.entry + " " + .file) | join(",")' <<<"$WAITED")" "wrap.1/second.1 result.txt"

finish
