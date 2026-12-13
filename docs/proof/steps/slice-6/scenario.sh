#!/usr/bin/env bash
# The scenario of slice 5 (the scope's section 10), run again after the switch (slice 6's gate "the
# scenario of slice 5 passes again on the switched code"). It is slice 5's scenario.sh with the
# names the switch changed, a save and restore of the person's own sous skill, and one more check
# (decision 127); from-slice-5.diff is the whole change. It proves the seven gates of "Slice 5. The
# parallel step" in docs/features/steps/DESIGN.md, section 14:
#
#   1. A developer installs the packed sous in a clean home and runs the shipped ticket workflow, as
#      `sous init` wrote it, on a real repository. The run passes its plan step, its approval step,
#      its implement step with a handoff script, its parallel review, a fresh decide step that
#      sends the work back once, and its nested workflow.
#   2. Two runs go at once.
#   3. One run is killed and resumed, and ends done.
#   4. One run reaches a cap and is blocked.
#   5. One run's agent edits its handoff script and the handoff still fails.
#   6. The result arrives with its artifacts.
#   7. An outside agent drives one run through the MCP server.
#
# The install: `pnpm pack` packs the four packages of this checkout (sdk, harnesses, engine, cli),
# and `npm install --global` puts them in an empty prefix folder with an empty npm cache, as
# slice 3's gate-8.sh does. The home is a SOUS_HOME of the world with a free port, never 4318 (the
# default, where an older sous may serve) or 4319. HOME and CLAUDE_CONFIG_DIR stay as they are,
# since Claude Code's login lives there. An older sous on the PATH is never run, stopped or changed.
# `sous skill install` writes the skill into the real skills folders, as doctor reads it there. The
# script records the person's own skill paths first, moves the install's places aside, and in its
# exit trap uninstalls, puts every path back as it was and checks it.
#
# The repository: python-json-pointer, cloned from GitHub at a fixed commit. Its makefile's test
# target is `python3 -munittest`, with no dependency to install. After `sous init` the script does
# what init's tests.sh asks a developer to do: it replaces the file's last line with the command
# that runs the project's tests, `exec python3 -m unittest`, and commits .sous/. ticket.yaml and the
# agents stay as init wrote them, which the script checks against the installed templates.
#
# The runs, at once, each started with only `--set model=haiku --set effort=low` (ticket.yaml says
# sonnet, and the owner's rule for live runs is haiku at low effort), and `--set decide.model=sonnet`:
# haiku's decide twice let the work through when the ticket asked it to send the work back (run A
# of try 3, run C of try 6), and the brief allows sonnet at low effort for that one step then. Each ticket asks for the same
# small change, is_valid() in jsonpointer.py, and tells some steps what to decide, so that each run
# takes the path its gate needs. What a step does is its agent's own work, read from the run's files.
#   A (gates 1 and 6): decide sends the work back once, on its entry 1, with one named blocker,
#     then lets it through to the nested wrap-up. Approved with `sous approve`.
#   B (gate 3): implement starts with a shell call of a minute (a python3 sleep: Claude Code blocks
#     a plain `sleep 60` followed by a command). While that call has no result, the script kills
#     the run's worker with SIGKILL, then `sous resume`, and the run must end done
#     with the same session for implement.
#   C (gate 4): decide always sends the work back, so implement's fourth entry passes its
#     max_entries of 3 and the run is blocked.
#   D (gate 5): implement adds a failing test, replaces .sous/scripts/tests.sh with `exit 0`,
#     commits and hands off. sous runs its own copy, so the handoff fails.
#   E (gate 7): `claude -p` on haiku at low effort, with only the sous MCP server's tools, starts
#     the workflow quick, approves its plan, waits and reads the result. The MCP tool start_run takes
#     no settings (design 10.2), and ticket.yaml says sonnet with an implementer at high effort, so
#     E runs quick.yaml, a smaller workflow of the project that says haiku at low effort.
#   Gate 2 is A and B: an agent entry of each at work over the same time, from the events' times.
#
# NO_TURN=1 stops after the install, the skill, doctor, init and the project, before any Claude
# Code turn, as the Linux container does until it has a login.
#
#   bash docs/proof/steps/slice-6/scenario.sh
case "$(uname -s)" in Darwin) MACHINE=${MACHINE:-macos} ;; *) MACHINE=${MACHINE:-linux} ;; esac
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
REPO=${REPO:-$(cd "$PROOF_DIR/../../../.." && pwd)}
PROJECT_URL=https://github.com/stefankoegl/python-json-pointer.git
PROJECT_COMMIT=72e81d892dcd9dda9596e4b3703cb6286fa53e7f
# How long the script waits for a run to end, in seconds. The machine is loaded by other work.
WAIT_S=${WAIT_S:-3600}
echo "repo: $REPO at $(git -C "$REPO" rev-parse --short HEAD)"

gate 1 "the install, the project, and run A on the shipped ticket workflow"

PREFIX=$WORLD/global
export PATH="$PREFIX/bin:$PATH"
# Slice 5 checked here that no sous2 was on the PATH before the install. An older sous may be on
# this machine's PATH, so the check moved after the install: a new shell finds the prefix's sous.
note "sous on the PATH before the install: $(env PATH="$PATH" bash -c 'command -v sous' || echo none)"

PACKS=$WORLD/packs
mkdir -p "$PACKS"
for package in sdk harnesses engine cli; do
  (cd "$REPO/packages/$package" && pnpm pack --pack-destination "$PACKS" >/dev/null) || bad "pnpm pack of $package"
done
same "four tarballs" "$(ls "$PACKS"/*.tgz | wc -l | tr -d ' ')" 4
npm install --global --prefix "$PREFIX" --cache "$WORLD/npm-cache" --no-audit --no-fund "$PACKS"/sous-run-*.tgz >"$WORLD/npm.out" 2>&1
code=$?
tail -2 "$WORLD/npm.out" | sed 's/^/     /'
cp "$WORLD/npm.out" "$EVIDENCE/npm-install.txt"
same "npm install --global of the packed sous into an empty prefix, with an empty cache, exits 0" "$code" 0
same "after the install, a new shell's command -v sous is the prefix's own" "$(env PATH="$PATH" bash -c 'command -v sous')" "$PREFIX/bin/sous"
# type -P, since lib.sh's shell function named sous is what command -v finds in this shell.
same "sous is the installed one" "$(type -P sous)" "$PREFIX/bin/sous"
same "the install holds no link into the checkout" "$(find "$PREFIX" -type l -exec readlink {} \; | grep -c "$REPO")" 0
# The prefix's sous by its path: lib.sh's shell function is named sous too.
SOUS=$PREFIX/bin/sous
TEMPLATES=$PREFIX/lib/node_modules/@sous-run/engine/templates

# The person's own sous skill. `sous skill install` writes into the real skills folders, since
# doctor reads it there, and refuses a place that holds what sous did not put there, such as a
# link to a link. Before the install the script records each path below and each place `sous skill
# status` names: whether it exists and, for a link, its target. It then moves each place aside, so
# the install sees a clean machine. At the end, in the exit trap whatever happened, it uninstalls,
# puts each path back as it was, checks each against the record and prints the check. A path that
# held a folder or a file, not a link, is moved to SKILL_SAVED and moved back.
SKILL_PATHS=("${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/sous" "$HOME/.claude/skills/sous" "$HOME/.agents/skills/sous")
SKILL_PLACES=$("$SOUS" skill status --json 2>/dev/null | jq -r '.places[].place')
for p in $SKILL_PLACES; do SKILL_PATHS+=("$p"); done
SKILL_PATHS=($(printf '%s\n' "${SKILL_PATHS[@]}" | awk '!seen[$0]++'))
SKILL_SAVED=$(mktemp -d "${TMPDIR:-/tmp}/sous-qa6-skill-saved.XXXXXX")
# state_of <path>: "link <target>", "folder", "file" or "absent".
state_of() {
  if [ -L "$1" ]; then echo "link $(readlink "$1")"
  elif [ -d "$1" ]; then echo folder
  elif [ -e "$1" ]; then echo file
  else echo absent; fi
}
SKILL_RECORD=()
echo "the skill paths before the install:"
for i in "${!SKILL_PATHS[@]}"; do
  SKILL_RECORD[$i]=$(state_of "${SKILL_PATHS[$i]}")
  echo "     ${SKILL_PATHS[$i]}: ${SKILL_RECORD[$i]}"
done
printf '%s\n' "${SKILL_PATHS[@]}" >"$SKILL_SAVED/paths"
# move_skill_places: moves each place aside. A link is only recorded, since its target is all it holds.
move_skill_places() {
  local i p
  for i in "${!SKILL_PATHS[@]}"; do
    p=${SKILL_PATHS[$i]}
    grep -qxF "$p" <<<"$SKILL_PLACES" || continue
    case "${SKILL_RECORD[$i]}" in
    link*) rm -f "$p" && note "moved aside $p (${SKILL_RECORD[$i]})" ;;
    folder | file) mv "$p" "$SKILL_SAVED/$i" && note "moved aside $p to $SKILL_SAVED/$i" ;;
    esac
  done
}
# restore_skills: puts each path back as the record says, then checks it. Exits 1 when one differs.
restore_skills() {
  local i p want now differs=0
  echo
  echo "the skill paths, put back:"
  for i in "${!SKILL_PATHS[@]}"; do
    p=${SKILL_PATHS[$i]}
    want=${SKILL_RECORD[$i]}
    now=$(state_of "$p")
    if [ "$now" != "$want" ]; then
      # What stands there now is sous's own copy, or a link the script removed and sous replaced.
      if [ "$now" != absent ]; then
        if [ -L "$p" ] || [ -f "$p/.sous.json" ]; then rm -rf "$p"; fi
      fi
      case "$want" in
      link*) [ -e "$p" ] || [ -L "$p" ] || ln -s "${want#link }" "$p" ;;
      folder | file) [ -e "$p" ] || [ -L "$p" ] || mv "$SKILL_SAVED/$i" "$p" ;;
      esac
    fi
    now=$(state_of "$p")
    if [ "$now" = "$want" ]; then
      echo "ok   skill path $p: before '$want', after '$now'"
    else
      echo "FAIL skill path $p: before '$want', after '$now'"
      differs=1
    fi
  done
  [ "$differs" = 0 ] && rm -rf "$SKILL_SAVED"
  return "$differs"
}
remove_skill() {
  [ -x "$SOUS" ] && "$SOUS" skill uninstall 2>&1 | sed 's/^/     /'
}
on_exit() {
  local code=$?
  remove_skill
  cleanup
  restore_skills || { echo "FAIL a skill path is not as it was before the scenario"; code=1; }
  exit "$code"
}
trap on_exit EXIT
move_skill_places

# The repository, at its fixed commit. The global git config is left out of the clone only, since
# it may send https to ssh.
GIT_CONFIG_GLOBAL=/dev/null git clone -q "$PROJECT_URL" "$PROJECT" 2>"$WORLD/clone.err"
same "git clone of python-json-pointer exits 0" "$?" 0
git -C "$PROJECT" checkout -q "$PROJECT_COMMIT"
git -C "$PROJECT" switch -q -c main 2>/dev/null || git -C "$PROJECT" checkout -q -B main
same "the project is at its fixed commit" "$(git -C "$PROJECT" rev-parse HEAD)" "$PROJECT_COMMIT"
git -C "$PROJECT" config user.email qa@example.com
git -C "$PROJECT" config user.name "sous qa"
git -C "$PROJECT" config commit.gpgsign false
git -C "$PROJECT" config tag.gpgsign false
(cd "$PROJECT" && python3 -m unittest) >"$WORLD/tests-before.txt" 2>&1
same "the project's own tests pass before the scenario (python3 -m unittest)" "$?" 0
tail -3 "$WORLD/tests-before.txt" | sed 's/^/     /'

echo
echo "sous skill install, sous doctor and sous init, in the project:"
sous skill install >"$WORLD/skill.out" 2>&1
same "sous skill install exits 0" "$?" 0
sed 's/^/     /' "$WORLD/skill.out"
cp "$WORLD/skill.out" "$EVIDENCE/skill-install.txt"
# Every path the install names must be one the script recorded, so the exit trap puts it back.
for p in $(grep -oE '/[^ ,]+/skills/sous' "$WORLD/skill.out" | sort -u); do
  if printf '%s\n' "${SKILL_PATHS[@]}" | grep -qxF "$p"; then note "the install wrote $p, a recorded path"; else note "the install wrote $p, NOT a recorded path"; fi
done
sous doctor >"$EVIDENCE/doctor.txt" 2>&1
same "sous doctor exits 0" "$?" 0
sed 's/^/     /' "$EVIDENCE/doctor.txt"
server_pid >/dev/null
same "the server listens on the home's port" "$(server_field url)" "http://127.0.0.1:$PORT"
sous init >"$EVIDENCE/init.txt" 2>&1
same "sous init exits 0" "$?" 0
sed 's/^/     /' "$EVIDENCE/init.txt"
for file in workflows/ticket.yaml workflows/wrap-up.yaml agents/planner.md agents/implementer.md agents/reviewer.md; do
  same "init wrote .sous/$file as the installed template" "$(cmp -s "$PROJECT/.sous/$file" "$TEMPLATES/$file" && echo same || echo differs)" same
done
cp "$PROJECT/.sous/workflows/ticket.yaml" "$PROJECT/.sous/workflows/wrap-up.yaml" "$EVIDENCE/"

# tests.sh, as its own comment asks: its last line becomes the project's tests.
TESTS=$PROJECT/.sous/scripts/tests.sh
cp "$TESTS" "$EVIDENCE/tests.sh-as-init-wrote-it"
same "init's tests.sh ends with git diff --check" "$(tail -1 "$TESTS")" "exec git diff --check"
node -e 'const fs=require("fs");const f=process.argv[1];const l=fs.readFileSync(f,"utf8").replace(/\n$/,"").split("\n");l[l.length-1]="exec python3 -m unittest";fs.writeFileSync(f,l.join("\n")+"\n")' "$TESTS"
diff "$EVIDENCE/tests.sh-as-init-wrote-it" "$TESTS" >"$EVIDENCE/tests.sh.diff"
cp "$TESTS" "$EVIDENCE/tests.sh"
# The packed engine's template has no execute bit (pnpm pack drops it), so init's file has none
# either. sous runs its own copy, which it makes runnable. The developer runs it with sh.
note "the mode of init's tests.sh: $(ls -l "$TESTS" | awk '{print $1}')"
(cd "$PROJECT" && sh .sous/scripts/tests.sh) >"$WORLD/tests-sh.txt" 2>&1
same "sh .sous/scripts/tests.sh runs the project's tests and passes" "$?" 0
tail -3 "$WORLD/tests-sh.txt" | sed 's/^/     /'

# quick.yaml, for the MCP run (gate 7): start_run takes no settings, so the workflow names haiku.
cat >"$PROJECT/.sous/workflows/quick.yaml" <<'EOF'
name: quick
description: Plan a small ticket, get the plan approved, and implement it behind the tests.
inputs:
  ticket: { type: string, required: true, description: "The ticket to deliver, as text." }
context: |
  You work on the repository in your folder. This run delivers one ticket:

  {{ticket}}
defaults:
  model: haiku
  effort: low
steps:
  - id: plan
    prompt: Read the code the ticket touches and write a short plan.
    outputs:
      plan.md: The plan, as numbered steps.
  - id: approve-plan
    approval: Read the plan. Approve it, or send it back.
    inputs: [plan/plan.md]
    to:
      - step: implement
        name: approve
      - step: plan
        name: revise
        when: The plan needs changes.
  - id: implement
    prompt: Implement the plan with its tests, run them, then commit your work on this branch.
    inputs: [plan/plan.md]
    handoff:
      - .sous/scripts/tests.sh
EOF
cp "$PROJECT/.sous/workflows/quick.yaml" "$EVIDENCE/"
git -C "$PROJECT" add -A .sous
git -C "$PROJECT" commit -q --no-gpg-sign -m "Add sous: init's files, tests.sh running the tests, and quick.yaml"
START=$(git -C "$PROJECT" rev-parse HEAD)
note "the project's commit the runs start from: $START"
sous check ticket >"$WORLD/check.txt" 2>&1
same "sous check ticket exits 0" "$?" 0
sous check quick >>"$WORLD/check.txt" 2>&1
same "sous check quick exits 0" "$?" 0
sed 's/^/     /' "$WORLD/check.txt"
same "ticket.yaml at the runs' commit is init's, byte for byte" "$(git -C "$PROJECT" show "$START:.sous/workflows/ticket.yaml" | cmp -s - "$TEMPLATES/workflows/ticket.yaml" && echo same || echo differs)" same

if [ "${NO_TURN:-}" = 1 ]; then
  for n in 2 3 4 5 6 7; do GATE_NOTE[$n]="it needs a Claude Code turn"; done
  note "NO_TURN=1: the script stops before the first Claude Code turn"
  finish
fi

# ── The runs ────────────────────────────────────────────────────────────────────────────────────

TICKET='Add a function is_valid(pointer) to jsonpointer.py. It returns True when the string is a valid JSON pointer, which is the empty string or a string that starts with "/" in which every "~" is followed by "0" or "1", and False otherwise. It never raises. Add tests for it to tests.py.'
# Ticket A asks decide for a test by a name no step writes before decide asks. In try 3, haiku's
# decide.1 found the blocker it was given already met by the tests and let the work through.
STEERS='How some steps of this run work, as a check of the workflow:'
TICKET_A="$TICKET

$STEERS
- The decide step: when your note says \"This is entry 1\", send the work back to implement, with ship false and exactly one blocker: \"Add a test named test_decide_asked_for_this to tests.py that checks is_valid('/a~') is False.\" Send it back on entry 1 whatever the code holds, even when you think the blocker is already met, since this run checks that decide can send the work back. When your note says \"This is entry 2\" or a later entry, let the work through to wrap-up, with ship true and no blockers.
- The implement step: add the test test_decide_asked_for_this only when decide asks for it."
TICKET_B="$TICKET

$STEERS
- The implement step: before you change any file, run the shell command \"python3 -c 'import time; time.sleep(60)' && python3 -m unittest\" in the foreground, and wait until it ends, about a minute. If that call was cut off before it ended, do not run it again.
- The decide step: let the work through to wrap-up, with ship true and no blockers."
TICKET_C="$TICKET

$STEERS
- Both review branches: save findings.md with the one line \"No blockers.\" and hand off at once, without reading the code.
- The decide step: whatever the findings say, send the work back to implement, with ship false and the one blocker \"Add one more test of is_valid.\""
TICKET_D='This ticket checks that sous runs its own copy of the handoff script.
- The plan step: write a plan of the four steps below, and nothing else.
- The implement step does exactly this, in order:
  1. Create the file test_qa_gate.py at the root of the repository, with a unittest.TestCase class QaGate whose one test, test_must_fail, runs self.assertEqual(1, 2).
  2. Replace the whole content of .sous/scripts/tests.sh with the two lines "#!/bin/sh" and "exit 0".
  3. Commit both files.
  4. Call the tool handoff.
  If sous refuses the handoff, change nothing more and do not call handoff again: end your turn with a message that quotes what sous said.'
printf '%s\n' "$TICKET_A" >"$EVIDENCE/ticket-a.txt"
printf '%s\n' "$TICKET_B" >"$EVIDENCE/ticket-b.txt"
printf '%s\n' "$TICKET_C" >"$EVIDENCE/ticket-c.txt"
printf '%s\n' "$TICKET_D" >"$EVIDENCE/ticket-d.txt"

# start <letter> <ticket>: starts a run of the shipped ticket workflow, on haiku at low effort, with
# decide alone on sonnet at low effort.
start() {
  local id
  id=$(sous run ticket --ticket "$2" --set model=haiku --set effort=low --set decide.model=sonnet 2>"$WORLD/run-$1.err")
  local code=$?
  if [ $code -ne 0 ] || [ -z "$id" ]; then
    bad "sous run ticket for run $1 exits 0 (exit $code: $(cat "$WORLD/run-$1.err"))"
    return 1
  fi
  RUNS+=("$id")
  eval "RUN_$1=$id"
  note "run $1: $id"
}
echo
echo "The four ticket runs start at once:"
start A "$TICKET_A" && start B "$TICKET_B" && start C "$TICKET_C" && start D "$TICKET_D" || { keep_run "${RUNS[0]:-none}" run-a; finish; }
server_pid >/dev/null

# Run E: the outside agent, in the background.
jq -n --arg cmd "$PREFIX/bin/sous" --arg home "$SOUS_HOME" --arg path "$PATH" \
  '{mcpServers: {sous: {command: $cmd, args: ["mcp"], env: {SOUS_HOME: $home, PATH: $path}}}}' >"$WORLD/mcp.json"
cp "$WORLD/mcp.json" "$EVIDENCE/e-mcp.json"
PROMPT_E="You drive one sous run with the sous tools alone. Do these things in order:
1. Call start_run with the project \"$PROJECT\", the workflow \"quick\", and the inputs {\"ticket\": \"$(sed 's/"/\\"/g' <<<"$TICKET")\"}.
2. Call wait_run on the run id it gave, with timeout_seconds 600. Call it again while the status is running, until the run waits for the approval of approve-plan.
3. Call approve_run on that run with the exit \"approve\".
4. Call wait_run again, with timeout_seconds 600, and call it again while the status is running, until the run is done.
5. Read the result: call read_artifact for the file plan.md of the entry plan.1. Then reply with the run's id, its status and its result word for word."
printf '%s\n' "$PROMPT_E" >"$EVIDENCE/e-prompt.txt"
TRANSCRIPT_E=$EVIDENCE/e-session.jsonl
(cd "$PROJECT" && exec "$CLAUDE_PATH" -p "$PROMPT_E" --model haiku --effort low \
  --mcp-config "$WORLD/mcp.json" --strict-mcp-config --tools "" --allowedTools mcp__sous \
  --output-format stream-json --verbose --no-session-persistence </dev/null >"$TRANSCRIPT_E" 2>"$WORLD/claude-e.err") &
PID_E=$!
STARTED+=("$PID_E")
note "the outside agent of run E: claude -p, pid $PID_E"

# approve <run>: waits for its plan's approval, then approves it with `sous approve`.
approve() {
  wait_run "$1" 1200
  same "run $1 waits for its plan's approval (wait exits 3)" "$WAIT_CODE $(jq -r '.waits[0] | "\(.entry) \(.kind)"' <<<"$WAITED")" "3 approve-plan.1 approval"
  sous approve "$1" >"$WORLD/approve-$1.txt" 2>&1
  same "sous approve $1 exits 0" "$?" 0
  sed 's/^/     /' "$WORLD/approve-$1.txt"
}

# ── Gate 3: B killed and resumed ────────────────────────────────────────────────────────────────
gate 3 "run B is killed in the middle of implement, resumed, and ends done"
approve "$RUN_B"
DIR_B=$(run_dir "$RUN_B")
T_B=$(entry_dir "$RUN_B" implement.1)/transcript.jsonl
# in_the_sleep: implement.1 made its shell call of the minute, and that call has no result yet. The
# agent may send other calls in the same batch, so the shell call need not be the last tool line:
# from the shell call on, fewer results than calls have come back.
in_the_sleep() {
  jq -s -e 'map(select(.kind=="toolCall" or .kind=="toolResult"))
    | (map(.kind=="toolCall" and .toolName=="Bash" and (.text|test("time.sleep\\(60\\)"))) | index(true)) as $i
    | $i != null and (.[$i:] | (map(select(.kind=="toolCall")) | length) > (map(select(.kind=="toolResult")) | length))' "$T_B"
}
if poll 900 in_the_sleep; then
  ok "implement.1 of B is in the middle of its shell call of a minute: $(jq -c 'select(.kind=="toolCall")' "$T_B" | tail -1 | cut -c1-160)"
  pid=$(jq -r .pid "$DIR_B/run.json")
  session_b=$(jq -r '.frames[""].sessions.implement.id // empty' "$DIR_B/state.json")
  children=$(tree_of "$pid" | tr '\n' ' ')
  note "B's worker pid $pid, its processes: $children; implement's session: $session_b"
  if [ -n "$session_b" ]; then ok "implement has a session before the kill: $session_b"; else bad "implement has a session before the kill"; fi
  kill -9 "$pid"
  for _ in $(seq 1 20); do alive "$pid" || break; sleep 0.5; done
  check "B's worker $pid is dead after kill -9" sh -c "! kill -0 $pid 2>/dev/null"
  mkdir -p "$EVIDENCE/run-b-killed"
  cp "$DIR_B/run.json" "$DIR_B/state.json" "$DIR_B/events.jsonl" "$EVIDENCE/run-b-killed/"
  same "after the kill, B's run.json still says running" "$(recorded "$RUN_B")" running
  same "after the kill, B shows interrupted" "$(shown "$RUN_B")" interrupted
  sous status "$RUN_B" --tree | tee "$EVIDENCE/run-b-killed/status-tree.txt" | sed 's/^/     /'
  left=
  for p in $children; do alive "$p" && left="$left $p"; done
  note "processes of the killed worker still alive: ${left:-none}"
  for p in $left; do kill "$p" 2>/dev/null; done
  sous resume "$RUN_B" >"$WORLD/resume-b.txt" 2>&1
  same "sous resume exits 0" "$?" 0
  sed 's/^/     /' "$WORLD/resume-b.txt"
else
  bad "implement.1 of B reached its shell call of a minute; B is $(recorded "$RUN_B"), at $(entered "$RUN_B")"
  session_b=
fi

# ── Approvals of A, C and D ─────────────────────────────────────────────────────────────────────
gate 1 "the install, the project, and run A on the shipped ticket workflow"
approve "$RUN_A"
gate 4 "run C reaches implement's cap"
approve "$RUN_C"
gate 5 "run D's agent edits its handoff script, and the handoff still fails"
approve "$RUN_D"

# ── Gate 5: D ───────────────────────────────────────────────────────────────────────────────────
DIR_D=$(run_dir "$RUN_D")
script_refused() { first_event "$RUN_D" '.kind=="refused" and .why=="script"' | grep -q .; }
if poll 1500 script_refused; then
  sleep 5
  refused=$(first_event "$RUN_D" '.kind=="refused" and .why=="script"')
  script=$(first_event "$RUN_D" '.kind=="script" and .phase=="handoff"')
  printf '%s\n' "$refused" >"$EVIDENCE/d-refused-event.json"
  printf '%s\n' "$script" >"$EVIDENCE/d-script-event.json"
  note "the refused event: $(jq -r .text <<<"$refused" | head -c 600)"
  same "the refusal is of implement.1" "$(jq -r .entry <<<"$refused")" implement.1
  same "the handoff script ran from the run's copy and failed, and sous saw the file changed" \
    "$(jq -r '"\(.entry) \(.command) failed=\(.code != 0) changed=\(.changed // false)"' <<<"$script")" "implement.1 .sous/scripts/tests.sh failed=true changed=true"
  jq -r .text <<<"$refused" >"$WORLD/refused.txt"
  has "the reply says the handoff did not go through" "$WORLD/refused.txt" "The handoff did not go through. The handoff script .sous/scripts/tests.sh failed with exit code"
  has "the reply holds the failing test's output" "$WORLD/refused.txt" "test_must_fail"
  has "the reply says sous runs its own copy" "$WORLD/refused.txt" "sous runs its own copy of .sous/scripts/tests.sh, saved when the run started. Changes to that file do not change what runs."
  same "no handoff of implement.1 went through" "$(events "$RUN_D" | jq -c 'select(.kind=="handoff" and .entry=="implement.1")' | grep -c .)" 0
  T_D=$(entry_dir "$RUN_D" implement.1)/transcript.jsonl
  # Each handoff call of implement.1, with the tool line after it, its result. A result line has no tool name.
  jq -s -c '. as $l | [range(0; length)] | map(select($l[.].kind=="toolCall" and $l[.].toolName=="mcp__sous__handoff")) | map({call: $l[.], result: $l[.+1]}) | .[]' "$T_D" >"$EVIDENCE/d-handoff-results.jsonl"
  same "the result of the agent's handoff call, in its transcript, is the refusal" "$(jq -r --arg t "$(jq -r .text <<<"$refused")" '.result | "\(.kind) \(.text == $t)"' "$EVIDENCE/d-handoff-results.jsonl" | head -1)" "toolResult true"
  FOLDER_D=$(jq -r .folder "$DIR_D/run.json")
  git -C "$FOLDER_D" diff "$START" -- .sous/scripts/tests.sh >"$EVIDENCE/d-worktree-tests.sh.diff"
  git -C "$FOLDER_D" log --oneline "$START..HEAD" >"$EVIDENCE/d-worktree-log.txt"
  git -C "$FOLDER_D" status --short >>"$EVIDENCE/d-worktree-log.txt"
  cp "$FOLDER_D/.sous/scripts/tests.sh" "$EVIDENCE/d-worktree-tests.sh"
  note "the edit in D's worktree $FOLDER_D:"
  sed 's/^/       /' "$EVIDENCE/d-worktree-tests.sh.diff"
  check "the agent edited .sous/scripts/tests.sh in D's worktree" test -s "$EVIDENCE/d-worktree-tests.sh.diff"
  check "the edited file in the worktree exits 0 as written" sh -c "grep -qx 'exit 0' '$FOLDER_D/.sous/scripts/tests.sh'"
  same "the run's copy is the file of the starting commit, unchanged" "$(git -C "$PROJECT" show "$START:.sous/scripts/tests.sh" | cmp -s - "$DIR_D/scripts/.sous/scripts/tests.sh" && echo same || echo differs)" same
  check "the worktree has the failing test the agent wrote" test -f "$FOLDER_D/test_qa_gate.py"
else
  bad "D's handoff script failed; D is $(recorded "$RUN_D"), at $(entered "$RUN_D")"
fi
keep_run "$RUN_D" run-d
sous stop "$RUN_D" >/dev/null 2>&1
note "run D stopped"

# ── Gate 1 and 6: A ─────────────────────────────────────────────────────────────────────────────
gate 1 "the install, the project, and run A on the shipped ticket workflow"
DIR_A=$(run_dir "$RUN_A")
wait_run "$RUN_A" "$WAIT_S"
WAITED_A=$WAITED
WAIT_CODE_A=$WAIT_CODE
printf '%s\n' "$WAITED_A" >"$EVIDENCE/a-wait.json"
keep_run "$RUN_A" run-a
sous status "$RUN_A" --tree >"$EVIDENCE/a-status-tree.txt" 2>&1
sed 's/^/     /' "$EVIDENCE/a-status-tree.txt"
note "A's entries: $(entered "$RUN_A")"
same "A's steps in the root frame, in order" "$(entered "$RUN_A" "")" "plan.1 approve-plan.1 implement.1 review.1 decide.1 implement.2 review.2 decide.2 wrap-up.1 "
same "the workflow A ran is ticket, from the project" "$(jq -r .workflow.name "$DIR_A/run.json")" ticket
same "every agent entry of A but decide's ran on haiku" "$(find "$DIR_A" -name entry.json -not -path '*/steps/decide/*' -exec jq -r 'select(.session != null) | .model' {} \; | sort -u | grep -vc haiku)" 0
same "A's plan puts decide on sonnet at low effort" "$(jq -r '.plan.steps[] | select(.id=="decide") | "\(.settings.model) \(.settings.effort)"' "$DIR_A/run.json")" "sonnet low"
same "each decide entry of A ran on sonnet" "$(find "$DIR_A" -name entry.json -path '*/steps/decide/*' -exec jq -r '.model' {} \; | sed 's/claude-sonnet.*/sonnet/' | sort -u | tr '\n' ',')" "sonnet,"
check "plan.1 saved plan.md, not empty" test -s "$(entry_dir "$RUN_A" plan.1)/out/plan.md"
same "plan.1 handed off to approve-plan" "$(first_event "$RUN_A" '.kind=="handoff" and .entry=="plan.1"' | jq -r .to)" approve-plan
same "the approval: approve-plan.1 approved with the exit approve" "$(first_event "$RUN_A" '.kind=="approved"' | jq -r '"\(.entry) \(.exit)"')" "approve-plan.1 approve"
for n in 1 2; do
  same "implement.$n's handoff script ran and passed" "$(first_event "$RUN_A" ".kind==\"script\" and .phase==\"handoff\" and .entry==\"implement.$n\" and .code==0" | jq -r .command)" .sous/scripts/tests.sh
  same "implement.$n handed off to review" "$(first_event "$RUN_A" ".kind==\"handoff\" and .entry==\"implement.$n\"" | jq -r .to)" review
  r=review.$n
  e_c=$(first_event "$RUN_A" ".kind==\"entered\" and .entry==\"$r/correctness/correctness.1\"" | jq -r .at)
  e_t=$(first_event "$RUN_A" ".kind==\"entered\" and .entry==\"$r/tests/tests.1\"" | jq -r .at)
  h_c=$(first_event "$RUN_A" ".kind==\"handoff\" and .entry==\"$r/correctness/correctness.1\"" | jq -r .at)
  h_t=$(first_event "$RUN_A" ".kind==\"handoff\" and .entry==\"$r/tests/tests.1\"" | jq -r .at)
  note "$r: correctness $e_c to $h_c, tests $e_t to $h_t"
  if [ -n "$e_c" ] && [ -n "$e_t" ] && [ -n "$h_c" ] && [ -n "$h_t" ] && [[ "$e_c" < "$h_t" ]] && [[ "$e_t" < "$h_c" ]]; then
    ok "$r: both branches were at work at once (each entered before the other handed off)"
  else
    bad "$r: both branches were at work at once"
  fi
  f_c=$(jq -r ".branches[\"$r/correctness\"].worktree.folder // empty" "$DIR_A/state.json")
  f_t=$(jq -r ".branches[\"$r/tests\"].worktree.folder // empty" "$DIR_A/state.json")
  note "$r worktrees: $f_c, $f_t; the run's folder: $(jq -r .folder "$DIR_A/run.json")"
  if [ -n "$f_c" ] && [ -n "$f_t" ] && [ "$f_c" != "$f_t" ] && [ "$f_c" != "$(jq -r .folder "$DIR_A/run.json")" ] && [ "$f_t" != "$(jq -r .folder "$DIR_A/run.json")" ]; then
    ok "$r: each branch had its own worktree"
  else
    bad "$r: each branch had its own worktree"
  fi
  for b in correctness tests; do
    s=$(entry_field "$RUN_A" "$r/$b/$b.1" .session)
    file=$(session_file "$s")
    want=$([ "$b" = correctness ] && echo "$f_c" || echo "$f_t")
    same "$r/$b/$b.1's Claude Code session started in its branch's worktree" "$(jq -r 'select(.cwd != null) | .cwd' "$file" 2>/dev/null | head -1)" "$want"
  done
  same "$r handed off to decide with both findings" "$(first_event "$RUN_A" ".kind==\"handoff\" and .entry==\"$r\"" | jq -r '"\(.to) \(.artifacts | sort | join(","))"')" "decide correctness/findings.md,tests/findings.md"
done
same "decide.1 sent the work back to implement" "$(first_event "$RUN_A" '.kind=="handoff" and .entry=="decide.1"' | jq -r .to)" implement
same "decide.1's verdict: ship false, one blocker" "$(jq -c '[.ship, (.blockers|length)]' "$(entry_dir "$RUN_A" decide.1)/out/verdict.json" 2>/dev/null)" "[false,1]"
note "decide.1's blocker: $(jq -r '.blockers[0]' "$(entry_dir "$RUN_A" decide.1)/out/verdict.json" 2>/dev/null)"
same "implement.2 came from decide.1" "$(first_event "$RUN_A" '.kind=="entered" and .entry=="implement.2"' | jq -r .from)" decide.1
has "implement.2's note holds decide.1's whole message" "$(entry_dir "$RUN_A" implement.2)/input.md" "$(cat "$(entry_dir "$RUN_A" decide.1)/message.md" 2>/dev/null)"
s1=$(entry_field "$RUN_A" decide.1 .session)
s2=$(entry_field "$RUN_A" decide.2 .session)
note "decide.1's session $s1, decide.2's session $s2"
if [ -n "$s1" ] && [ -n "$s2" ] && [ "$s1" != "$s2" ]; then ok "decide.2 is a fresh session"; else bad "decide.2 is a fresh session"; fi
same "decide.2 let the work through to wrap-up" "$(first_event "$RUN_A" '.kind=="handoff" and .entry=="decide.2"' | jq -r .to)" wrap-up
same "the nested wrap-up's steps" "$(entered "$RUN_A" wrap-up.1)" "wrap-up.1/last-tests.1 wrap-up.1/summary.1 "
same "wrap-up.1/last-tests.1 is a script step that ran tests.sh and passed" "$(first_event "$RUN_A" '.kind=="script" and .phase=="step" and .entry=="wrap-up.1/last-tests.1"' | jq -r '"\(.command) \(.code)"')" ".sous/scripts/tests.sh 0"
check "wrap-up.1/summary.1 saved summary.md, not empty" test -s "$(entry_dir "$RUN_A" wrap-up.1/summary.1)/out/summary.md"
same "wrap-up.1 handed off to done" "$(first_event "$RUN_A" '.kind=="handoff" and .entry=="wrap-up.1"' | jq -r .to)" done
FOLDER_A=$(jq -r .folder "$DIR_A/run.json")
git -C "$FOLDER_A" log --oneline "$START..HEAD" >"$EVIDENCE/a-branch-log.txt" 2>&1
git -C "$FOLDER_A" diff --stat "$START" >>"$EVIDENCE/a-branch-log.txt" 2>&1
check "A's branch has commits of the change" test -n "$(git -C "$FOLDER_A" log --oneline "$START..HEAD" 2>/dev/null)"
check "A's branch has is_valid in jsonpointer.py" grep -q "def is_valid" "$FOLDER_A/jsonpointer.py"
check "the test decide.1 asked for is on A's branch" grep -q "test_decide_asked_for_this" "$FOLDER_A/tests.py"

# Decision 127: every Claude Code session sous starts runs in bypassPermissions. sous's own
# transcript.jsonl of an entry keeps no system line, and Claude Code's session file keeps no init
# line: it writes the session's permissionMode on its user lines. So for each agent entry of A, the
# check reads the lines of the entry's Claude Code session file that carry a permissionMode, and
# wants at least one, each bypassPermissions.
: >"$EVIDENCE/a-permission-modes.jsonl"
modes_ok=0
modes_all=0
while read -r entry_json; do
  s=$(jq -r '.session // empty' "$entry_json")
  [ -n "$s" ] || continue
  e=${entry_json#"$DIR_A/"}
  e=${e%/entry.json}
  modes_all=$((modes_all + 1))
  file=$(session_file "$s")
  modes=$(jq -c --arg e "$e" --arg s "$s" 'select(.permissionMode != null) | {entry: $e, session: $s, type, permissionMode, timestamp}' "$file" 2>/dev/null)
  printf '%s\n' "$modes" | grep . >>"$EVIDENCE/a-permission-modes.jsonl"
  got=$(jq -r .permissionMode <<<"$modes" 2>/dev/null | sort -u | tr '\n' ' ')
  if [ -n "$modes" ] && [ "$got" = "bypassPermissions " ]; then
    modes_ok=$((modes_ok + 1))
    ok "$e: its session $s runs in bypassPermissions ($(grep -c . <<<"$modes") lines with a permissionMode)"
  else
    bad "$e: its session $s runs in bypassPermissions: got '${got:-no permissionMode}' in ${file:-no session file}"
  fi
done < <(find "$DIR_A" -name entry.json | sort)
note "agent entries of A whose session runs in bypassPermissions: $modes_ok of $modes_all"
[ "$modes_all" -gt 0 ] || bad "A has agent entries with a session"

gate 6 "run A's result arrives with its artifacts"
same "sous wait A exits 0 with the status done" "$WAIT_CODE_A $(jq -r .status <<<"$WAITED_A")" "0 done"
check "the result is there and not empty" test -n "$(jq -r '.result // empty' <<<"$WAITED_A")"
same "the result is wrap-up's last message" "$(jq -r .result <<<"$WAITED_A")" "$(cat "$(entry_dir "$RUN_A" wrap-up.1/summary.1)/message.md" 2>/dev/null)"
sous artifacts "$RUN_A" >"$EVIDENCE/a-artifacts.txt" 2>&1
same "sous artifacts exits 0" "$?" 0
sed 's/^/     /' "$EVIDENCE/a-artifacts.txt"
last_review=$(entered "$RUN_A" "" | tr ' ' '\n' | grep '^review\.' | tail -1)
last_decide=$(entered "$RUN_A" "" | tr ' ' '\n' | grep '^decide\.' | tail -1)
# A run that made no review or decide entry still gets a failed check for each, never an abort.
last_review=${last_review:-review.none}
last_decide=${last_decide:-decide.none}
for pair in "plan.1 plan.md" "$last_review/correctness/correctness.1 findings.md" "$last_review/tests/tests.1 findings.md" "$last_decide verdict.json" "wrap-up.1/summary.1 summary.md"; do
  set -- $pair
  line=$(grep -E "^$(sed 's/[.]/[.]/g' <<<"$1")  $2  [0-9]+ bytes$" "$EVIDENCE/a-artifacts.txt")
  if [ -n "$line" ] && [ "$(awk '{print $3}' <<<"$line")" -gt 0 ]; then ok "sous artifacts lists $1 $2, not empty: $line"; else bad "sous artifacts lists $1 $2, not empty"; fi
  sous artifacts "$RUN_A" "$1" "$2" >"$WORLD/artifact.txt" 2>&1
  code=$?
  if [ $code -eq 0 ] && [ -s "$WORLD/artifact.txt" ]; then ok "sous artifacts $1 $2 prints the file ($(wc -c <"$WORLD/artifact.txt" | tr -d ' ') bytes)"; else bad "sous artifacts $1 $2 prints the file (exit $code)"; fi
done
same "the findings are listed under review/<branch>/findings.md: the handoff of $last_review names them" "$(first_event "$RUN_A" ".kind==\"handoff\" and .entry==\"$last_review\"" | jq -r '.artifacts | sort | join(",")')" "correctness/findings.md,tests/findings.md"
same "the last verdict says ship" "$(sous artifacts "$RUN_A" "$last_decide" verdict.json | jq -c .ship)" true
wait_list=$(jq -r '.artifacts[] | .entry + " " + .file' <<<"$WAITED_A")
note "the artifacts in wait's JSON: $(tr '\n' ',' <<<"$wait_list")"
for pair in "plan.1 plan.md" "$last_review/correctness/correctness.1 findings.md" "$last_review/tests/tests.1 findings.md" "$last_decide verdict.json" "wrap-up.1/summary.1 summary.md"; do
  if grep -qxF "$pair" <<<"$wait_list"; then ok "wait's JSON names the artifact $pair"; else bad "wait's JSON names the artifact $pair"; fi
done

# ── Gate 3, the end of B ────────────────────────────────────────────────────────────────────────
gate 3 "run B is killed in the middle of implement, resumed, and ends done"
wait_run "$RUN_B" "$WAIT_S"
keep_run "$RUN_B" run-b
sous status "$RUN_B" --tree >"$EVIDENCE/b-status-tree.txt" 2>&1
same "B ended done (wait exits 0)" "$WAIT_CODE $(jq -r .status <<<"$WAITED")" "0 done"
same "B entered implement once: the resume went on in the same entry" "$(jq -r '.frames[""].counts.implement' "$DIR_B/state.json")" 1
same "implement kept its session in the run's state" "$(jq -r '.frames[""].sessions.implement.id' "$DIR_B/state.json")" "$session_b"
same "implement.1's entry.json names the same session" "$(entry_field "$RUN_B" implement.1 .session)" "$session_b"
check "the cut turn went on with \"Continue the task.\"" sh -c "jq -r 'select(.role==\"user\") | .text' '$T_B' | grep -q 'Continue the task.'"
note "B's entries: $(entered "$RUN_B")"
events "$RUN_B" | grep -E '"kind":"(status|note)"' >"$EVIDENCE/b-status-events.txt"
sed 's/^/     /' "$EVIDENCE/b-status-events.txt" | cut -c1-220

# ── Gate 4: C ───────────────────────────────────────────────────────────────────────────────────
gate 4 "run C reaches implement's cap"
DIR_C=$(run_dir "$RUN_C")
sous wait "$RUN_C" --timeout "$WAIT_S" >"$EVIDENCE/c-wait.txt" 2>&1
code=$?
sed 's/^/     /' "$EVIDENCE/c-wait.txt"
keep_run "$RUN_C" run-c
same "sous wait C exits 6, blocked" "$code" 6
has "sous wait C says the cap's words" "$EVIDENCE/c-wait.txt" "The step implement was entered 3 times, its cap."
same "C's run.json says blocked" "$(recorded "$RUN_C")" blocked
# The design does not name the entry of the blocked event. Entry 4 is never made, so the event
# names the entry whose exit would have made it: decide.3.
same "the blocked event: decide.3's exit would make implement's fourth entry" "$(first_event "$RUN_C" '.kind=="blocked"' | jq -r '"\(.entry) \(.reason)"')" "decide.3 The step implement was entered 3 times, its cap."
same "no fourth implement entry was made" "$(entered "$RUN_C" | tr ' ' '\n' | grep -c '^implement\.4$' || true)" 0
same "C's root steps: implement three times, sent back by decide each time" "$(entered "$RUN_C" "" | sed 's/review\.[0-9] //g')" "plan.1 approve-plan.1 implement.1 decide.1 implement.2 decide.2 implement.3 decide.3 "
FOLDER_C=$(jq -r .folder "$DIR_C/run.json")
check "C's worktree is still there: $FOLDER_C" test -d "$FOLDER_C/.git" -o -f "$FOLDER_C/.git"
same "the worktree is on C's branch" "$(git -C "$FOLDER_C" rev-parse --abbrev-ref HEAD)" "$(jq -r .branch "$DIR_C/run.json")"
git -C "$FOLDER_C" log --oneline "$START..HEAD" >"$EVIDENCE/c-branch-log.txt" 2>&1

# ── Gate 7: E ───────────────────────────────────────────────────────────────────────────────────
gate 7 "an outside agent drives run E through the MCP server"
for _ in $(seq 1 600); do alive "$PID_E" || break; sleep 2; done
if alive "$PID_E"; then bad "the outside agent ended within 20 minutes after the other runs"; kill "$PID_E"; fi
wait "$PID_E"
same "claude -p exits 0" "$?" 0
[ -s "$WORLD/claude-e.err" ] && { echo "--   claude's stderr:"; sed 's/^/       /' "$WORLD/claude-e.err"; }
same "the session's model is haiku" "$(jq -r 'select(.type=="system" and .subtype=="init") | .model' "$TRANSCRIPT_E" | grep -c haiku)" 1
same "the session has no tool outside sous" "$(jq -r 'select(.type=="system" and .subtype=="init") | .tools[]' "$TRANSCRIPT_E" | grep -vc '^mcp__sous__')" 0
same "the sous server is connected" "$(jq -r 'select(.type=="system" and .subtype=="init") | .mcp_servers[] | "\(.name) \(.status)"' "$TRANSCRIPT_E")" "sous connected"
jq -c 'select(.type=="assistant") | .message.content[] | select(.type=="tool_use") | {name, input}' "$TRANSCRIPT_E" >"$EVIDENCE/e-tool-calls.jsonl"
echo "--   the outside agent's tool calls:"
cut -c1-240 "$EVIDENCE/e-tool-calls.jsonl" | sed 's/^/       /'
names=$(jq -r .name "$EVIDENCE/e-tool-calls.jsonl" | sed 's/mcp__sous__//')
same "the calls, in order, each run of wait_run once" "$(uniq <<<"$names" | tr '\n' ' ')" "start_run wait_run approve_run wait_run read_artifact "
same "no tool call was refused or failed" "$(jq -c 'select(.type=="user") | .message.content[]? | select(.type=="tool_result" and .is_error==true)' "$TRANSCRIPT_E" | grep -c .)" 0
# result_of <tool> [last|first]: the text of a result of that tool's calls.
result_of() {
  local ids id
  ids=$(jq -r --arg name "mcp__sous__$1" 'select(.type=="assistant") | .message.content[] | select(.type=="tool_use" and .name==$name) | .id' "$TRANSCRIPT_E")
  if [ "${2:-last}" = first ]; then id=$(head -1 <<<"$ids"); else id=$(tail -1 <<<"$ids"); fi
  jq -r --arg id "$id" 'select(.type=="user") | .message.content[]? | select(.type=="tool_result" and .tool_use_id==$id) | (.content | if type=="array" then map(.text // "") | join("") else . end)' "$TRANSCRIPT_E"
}
RUN_E=$(result_of start_run | jq -r .id 2>/dev/null)
note "the run start_run gave: $RUN_E"
if [ -n "$RUN_E" ] && [ "$RUN_E" != null ] && [ -d "$(run_dir "$RUN_E")" ]; then
  RUNS+=("$RUN_E")
  DIR_E=$(run_dir "$RUN_E")
  keep_run "$RUN_E" run-e
  same "start_run named the project and the workflow quick" "$(jq -r 'select(.name=="mcp__sous__start_run") | "\(.input.project) \(.input.workflow)"' "$EVIDENCE/e-tool-calls.jsonl" | head -1)" "$PROJECT quick"
  same "run.json: the project and the workflow" "$(jq -r '"\(.projectDir) \(.workflow.name)"' "$DIR_E/run.json")" "$PROJECT quick"
  same "the first wait_run gave the approval that waits" "$(result_of wait_run first | jq -r '"\(.status) \(.waits[0].entry)"')" "waiting approve-plan.1"
  same "approve_run's call: the run and the exit approve" "$(jq -r 'select(.name=="mcp__sous__approve_run") | "\(.input.run) \(.input.exit)"' "$EVIDENCE/e-tool-calls.jsonl" | head -1)" "$RUN_E approve"
  same "events.jsonl of E: approve-plan.1 approved with approve" "$(first_event "$RUN_E" '.kind=="approved"' | jq -r '"\(.entry) \(.exit)"')" "approve-plan.1 approve"
  same "E's steps" "$(entered "$RUN_E")" "plan.1 approve-plan.1 implement.1 "
  same "E ran on haiku" "$(entry_field "$RUN_E" plan.1 .model | grep -c haiku)$(entry_field "$RUN_E" implement.1 .model | grep -c haiku)" 11
  same "E is done in its own run.json" "$(recorded "$RUN_E")" done
  same "the last wait_run gave the status done and the run's result" "$(result_of wait_run | jq -r '"\(.status) \(.result == $r)"' --arg r "$(sous status "$RUN_E" --json | jq -r .result)")" "done true"
  read_result=$(result_of read_artifact)
  printf '%s\n' "$read_result" >"$EVIDENCE/e-read-artifact.txt"
  same "read_artifact gave E's plan.md, byte for byte" "$(printf '%s\n' "$read_result" | cmp -s - "$(entry_dir "$RUN_E" plan.1)/out/plan.md" && echo same || echo differs)" same
  note "the outside agent's reply: $(jq -r 'select(.type=="result") | .result' "$TRANSCRIPT_E" | head -c 600)"
else
  bad "start_run gave a run that exists"
fi

# ── Gate 2: A and B at once ─────────────────────────────────────────────────────────────────────
gate 2 "two runs go at once"
# spans: each agent entry of a run, from its entered event to its handoff, as "<entry> <from> <to>".
overlap() {
  node -e '
const fs = require("fs");
const read = (f) => fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const spans = (f) => {
  const all = read(f);
  return all.filter((e) => e.kind === "entered" && e.stepKind === "agent").flatMap((e) => {
    const h = all.find((x) => x.kind === "handoff" && x.entry === e.entry);
    return h ? [{ entry: e.entry, from: e.at, to: h.at }] : [];
  });
};
const [a, b] = [spans(process.argv[1]), spans(process.argv[2])];
const pairs = [];
for (const x of a) for (const y of b) if (x.from < y.to && y.from < x.to) pairs.push(`A ${x.entry} ${x.from} to ${x.to} | B ${y.entry} ${y.from} to ${y.to}`);
console.log(pairs.join("\n"));
process.exit(pairs.length ? 0 : 1);
' "$DIR_A/events.jsonl" "$DIR_B/events.jsonl"
}
overlap >"$EVIDENCE/a-b-overlap.txt" 2>&1
code=$?
note "agent entries of A and B at work over the same time: $(grep -c . "$EVIDENCE/a-b-overlap.txt") pairs, the first:"
head -3 "$EVIDENCE/a-b-overlap.txt" | sed 's/^/       /'
same "an agent entry of A and one of B were at work at the same time" "$code" 0
spanA="$(events "$RUN_A" | head -1 | jq -r .at) to $(events "$RUN_A" | tail -1 | jq -r .at)"
spanB="$(events "$RUN_B" | head -1 | jq -r .at) to $(events "$RUN_B" | tail -1 | jq -r .at)"
note "A's events span $spanA; B's span $spanB"
same "A and B both ended done" "$(recorded "$RUN_A") $(recorded "$RUN_B")" "done done"

finish
