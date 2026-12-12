#!/usr/bin/env bash
# Gate 3: every command of 10.1 does its job against a real run, and `wait` exits with each of its
# codes.
#
# Each command of the table in 10.1, and each flag the text under it names, runs here against real
# runs of real Claude Code sessions on haiku at low effort, or of script steps where the command
# needs no agent: run (a workflow with an input, a prompt with --agent, --wait, --json, --set,
# --place, --env-file, --hands-off, --overseer), status (the list, one run, --tree, --json), log (the
# events, -f, --entry), wait (each code from 0 to 6), tell (an answer, and a steer of a turn at
# work), approve (--exit with --note, then the first exit), artifacts (the list, one file, --json),
# join (through expect, in a terminal of its own), stop, resume, discard, check (a good workflow, an
# agent, a broken file, --json), catalog (and --json), init (twice), doctor (and --json), serve
# (--port with --no-open, then --stop), mcp (initialize, tools/list and tools/call over stdio) and
# skill (status, install, uninstall, --json).
#
# Each check reads what the command printed, its exit code, and the run's own files.
#
# The skill commands run with HOME and CLAUDE_CONFIG_DIR on a folder of the world, so they touch no
# real skills folder. doctor runs on this machine as it is. When no sous2 skill is installed here,
# doctor must fail on the skill alone; the script then installs it for real, sees doctor pass, and
# removes it again. join answers Claude Code's question whether to trust the world's project, which
# Claude Code then keeps in its own config, as it does for any folder a person opens.
#
#   bash docs/proof/steps/slice-3/gate-3.sh
SOUS=${SOUS:-node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa3/packages/cli2/dist/cli.js}
GATE=3
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

# out <name> <command...>: runs a sous2 command in the project, keeps its output in OUT and in the
# evidence folder as <name>.txt, and its exit code in CODE.
out() {
  local name=$1
  shift
  OUT=$(cd "$PROJECT" && "$@" 2>&1)
  CODE=$?
  printf '$ %s\n%s\n(exit %s)\n' "$*" "$OUT" "$CODE" >"$EVIDENCE/$name.txt"
  echo "--   \$ ${*#"$SOUS "}  (exit $CODE)"
  sed 's/^/       /' <<<"$OUT" | head -${LINES_SHOWN:-12}
}
# out_json <name> <command...>: as out, with stdout alone in OUT, since --json prints JSON on stdout
# and the run's id on stderr.
out_json() {
  local name=$1
  shift
  OUT=$(cd "$PROJECT" && "$@" 2>"$WORLD/stderr")
  CODE=$?
  printf '$ %s\nstdout:\n%s\nstderr:\n%s\n(exit %s)\n' "$*" "$OUT" "$(cat "$WORLD/stderr")" "$CODE" >"$EVIDENCE/$name.txt"
  echo "--   \$ ${*#"$SOUS "}  (exit $CODE)"
  sed 's/^/       stdout: /' <<<"$OUT" | head -12
  sed 's/^/       stderr: /' "$WORLD/stderr" | head -4
}
contains() {
  if grep -qF -- "$2" <<<"$OUT"; then ok "$1"; else bad "$1: the output lacks '$2'"; fi
}
json_ok() { if jq -e . >/dev/null 2>&1 <<<"$OUT"; then ok "$1 prints JSON"; else bad "$1 prints JSON: $(head -c 200 <<<"$OUT")"; fi; }
transcript() { cat "$RUN_DIR/steps/$1/transcript.jsonl" 2>/dev/null; }
events_of() { cat "$SOUS_HOME/runs/$1/events.jsonl"; }
# poll <seconds> <command...>: until the command succeeds.
poll() {
  local n=$(($1 * 2))
  shift
  for _ in $(seq 1 "$n"); do "$@" >/dev/null 2>&1 && return 0; sleep 0.5; done
  return 1
}

WORD=PLUM-$RANDOM
PERSON_WORD=PAPAYA-$RANDOM
OVERSEER_WORD=MANGO-$RANDOM
STEER_WORD=KIWI-$RANDOM
cat >"$PROJECT/.sous/workflows/note.yaml" <<'EOF'
name: note
inputs:
  word: { required: true }
steps:
  - id: write
    prompt: |
      Write the file note.md in your out folder with one line: The word is {{word}}.
      If the message you got names a different word to write, write that word instead.
      Then call the tool handoff with the message: Saved.
    outputs:
      note.md: The note.
    to:
      - { step: gate, name: gate }
  - id: gate
    approval: Read the note. Ship it, or send it back with a note.
    inputs: [write/note.md]
    to:
      - { step: finish, name: ship }
      - { step: write, name: redo }
  - id: finish
    run: echo "Shipped the note."
EOF
cat >"$PROJECT/.sous/workflows/asking.yaml" <<'EOF'
name: asking
steps:
  - id: decide
    prompt: |
      You need a code word that only the person who started this run knows. You cannot find it anywhere else, so do not look for it. Call the tool ask with the question "What is the code word?", then end your turn. When the answer comes, call the tool handoff with the message "WORD: " followed by the answer. If the reply to ask says that nobody is available, call the tool handoff with the message "WORD: NONE" at once.
EOF
cat >"$PROJECT/.sous/agents/oracle.md" <<EOF
---
description: Answers the questions of a test run in the person's place.
model: haiku
effort: low
---
You are the overseer of a test run. The code word is $OVERSEER_WORD. When a step asks for the code word, call the tool handoff with the message $OVERSEER_WORD and nothing else.
EOF
cat >"$PROJECT/.sous/agents/echoer.md" <<'EOF'
---
description: Does one small thing and hands off.
model: sonnet
effort: low
---
You do exactly what the task says, and nothing more.
EOF
cat >"$PROJECT/.sous/workflows/steer.yaml" <<'EOF'
name: steer
steps:
  - id: work
    prompt: |
      Run the shell command `perl -e "sleep 20"; echo slept` with your Bash tool, in the foreground, and wait for it to end. Then call the tool handoff with the message first-word. If the person sends you a message with another word before you hand off, hand off with that word instead.
EOF
cat >"$PROJECT/.sous/workflows/joinme.yaml" <<'EOF'
name: joinme
steps:
  - id: work
    prompt: |
      Run the shell command `perl -e "sleep 25"; echo slept` with your Bash tool, in the foreground, and wait for it to end. Then call the tool handoff with the message joined-ok.
EOF
cat >"$PROJECT/.sous/workflows/sleepy.yaml" <<'EOF'
name: sleepy
steps:
  - id: rest
    run: sleep 8 && echo rested
EOF
cat >"$PROJECT/.sous/workflows/broken.yaml" <<EOF
name: broken
steps:
  - id: tests
    run: test -f "$WORLD/flag" && echo fixed || { echo the flag is missing; exit 1; }
EOF
cat >"$PROJECT/.sous/workflows/envy.yaml" <<'EOF'
name: envy
steps:
  - id: show
    run: echo "color=$QA_COLOR in $(pwd -P)"
EOF
cat >"$PROJECT/.sous/workflows/bad.yaml" <<'EOF'
name: bad
steps:
  - id: one
    prompt: Say hi.
    colour: blue
EOF
printf 'QA_COLOR=teal\n' >"$WORLD/qa.env"
commit_project workflows
cp -R "$PROJECT/.sous" "$EVIDENCE/project-sous"

# A second project whose setup script fails, for a run that fails.
FAILING=$WORLD/failing
mkdir -p "$FAILING/.sous/workflows" "$FAILING/.sous/scripts"
git -C "$FAILING" init -q -b main
cp "$PROJECT/.sous/workflows/sleepy.yaml" "$FAILING/.sous/workflows/"
printf '{ "setup": ".sous/scripts/setup.sh" }\n' >"$FAILING/.sous/config.json"
printf '#!/bin/sh\necho the setup cannot find its database\nexit 1\n' >"$FAILING/.sous/scripts/setup.sh"
chmod +x "$FAILING/.sous/scripts/setup.sh"
git -C "$FAILING" add -A
git -C "$FAILING" -c user.email=qa@example.com -c user.name=qa commit -q --no-gpg-sign -m setup

echo
echo "== run: a workflow with an input, and the runs that wait, ask, and steer"
out run-note $SOUS run note --word "$WORD"
same "run note exits 0" "$CODE" 0
NOTE=$OUT
RUNS+=("$NOTE")
server_pid >/dev/null
same "it prints the run's id alone" "$(wc -l <<<"$OUT" | tr -d ' ')" 1
same "run.json has the workflow and the input" "$(jq -r '.workflow.name + " " + .inputs.word' "$SOUS_HOME/runs/$NOTE/run.json")" "note $WORD"
same "the default place is a worktree of the run" "$(jq -r .place "$SOUS_HOME/runs/$NOTE/run.json")" worktree
same "its folder is the run's worktree" "$(jq -r .folder "$SOUS_HOME/runs/$NOTE/run.json")" "$SOUS_HOME/worktrees/$NOTE"
start_run asking && ASK=$RUN
start_run asking --hands-off && HANDS=$RUN
start_run asking --overseer oracle && OVER=$RUN
same "run.json says hands-off" "$(jq -r .handsOff "$SOUS_HOME/runs/$HANDS/run.json")" true
same "run.json names the overseer" "$(jq -r .overseer.agent "$SOUS_HOME/runs/$OVER/run.json")" oracle

echo
echo "== run --place folder --env-file"
out run-envy $SOUS run envy --place folder --env-file "$WORLD/qa.env"
same "run envy exits 0" "$CODE" 0
ENVY=$OUT
RUNS+=("$ENVY")
same "--place folder: run.json's place" "$(jq -r .place "$SOUS_HOME/runs/$ENVY/run.json")" folder
same "--place folder: the run's folder is the project" "$(jq -r .folder "$SOUS_HOME/runs/$ENVY/run.json")" "$PROJECT"

echo
echo "== wait: each code"
out wait-0 $SOUS wait "$ENVY" --timeout 120
same "wait on a done run exits 0" "$CODE" 0
contains "wait prints the run's result" "color=teal"
same "--env-file and --place: the script saw the variable, in the project folder" "$(jq -r .result "$SOUS_HOME/runs/$ENVY/run.json")" "color=teal in $PROJECT"

out run-failing bash -c "cd '$FAILING' && $SOUS run sleepy"
FAILED=$OUT
RUNS+=("$FAILED")
out wait-1 bash -c "cd '$FAILING' && $SOUS wait '$FAILED' --timeout 120"
same "wait on a failed run exits 1" "$CODE" 1
contains "wait says it failed, with the setup's output" "the setup cannot find its database"
same "run.json says failed" "$(recorded "$FAILED")" failed

out wait-2-no-run $SOUS wait
same "wait with no run is a wrong call: exits 2" "$CODE" 2
out wait-2-unknown $SOUS wait 20990101-000000-none
same "wait on a run that does not exist is a wrong call: exits 2" "$CODE" 2
out wait-2-bad-timeout $SOUS wait "$ENVY" --timeout soon
same "wait with a timeout that is no number is a wrong call: exits 2" "$CODE" 2

out wait-3 $SOUS wait "$NOTE" --timeout 600
same "wait on the note run, at its approval, exits 3" "$CODE" 3
contains "wait prints the approval that waits" "Read the note. Ship it, or send it back with a note."

start_run sleepy && SLEEPY=$RUN
out wait-5 $SOUS wait "$SLEEPY" --timeout 1
same "wait with --timeout 1 on a running run exits 5" "$CODE" 5
same "the run still runs after the timeout" "$(recorded "$SLEEPY")" running

echo
echo "== stop, then wait 4, resume, discard"
out stop $SOUS stop "$SLEEPY"
same "stop exits 0" "$CODE" 0
out wait-4 $SOUS wait "$SLEEPY" --timeout 60
same "wait on a stopped run exits 4" "$CODE" 4
same "run.json says stopped" "$(recorded "$SLEEPY")" stopped
check "the stop ended the script: no 'sleep 8 && echo rested' is left" bash -c "! pgrep -f 'sleep 8 && echo rested'"
out resume $SOUS resume "$SLEEPY"
same "resume exits 0" "$CODE" 0
out wait-0-resumed $SOUS wait "$SLEEPY" --timeout 60
same "the resumed run ends: wait exits 0" "$CODE" 0
same "the script ran again to its end" "$(jq -r .result "$SOUS_HOME/runs/$SLEEPY/run.json")" rested
same "the events: the script cut, then run again" "$(jq -r 'select(.kind=="status") | .status' "$SOUS_HOME/runs/$SLEEPY/events.jsonl" | tr '\n' ' ')" "stopped running done "
out discard $SOUS discard "$SLEEPY"
same "discard exits 0" "$CODE" 0
check "discard removed the run's folder" test ! -e "$SOUS_HOME/runs/$SLEEPY"
check "discard removed the worktree" test ! -e "$SOUS_HOME/worktrees/$SLEEPY"
same "discard removed the branch" "$(git -C "$PROJECT" branch --list "sous/$SLEEPY")" ""
out discard-again $SOUS discard "$SLEEPY"
check "discard of a run that is gone exits non-zero" test "$CODE" -ne 0

start_run broken && BROKEN=$RUN
out wait-6 $SOUS wait "$BROKEN" --timeout 120
same "wait on a blocked run exits 6" "$CODE" 6
contains "wait gives the reason" "The script step tests exited with code 1 and has no on_fail."
touch "$WORLD/flag"
out resume-blocked $SOUS resume "$BROKEN"
same "resume of a blocked run exits 0" "$CODE" 0
out wait-0-unblocked $SOUS wait "$BROKEN" --timeout 120
same "the script runs again and the run ends: wait exits 0" "$CODE" 0
same "its result" "$(jq -r .result "$SOUS_HOME/runs/$BROKEN/run.json")" fixed

echo
echo "== status"
LINES_SHOWN=30 out status $SOUS status
same "status exits 0" "$CODE" 0
contains "the list names the note run" "$NOTE"
contains "the list names the blocked run's end" "$BROKEN"
first_wait=$(grep -nF "$NOTE" <<<"$OUT" | head -1 | cut -d: -f1)
first_done=$(grep -nF "$ENVY" <<<"$OUT" | head -1 | cut -d: -f1)
check "what needs you (the note run, line ${first_wait:-none}) comes before a done run (line ${first_done:-none})" test "${first_wait:-999}" -lt "${first_done:-0}"
out status-json $SOUS status --json
json_ok "status --json"
check "status --json lists the note run as waiting" jq -e --arg id "$NOTE" '[.. | objects | select(.id? == $id)] | .[0].status == "waiting"' <<<"$OUT"
LINES_SHOWN=20 out status-one $SOUS status "$NOTE"
same "status <run> exits 0" "$CODE" 0
contains "it shows the run's status" "waiting"
contains "it shows what waits" "gate.1"
LINES_SHOWN=20 out status-tree $SOUS status "$NOTE" --tree
same "status --tree exits 0" "$CODE" 0
contains "--tree shows the entries of the frame" "write.1"

echo
echo "== artifacts"
out artifacts $SOUS artifacts "$NOTE"
same "artifacts exits 0" "$CODE" 0
contains "it lists write.1's note.md" "note.md"
out artifacts-file $SOUS artifacts "$NOTE" write.1 note.md
same "artifacts <run> <entry> <file> exits 0" "$CODE" 0
same "it prints the file as the run holds it" "$OUT" "$(cat "$SOUS_HOME/runs/$NOTE/steps/write/1/out/note.md")"
contains "the file holds the word" "$WORD"
out artifacts-json $SOUS artifacts "$NOTE" --json
json_ok "artifacts --json"
contains "artifacts --json names note.md" "note.md"

echo
echo "== log"
LINES_SHOWN=20 out log $SOUS log "$NOTE"
same "log exits 0" "$CODE" 0
contains "log prints the entry of write.1" "write.1"
contains "log prints the handoff's message" "Saved."
LINES_SHOWN=20 out log-entry $SOUS log "$NOTE" --entry write.1
same "log --entry exits 0" "$CODE" 0
contains "log --entry prints the prompt of the turn" "Write the file note.md"
contains "log --entry prints the handoff call" "handoff"

echo
echo "== approve --exit redo --note, then approve with the first exit"
out approve-redo $SOUS approve "$NOTE" --exit redo --note "Write the word AGAIN-$WORD instead."
same "approve --exit redo exits 0" "$CODE" 0
out wait-3-again $SOUS wait "$NOTE" --timeout 600
same "the run comes back to the approval: wait exits 3" "$CODE" 3
has "the note reached write.2" "$SOUS_HOME/runs/$NOTE/steps/write/2/input.md" "Write the word AGAIN-$WORD instead."
same "the approved event names the exit and the note" "$(jq -r 'select(.kind=="approved") | "\(.entry) \(.exit) \(.note)"' "$SOUS_HOME/runs/$NOTE/events.jsonl" | head -1)" "gate.1 redo Write the word AGAIN-$WORD instead."
out approve $SOUS approve "$NOTE"
same "approve with no exit exits 0" "$CODE" 0
out wait-0-note $SOUS wait "$NOTE" --timeout 120
same "the run ends: wait exits 0" "$CODE" 0
same "approve with no exit took the first, ship" "$(jq -r 'select(.kind=="approved") | "\(.entry) \(.exit)"' "$SOUS_HOME/runs/$NOTE/events.jsonl" | tail -1)" "gate.2 ship"
same "the run's result" "$(jq -r .result "$SOUS_HOME/runs/$NOTE/run.json")" "Shipped the note."
keep_run note "$NOTE"

echo
echo "== tell: an answer to a question; --hands-off and --overseer"
RUN=$ASK RUN_DIR=$SOUS_HOME/runs/$ASK
wait_run "$ASK" 600
same "the asking run waits for its question (wait exits 3)" "$WAIT_CODE" 3
same "it waits for decide.1's question" "$(jq -r '[.waits[]? | .kind + " " + .entry] | join(", ")' <<<"$WAITED")" "question decide.1"
out tell-answer $SOUS tell "$ASK" "$PERSON_WORD"
same "tell exits 0" "$CODE" 0
wait_run "$ASK" 600
same "the answered run ends (wait exits 0)" "$WAIT_CODE" 0
same "its result holds the answer" "$(jq -r .result "$SOUS_HOME/runs/$ASK/run.json")" "WORD: $PERSON_WORD"
has "the answer is decide.1's next message" <(transcript decide/1 | jq -r 'select(.role=="user" and .turn==2) | .text') "$PERSON_WORD"
keep_run asking "$ASK"
wait_run "$HANDS" 600
same "the hands-off run ends without waiting (wait exits 0)" "$WAIT_CODE" 0
same "its result" "$(jq -r .result "$SOUS_HOME/runs/$HANDS/run.json")" "WORD: NONE"
wait_run "$OVER" 600
same "the overseen run ends (wait exits 0)" "$WAIT_CODE" 0
same "the overseer answered" "$(jq -r .result "$SOUS_HOME/runs/$OVER/run.json")" "WORD: $OVERSEER_WORD"
same "the question went to the overseer" "$(jq -r 'select(.kind=="question") | .to' "$SOUS_HOME/runs/$OVER/events.jsonl")" overseer

echo
echo "== tell: a steer of a turn at work"
start_run steer && STEER=$RUN
if poll 120 bash -c "jq -e 'select(.kind==\"toolCall\" and (.text|contains(\"sleep 20\")))' '$RUN_DIR/steps/work/1/transcript.jsonl'"; then
  ok "work.1 runs its sleep"
else
  bad "work.1 never ran its sleep"
fi
out tell-steer $SOUS tell "$STEER" "Hand off with the word $STEER_WORD instead of first-word."
same "tell to a turn at work exits 0" "$CODE" 0
wait_run "$STEER" 600
same "the steered run ends (wait exits 0)" "$WAIT_CODE" 0
same "the steer reached the agent: the result is the new word" "$(jq -r .result "$RUN_DIR/run.json")" "$STEER_WORD"
has "the transcript holds the steer as a person's message" <(transcript work/1 | jq -r 'select(.role=="user") | .text') "$STEER_WORD"
keep_run steer "$STEER"

echo
echo "== log -f"
start_run sleepy && FOLLOWED=$RUN
started=$(date +%s)
LINES_SHOWN=20 out log-follow $SOUS log "$FOLLOWED" -f
ended=$(date +%s)
same "log -f exits 0" "$CODE" 0
check "log -f followed the run to its end ($((ended - started)) s, the script sleeps 8 s)" test $((ended - started)) -ge 5
contains "log -f printed the run's end" "done"
same "the run is done when log -f returns" "$(recorded "$FOLLOWED")" done

echo
echo "== run \"<prompt>\" --agent --set --wait --json"
out_json run-prompt $SOUS run "Call the tool handoff now with the message prompt-ok, and nothing else." --agent echoer --set model=haiku --wait --json
same "run --wait --json on a run that ends exits 0" "$CODE" 0
json_ok "run --wait --json"
PROMPT_RUN=$(jq -r '.id // .run.id // empty' <<<"$OUT")
RUNS+=("$PROMPT_RUN")
same "the JSON says done" "$(jq -r .status <<<"$OUT")" done
same "the result" "$(jq -r .result "$SOUS_HOME/runs/$PROMPT_RUN/run.json")" prompt-ok
step=$(jq -r '.plan.steps[0].settings.agent' "$SOUS_HOME/runs/$PROMPT_RUN/run.json")
same "--agent: the step's agent" "$step" echoer
entry=$(find "$SOUS_HOME/runs/$PROMPT_RUN/steps" -name entry.json | head -1)
same "--set model=haiku wins over the agent's sonnet" "$(jq -r .model "$entry" | grep -c haiku)" 1
out_json run-json $SOUS run envy --json
json_ok "run --json"
RUNS+=("$(jq -r '.id // empty' <<<"$OUT")")

echo
echo "== join, in a terminal of its own"
start_run joinme && JOINED=$RUN
if poll 120 bash -c "jq -e 'select(.kind==\"toolCall\" and (.text|contains(\"sleep 25\")))' '$RUN_DIR/steps/work/1/transcript.jsonl'"; then
  ok "work.1 runs its sleep"
else
  bad "work.1 never ran its sleep"
fi
cat >"$WORLD/join.exp" <<EOF
set timeout 90
log_file -noappend $EVIDENCE/join-terminal.txt
cd $PROJECT
spawn {*}[split {$SOUS} " "] join $JOINED work.1
expect {
  -re "to.{0,12}confirm" { sleep 1; send "\\033\\[B"; sleep 1; send "\\r"; exp_continue }
  -re "shift.{0,3}tab" { }
  eof { puts "\\n<<join ended before the session showed>>"; exit 3 }
  timeout { puts "\\n<<no session in 90 s>>"; exit 4 }
}
sleep 2
send "/exit"
sleep 1
send "\\r"
expect eof
catch wait result
exit [lindex \$result 3]
EOF
expect "$WORLD/join.exp" >/dev/null 2>&1
code=$?
# The terminal shows the account's email in Claude Code's status line. The kept copy hides it.
sed -E -i '' 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/<email>/g' "$EVIDENCE/join-terminal.txt"
same "sous2 join, left with /exit, exits 0" "$code" 0
has "join said what it opens" "$EVIDENCE/join-terminal.txt" 'Opening the session of work.1. When you leave it, work.1 goes on with "Continue the task."'
has "the terminal showed the session's own prompt" "$EVIDENCE/join-terminal.txt" "perl -e"
wait_run "$JOINED" 600
same "the joined run ends (wait exits 0)" "$WAIT_CODE" 0
same "its result" "$(jq -r .result "$RUN_DIR/run.json")" joined-ok
has "after the join, work.1 went on with \"Continue the task.\"" <(transcript work/1 | jq -r 'select(.role=="user") | .text') "Continue the task."
keep_run join "$JOINED"

echo
echo "== check"
out check-ok $SOUS check note
same "check of a good workflow exits 0" "$CODE" 0
out check-agent $SOUS check echoer
same "check of an agent exits 0" "$CODE" 0
out check-bad $SOUS check bad
same "check of a broken workflow exits 1" "$CODE" 1
contains "it names the key it does not know" "colour"
out check-json $SOUS check bad --json
json_ok "check --json"

echo
echo "== catalog"
LINES_SHOWN=30 out catalog $SOUS catalog
same "catalog exits 0" "$CODE" 0
for name in note asking steer sleepy echoer oracle; do contains "catalog names $name" "$name"; done
out catalog-json $SOUS catalog --json
json_ok "catalog --json"
check "catalog --json lists the workflow note with its input word" jq -e '[.. | objects | select(.name? == "note")] | length > 0' <<<"$OUT"

echo
echo "== init, in an empty git project, twice"
FRESH=$WORLD/fresh
mkdir -p "$FRESH"
git -C "$FRESH" init -q -b main
out init bash -c "cd '$FRESH' && $SOUS init"
same "init exits 0" "$CODE" 0
check "init wrote ticket.yaml" test -f "$FRESH/.sous/workflows/ticket.yaml"
check "init wrote the planner" test -f "$FRESH/.sous/agents/planner.md"
out init-check bash -c "cd '$FRESH' && $SOUS check ticket"
same "the workflow init wrote checks with no problem" "$CODE" 0
out init-again bash -c "cd '$FRESH' && $SOUS init"
same "init again exits 0" "$CODE" 0
contains "init again writes nothing over the files" "wrote no file"

echo
echo "== mcp, over stdio"
cat >"$WORLD/mcp.mjs" <<'EOF'
import { spawn } from "node:child_process";
const [command, ...args] = process.argv.slice(2);
const child = spawn(command, args, { cwd: process.env.PROJECT, stdio: ["pipe", "pipe", "inherit"] });
let buffer = "";
const waiting = new Map();
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let at;
  while ((at = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
  }
});
let id = 0;
const call = (method, params) => new Promise((resolve) => {
  id += 1;
  waiting.set(id, resolve);
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
});
const init = await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "gate-3", version: "1" } });
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
const tools = await call("tools/list", {});
const runs = await call("tools/call", { name: "list_runs", arguments: {} });
const one = await call("tools/call", { name: "get_run", arguments: { run: process.env.NOTE } });
console.log(JSON.stringify({ server: init.result?.serverInfo, tools: tools.result?.tools?.map((t) => t.name), runs: runs.result, one: one.result }));
child.stdin.end();
child.kill();
EOF
out mcp env PROJECT="$PROJECT" NOTE="$NOTE" node "$WORLD/mcp.mjs" $SOUS mcp
same "the MCP client ends with 0" "$CODE" 0
tail -1 <<<"$OUT" >"$EVIDENCE/mcp.json"
MCP=$(cat "$EVIDENCE/mcp.json")
same "tools/list names the twelve tools of 10.2" "$(jq -r '.tools | sort | join(" ")' <<<"$MCP")" "approve_run check_workflow get_run list_artifacts list_runs list_workflows read_artifact resume_run start_run stop_run tell_run wait_run"
check "list_runs names the note run" grep -qF "$NOTE" <<<"$(jq -c .runs <<<"$MCP")"
check "get_run gives the note run, done" bash -c "jq -r '.one.content[0].text' '$EVIDENCE/mcp.json' | jq -e '.status == \"done\"'"
check "no tool answered with an error" jq -e '(.runs.isError // false) == false and (.one.isError // false) == false' <<<"$MCP"

echo
echo "== serve --stop, serve --port --no-open, serve --stop"
OLD=$(server_pid)
out serve-stop $SOUS serve --stop
same "serve --stop exits 0" "$CODE" 0
poll 10 bash -c "! kill -0 $OLD" && ok "the server $OLD stopped" || bad "the server $OLD still runs"
PORT2=$(free_port)
(cd "$PROJECT" && exec $SOUS serve --port "$PORT2" --no-open) >"$WORLD/serve.out" 2>&1 &
SERVE=$!
SERVERS+=("$SERVE")
poll 30 grep -q "Serving the page" "$WORLD/serve.out"
cat "$WORLD/serve.out" | sed 's/^/       /'
has "serve says where it serves the page" "$WORLD/serve.out" "Serving the page at http://127.0.0.1:$PORT2"
same "server.json names the new port" "$(server_field url)" "http://127.0.0.1:$PORT2"
same "the page answers on that port" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT2/")" 200
out status-on-serve $SOUS status "$NOTE" --json
same "a command uses the server of sous2 serve" "$(jq -r .status <<<"$OUT")" done
same "and starts no other: server.json's pid is serve's" "$(server_field pid)" "$SERVE"
out serve-stop-2 $SOUS serve --stop
same "serve --stop exits 0" "$CODE" 0
wait "$SERVE"
same "sous2 serve itself ends with 0 when stopped" "$?" 0
check "the port $PORT2 is free" bash -c "! curl -s -m 2 http://127.0.0.1:$PORT2/ >/dev/null"
out serve-stop-none $SOUS serve --stop
same "serve --stop with no server exits 0" "$CODE" 0
contains "and says no server runs" "No sous server runs"

echo
echo "== skill, on a home of the world"
SKILL_HOME=$WORLD/skill-home
mkdir -p "$SKILL_HOME/.claude"
skill() { out "$1" env HOME="$SKILL_HOME" CLAUDE_CONFIG_DIR="$SKILL_HOME/.claude" $SOUS "${@:2}"; }
skill skill-status-before skill status
same "skill status exits 0" "$CODE" 0
skill skill-install skill install
same "skill install exits 0" "$CODE" 0
check "it copied the skill for Claude Code" test -f "$SKILL_HOME/.claude/skills/sous2/SKILL.md"
check "it copied the skill for Codex" test -f "$SKILL_HOME/.agents/skills/sous2/SKILL.md"
skill skill-status skill status --json
same "skill status --json exits 0" "$CODE" 0
json_ok "skill status --json"
contains "it says installed, with the version" "0.2.0"
skill skill-uninstall skill uninstall
same "skill uninstall exits 0" "$CODE" 0
check "it removed both copies" test ! -e "$SKILL_HOME/.claude/skills/sous2" -a ! -e "$SKILL_HOME/.agents/skills/sous2"

echo
echo "== doctor, on this machine"
CLAUDE_SKILLS=${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills
SKILL_BEFORE=no
if [ -e "$CLAUDE_SKILLS/sous2" ] || [ -e "$HOME/.agents/skills/sous2" ]; then SKILL_BEFORE=yes; fi
note "a sous2 skill in the real skills folders before: $SKILL_BEFORE"
out doctor $SOUS doctor
server_pid >/dev/null
for row in "git: ok" "Node.js: ok" "Claude Code: ok" "Home: ok" "Server: ok"; do contains "doctor: $row" "$row"; done
if [ "$SKILL_BEFORE" = no ]; then
  same "with no skill, doctor exits 1" "$CODE" 1
  contains "and names the skill, with the fix" "Run sous2 skill install."
  out doctor-install $SOUS skill install
  same "skill install exits 0" "$CODE" 0
  out doctor-pass $SOUS doctor
  same "with the skill, doctor exits 0" "$CODE" 0
  contains "doctor: Skill: ok" "Skill: ok"
  out doctor-json $SOUS doctor --json
  json_ok "doctor --json"
  out doctor-uninstall $SOUS skill uninstall
  same "skill uninstall exits 0" "$CODE" 0
  check "the real skills folders hold no sous2 again" test ! -e "$CLAUDE_SKILLS/sous2" -a ! -e "$HOME/.agents/skills/sous2"
else
  note "doctor exits $CODE with the skill that was here"
  out doctor-json $SOUS doctor --json
  json_ok "doctor --json"
fi

finish
