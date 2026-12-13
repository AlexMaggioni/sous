#!/usr/bin/env bash
# Ticket 11b's probe on real Claude Code (haiku, low effort): it makes the race of gate 3 try 1
# happen on purpose. In that try a helper's result came while the step's turn wrote its last
# text, after its last call. Claude Code took the message in, sous closed the program's input when
# the turn ended, Claude Code ran the message as a turn of its own and cut its handoff call, and
# sous sent the message again as a new turn.
#
# The workflow `probe` has one agent step, `work`. Its first turn runs `bash mark.sh`, which
# writes a marker file, then writes a poem of about 300 words with no more calls, and ends without
# a handoff. When the marker appears, the script waits DELAY seconds and sends
# `sous2 tell <run> work.1 "<a code, and a request to hand it off>"`, so the tell reaches the turn
# while the poem is being written. The agent then hands the code off.
#
# Each run has a world of its own: a temporary SOUS_HOME whose config.json names the real Claude
# Code, a free port (never 4319), haiku at low effort, and a temporary git project. After a run
# the script reads Claude Code's own file of the session (read only) and sous's transcript, and
# counts:
#   - twice: the tell reached the agent in more than one message;
#   - cut:   a call's result holds Claude Code's cancel words ("The user doesn't want to take
#            this action right now");
#   - continue: sous sent the bare "Continue, or call handoff ..." prompt.
# It also prints when the tell went out against the time Claude Code wrote the poem, and where
# the tell first reached the agent, so the log shows the race happened.
#
#   SOUS="node <a build>/packages/cli2/dist/cli.js" LABEL=before bash docs/proof/steps/slice-4/ticket-11b/probe.sh
#   LABEL=after bash docs/proof/steps/slice-4/ticket-11b/probe.sh
#
# SOUS defaults to this checkout's build. RUNS sets the count of runs (10), DELAY the wait after
# the marker in seconds (1). The log is probe-<LABEL>.log beside this file, and probe-<LABEL>/
# keeps each run's session messages, transcript and events.

set -uo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=$(cd "$HERE/../../../../.." && pwd)
SOUS=${SOUS:-"node $ROOT/packages/cli2/dist/cli.js"}
LABEL=${LABEL:-after}
RUNS=${RUNS:-10}
DELAY=${DELAY:-1}
CLAUDE_PATH=${CLAUDE_PATH:-/Users/alexmaggioni/.local/bin/claude}
CANCEL="doesn't want to take this action"
CONTINUE="Continue, or call handoff when this step's work is done."

# The markers of a Claude Code session, which a person's own shell does not have.
for name in CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_CHILD_SESSION \
  CLAUDE_CODE_SESSION_ATTENDED CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_MESSAGING_SOCKET \
  CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_CHILD_NOTES_DIR CLAUDE_CODE_EXECPATH SOUS_HOME \
  SOUS_MEMBER SOUS_RUN_ID SOUS_ENTRY SOUS_NOTIFY_LOG SOUS_BIN NODE_TEST_CONTEXT; do
  unset "$name"
done

EVIDENCE=$HERE/probe-$LABEL
LOG=$HERE/probe-$LABEL.log
rm -rf "$EVIDENCE"
mkdir -p "$EVIDENCE"
exec > >(tee "$LOG") 2>&1

echo "probe-$LABEL, $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo "SOUS=$SOUS"
echo "claude: $("$CLAUDE_PATH" --version 2>/dev/null)"
echo "runs: $RUNS, delay after the marker: ${DELAY}s"

now() { perl -MTime::HiRes=time -e 'printf "%.3f\n", time'; }
free_port() { node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }
alive() { kill -0 "$1" 2>/dev/null; }

WORLD=
SERVER=
RUN=
# Stops the run if it still works, discards it, stops the world's server by its pid and removes the world.
end_world() {
  [ -n "$WORLD" ] || return 0
  if [ -n "$RUN" ] && [ -f "$SOUS_HOME/runs/$RUN/run.json" ]; then
    case "$(sous status "$RUN" --json 2>/dev/null | jq -r .status)" in
    running | waiting | interrupted) sous stop "$RUN" >/dev/null 2>&1 ;;
    esac
    sous discard "$RUN" >/dev/null 2>&1 || echo "--   discard $RUN failed"
  fi
  SERVER=$(jq -r .pid "$SOUS_HOME/server.json" 2>/dev/null || echo "$SERVER")
  if [ -n "$SERVER" ] && [ "$SERVER" != null ] && alive "$SERVER"; then
    kill "$SERVER" 2>/dev/null
    for _ in $(seq 1 50); do alive "$SERVER" || break; sleep 0.1; done
  fi
  rm -rf "$WORLD"
  WORLD=
  RUN=
  SERVER=
}
trap end_world EXIT

sous() { (cd "$PROJECT" && $SOUS "$@"); }

TWICE=0
CUT=0
CONTINUED=0
RACED=0
DONE=0

for i in $(seq 1 "$RUNS"); do
  echo
  echo "== run $i"
  WORLD=$(mktemp -d "${TMPDIR:-/tmp}/sous-t11b-probe.XXXXXX")
  WORLD=$(cd "$WORLD" && pwd -P)
  export SOUS_HOME=$WORLD/home
  PROJECT=$WORLD/project
  PORT=$(free_port)
  while [ "$PORT" = 4319 ]; do PORT=$(free_port); done
  mkdir -p "$SOUS_HOME" "$PROJECT/.sous/workflows"
  cat >"$SOUS_HOME/config.json" <<EOF
{
  "claudePath": "$CLAUDE_PATH",
  "port": $PORT,
  "defaults": { "harness": "claude", "model": "haiku", "effort": "low" }
}
EOF
  MARK=$WORLD/marked
  CODE=PROBE-$RANDOM$RANDOM
  printf 'echo marked >"%s"\necho MARKED\n' "$MARK" >"$PROJECT/mark.sh"
  cat >"$PROJECT/.sous/workflows/probe.yaml" <<'EOF'
name: probe
steps:
  - id: work
    model: haiku
    prompt: |
      Do exactly these steps.
      1. Run the shell command "bash mark.sh" in the foreground.
      2. Then reply with a poem of about 300 words about bread, and end your turn. Make no other tool call in this turn, and do not call handoff in this turn.
      3. Later a message gives you a code. When it comes, call the tool handoff with that code, exactly, as your message.
EOF
  git -C "$PROJECT" init -q -b main
  git -C "$PROJECT" -c user.email=qa@example.com -c user.name="sous qa" add -A
  git -C "$PROJECT" -c user.email=qa@example.com -c user.name="sous qa" -c commit.gpgsign=false commit -q -m probe
  echo "--   world $WORLD, port $PORT, code $CODE"

  RUN=$(sous run probe)
  if [ -z "$RUN" ]; then
    echo "FAIL run $i did not start"
    end_world
    continue
  fi
  SERVER=$(jq -r .pid "$SOUS_HOME/server.json" 2>/dev/null)
  echo "--   run $RUN"

  for _ in $(seq 1 6000); do
    [ -e "$MARK" ] && break
    sleep 0.05
  done
  if [ ! -e "$MARK" ]; then
    echo "FAIL run $i: no marker after 300 seconds"
    end_world
    continue
  fi
  marked=$(now)
  sleep "$DELAY"
  sent=$(now)
  told=$(sous tell "$RUN" work.1 "The code is $CODE. Call the tool handoff now with the message $CODE, exactly." 2>&1)
  echo "--   tell exited $?: $told"
  echo "--   marker seen at $marked, tell sent at $sent"

  waited=$(sous wait "$RUN" --timeout 300 --json 2>/dev/null)
  status=$(jq -r .status <<<"$waited" 2>/dev/null)
  result=$(jq -r '.result // .message // empty' <<<"$waited" 2>/dev/null)
  echo "--   wait: status $status, result $result"
  [ "$status" = done ] && DONE=$((DONE + 1))

  entry=$SOUS_HOME/runs/$RUN/steps/work/1
  session=$(jq -r .session "$entry/entry.json" 2>/dev/null)
  file=$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -name "$session.jsonl" 2>/dev/null | head -1)
  keep=$EVIDENCE/run-$i
  mkdir -p "$keep"
  cp "$entry/transcript.jsonl" "$entry/entry.json" "$keep/" 2>/dev/null
  cp "$SOUS_HOME/runs/$RUN/events.jsonl" "$SOUS_HOME/runs/$RUN/run.json" "$keep/" 2>/dev/null
  if [ -z "$file" ]; then
    echo "FAIL run $i: no Claude Code file for the session '$session'"
    end_world
    continue
  fi
  # The session's messages in short, as gate 3 try 1 kept them: each block's text, call or result.
  jq -c 'select(.type=="user" or .type=="assistant") | {type, timestamp, content: (.message.content | if type=="string" then [{text: .}] else map(
      if .type=="text" then {text} elif .type=="tool_use" then {tool_use: .name, input} elif .type=="tool_result" then {tool_result: .content}
      elif .type=="thinking" then {thinking: true} else {other: .type} end) end)}' "$file" >"$keep/session-messages.jsonl"

  # The checks, from the short file: how many user messages hold the code, how many results hold the cancel words, the bare prompts.
  got=$(jq -r --arg c "$CODE" 'select(.type=="user") | [.content[] | (.text // "")] | join("") | select(contains($c))' "$keep/session-messages.jsonl" | grep -c .)
  cuts=$(jq -r --arg c "$CANCEL" 'select(.type=="user") | .content[] | .tool_result // empty | tostring | select(contains($c))' "$keep/session-messages.jsonl" | grep -c .)
  bare=$(jq -r --arg c "$CONTINUE" 'select(.type=="user") | [.content[] | (.text // "")] | join("") | select(. == $c)' "$keep/session-messages.jsonl" | grep -c .)
  # Where the tell first reached the agent: what came just before it in the session, and when Claude Code wrote the poem.
  where=$(node -e '
    const lines = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const code = process.argv[2], sent = Number(process.argv[3]);
    const textOf = (m) => m.content.map((b) => b.text ?? "").join("");
    const k = lines.findIndex((m) => m.type === "user" && textOf(m).includes(code));
    if (k < 0) { console.log("the tell never reached the agent"); process.exit(0); }
    let before = k - 1;
    while (before >= 0 && lines[before].content.every((b) => b.thinking)) before--;
    const prev = lines[before];
    const kind = !prev ? "nothing" : prev.content.some((b) => b.tool_result !== undefined) ? "a call'"'"'s result" : prev.content.some((b) => b.tool_use) ? "a call" : "the agent'"'"'s text";
    const poem = lines.filter((m) => m.type === "assistant" && m.content.some((b) => (b.text ?? "").length > 400)).at(0);
    const gap = poem ? ((Date.parse(poem.timestamp) / 1000 - sent).toFixed(1) + "s after the tell went out") : "never";
    console.log(`first after ${kind}; Claude Code wrote the poem ${gap}`);' "$keep/session-messages.jsonl" "$CODE" "$sent")
  turns=$(jq -r --arg c "$CODE" 'select(.role=="user" and ((.text // "") | contains($c))) | .turn' "$entry/transcript.jsonl" 2>/dev/null | tr '\n' ' ')
  calls_cc=$(jq -r 'select(.type=="assistant") | .content[] | .tool_use // empty' "$keep/session-messages.jsonl" | grep -c .)
  calls_sous=$(jq -r 'select(.kind=="toolCall") | .toolName' "$entry/transcript.jsonl" 2>/dev/null | grep -c .)
  cuts_sous=$(jq -r --arg c "$CANCEL" 'select(.kind=="toolResult" and (.text | contains($c))) | .text' "$entry/transcript.jsonl" 2>/dev/null | grep -c .)
  echo "--   the tell: $where"
  echo "--   messages with the code: $got; cut calls: $cuts; bare continue prompts: $bare"
  echo "--   sous's transcript: the tell in turn(s) ${turns:-none}; calls $calls_sous, cut $cuts_sous; Claude Code's file has $calls_cc calls"
  [ "$got" -gt 1 ] && TWICE=$((TWICE + 1))
  [ "$cuts" -gt 0 ] && CUT=$((CUT + 1))
  [ "$bare" -gt 0 ] && CONTINUED=$((CONTINUED + 1))
  case "$where" in *"agent's text"*) RACED=$((RACED + 1)) ;; esac
  end_world
done

echo
echo "probe-$LABEL: $RUNS runs, $DONE done"
echo "runs where the tell reached the agent after the turn's last text: $RACED"
echo "runs where a message went twice: $TWICE"
echo "runs where a call was cut: $CUT"
echo "runs with a bare continue prompt: $CONTINUED"
