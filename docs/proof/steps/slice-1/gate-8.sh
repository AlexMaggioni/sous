#!/usr/bin/env bash
# Gate 8: a worker killed in the middle of a turn leaves the run interrupted. A resume goes on in
# the same session to done. A stop and a resume do the same.
#
# The step nap runs `bash nap.sh` with its shell tool, a committed script that sleeps 40 seconds,
# then hands off. Once the transcript shows that tool call with no result yet, the turn is in the
# middle. Try 1 ran "sleep 40" itself, and Claude Code's own rule refused a foreground sleep.
# Part 1 kills the worker alone, by the pid in run.json, with SIGKILL. The run must show
# interrupted, and `resume` must take it to done in the same session, with "Continue the task."
# Part 2 does the same with `sous stop`, and the run must show stopped first.
#
# H is the step's harness, Claude Code by default.
#
#   bash docs/proof/steps/slice-1/gate-8.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa1/packages/engine/dist/dev.js"}
H=${H:-claude}
GATE=8
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harness: $H"

printf 'sleep 40\necho SLEPT\n' >"$PROJECT/nap.sh"
cat >"$PROJECT/.sous/workflows/nap.yaml" <<EOF
name: nap
steps:
  - id: nap
    harness: $H
    model: $(model_of "$H")
    effort: $EFFORT
    prompt: |
      Run the shell command "bash nap.sh" with your shell tool, in the foreground, and wait until it ends. It takes about 40 seconds. Then call the tool handoff with the message "AWAKE". If your shell call was cut off before it ended, do not run it again: call the tool handoff with the message "AWAKE" at once.
EOF
commit_project nap
cp "$PROJECT/.sous/workflows/nap.yaml" "$PROJECT/nap.sh" "$EVIDENCE/"

# Waits until the step's shell call has started and has no result yet. Prints the call's line.
in_the_middle() {
  local t=$RUN_DIR/steps/nap/1/transcript.jsonl i
  for i in $(seq 1 300); do
    if [ -f "$t" ] && jq -s -e 'map(select(.kind=="toolCall" or .kind=="toolResult")) | length > 0 and (last | .kind=="toolCall" and (.text|test("nap\\.sh")))' "$t" >/dev/null 2>&1; then
      tail -1 "$t" | cut -c1-200
      return 0
    fi
    sleep 1
  done
  return 1
}

# The pids of a process's children, and theirs.
tree_of() {
  local p
  for p in $(pgrep -P "$1"); do
    echo "$p"
    tree_of "$p"
  done
}

after_resume() {
  local part=$1 session=$2
  wait_run "$RUN"
  keep_run "$part"
  same "$part: the run ended" "$(jq -r .status <<<"$WAITED")" done
  same "$part: wait exit code" "$WAIT_CODE" 0
  has "$part: the result" <(jq -r .result <<<"$WAITED") AWAKE
  same "$part: the entry kept its session" "$(entry_field nap/1 .session)" "$session"
  same "$part: one entry only" "$(jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "nap.1 "
  has "$part: the cut turn went on with \"Continue the task.\"" <(transcript nap/1 | jq -r 'select(.role=="user") | .text') "Continue the task."
  transcript nap/1 | jq -c '{turn, role, kind, toolName, text: (.text[0:120])}'
  if [ "$H" = claude ]; then
    local file
    file=$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -name "$session.jsonl" 2>/dev/null | head -1)
    if [ -n "$file" ]; then
      check "$part: Claude Code's session file holds the task and \"Continue the task.\"" sh -c "grep -q 'nap.sh' '$file' && grep -q 'Continue the task.' '$file'"
    else
      bad "$part: Claude Code's file of the session was found"
    fi
  fi
}

echo
echo "== part 1: kill the worker"
start_run nap || finish
call=$(in_the_middle) || {
  bad "part 1: the turn reached the shell call"
  finish
}
ok "part 1: the turn is in the middle of its shell call: $call"
pid=$(jq -r .pid "$RUN_DIR/run.json")
session=$(jq -r '.frames[""].sessions.nap.id // empty' "$RUN_DIR/state.json")
children=$(tree_of "$pid" | tr '\n' ' ')
note "worker pid $pid, its processes: $children, session $session"
same "part 1: the record says running" "$(jq -r .status "$RUN_DIR/run.json")" running
kill -9 "$pid"
for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
check "part 1: the worker is dead" sh -c "! kill -0 $pid 2>/dev/null"
mkdir -p "$EVIDENCE/part-1-killed"
cp "$RUN_DIR/run.json" "$RUN_DIR/state.json" "$EVIDENCE/part-1-killed/"
same "part 1: the record still says running" "$(jq -r .status "$RUN_DIR/run.json")" running
same "part 1: status shows interrupted" "$(shown "$RUN")" interrupted
sous status "$RUN" | tee "$EVIDENCE/part-1-killed/status.txt"
has "part 1: the entry at work shows stopped" "$EVIDENCE/part-1-killed/status.txt" "nap.1 stopped"
sous wait "$RUN" --timeout 30 --json >"$EVIDENCE/part-1-killed/wait.json"
same "part 1: wait exits 1 for an interrupted run" "$?" 1
echo "== resume"
sous resume "$RUN"
same "part 1: resume exit code" "$?" 0
after_resume part-1 "$session"
left=
for p in $children; do kill -0 "$p" 2>/dev/null && left="$left $p"; done
same "part 1: no process of the killed worker is left" "$left" ""
for p in $left; do kill "$p" 2>/dev/null; done

echo
echo "== part 2: stop"
start_run nap || finish
call=$(in_the_middle) || {
  bad "part 2: the turn reached the shell call"
  finish
}
ok "part 2: the turn is in the middle of its shell call: $call"
session=$(jq -r '.frames[""].sessions.nap.id // empty' "$RUN_DIR/state.json")
pid=$(jq -r .pid "$RUN_DIR/run.json")
children=$(tree_of "$pid" | tr '\n' ' ')
note "worker pid $pid, its processes: $children, session $session"
sous stop "$RUN"
same "part 2: stop exit code" "$?" 0
mkdir -p "$EVIDENCE/part-2-stopped"
cp "$RUN_DIR/run.json" "$RUN_DIR/state.json" "$EVIDENCE/part-2-stopped/"
same "part 2: status shows stopped" "$(shown "$RUN")" stopped
sous wait "$RUN" --timeout 30 --json >"$EVIDENCE/part-2-stopped/wait.json"
same "part 2: wait exits 4 for a stopped run" "$?" 4
for _ in $(seq 1 20); do
  left=
  for p in $pid $children; do kill -0 "$p" 2>/dev/null && left="$left $p"; done
  [ -z "$left" ] && break
  sleep 0.5
done
same "part 2: the stop ended the worker and its processes" "$left" ""
for p in $left; do kill "$p" 2>/dev/null; done
echo "== resume"
sous resume "$RUN"
same "part 2: resume exit code" "$?" 0
after_resume part-2 "$session"

finish
