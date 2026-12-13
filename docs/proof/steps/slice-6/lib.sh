#!/usr/bin/env bash
# Shared helpers of scenario.sh, slice 5's lib.sh (copied from slice 4's) with the switch's names, for one script that
# proves seven gates with several runs at once: each check counts toward the gate set by `gate`,
# and the helpers take the run they read. scenario.sh sources this file after it set MACHINE.
#
# It gives the script a world: a temporary folder with a SOUS_HOME whose config.json names the real
# Claude Code, a free port of its own (never 4318 or 4319) and haiku at low effort as the user's defaults.
# HOME and CLAUDE_CONFIG_DIR stay as they are. At the end it stops and discards every run the script
# started, stops each server it saw by its process id, and removes the world. KEEP_WORLD=1 keeps it.
#
# The checks print "ok" or "FAIL" with what they checked. `finish` prints one result line per gate
# and exits 1 when a check failed. The output goes to scenario-<machine>.log beside the script, and
# the files that prove the gates go into scenario-<machine>/.

set -uo pipefail

PROOF_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
if [ -z "${CLAUDE_PATH:-}" ]; then
  if [ -x /Users/alexmaggioni/.local/bin/claude ]; then CLAUDE_PATH=/Users/alexmaggioni/.local/bin/claude; else CLAUDE_PATH=$(command -v claude); fi
fi

# The markers of a Claude Code session, which a person's own shell does not have. CLAUDE_EFFORT
# would change a session's effort.
for name in CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_CHILD_SESSION \
  CLAUDE_CODE_SESSION_ATTENDED CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_MESSAGING_SOCKET \
  CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_CHILD_NOTES_DIR CLAUDE_CODE_EXECPATH SOUS_HOME \
  SOUS_MEMBER SOUS_RUN_ID SOUS_ENTRY SOUS_NOTIFY_LOG SOUS_BIN NODE_TEST_CONTEXT; do
  unset "$name"
done

# SUFFIX names a later try, such as -try-2, so its log and files sit beside the first try's.
NAME=scenario-$MACHINE${SUFFIX:-}
EVIDENCE=$PROOF_DIR/$NAME
LOG=$PROOF_DIR/$NAME.log
rm -rf "$EVIDENCE"
mkdir -p "$EVIDENCE"
exec > >(tee "$LOG") 2>&1

echo "$NAME, $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo "machine: $(uname -srm)"
echo "node $(node --version), $(git --version), $(python3 --version 2>&1)"
echo "claude: $CLAUDE_PATH, $("$CLAUDE_PATH" --version 2>/dev/null)"

# The gate each check counts toward, and the counts by gate (1 to 7).
CUR=0
CHECKS=0
FAILS=0
GATE_CHECKS=(0 0 0 0 0 0 0 0)
GATE_FAILS=(0 0 0 0 0 0 0 0)
GATE_NOTE=("" "" "" "" "" "" "" "")
gate() {
  CUR=$1
  echo
  echo "== gate $1: $2"
}
count() {
  CHECKS=$((CHECKS + 1))
  GATE_CHECKS[$CUR]=$((GATE_CHECKS[$CUR] + 1))
}
ok() {
  count
  echo "ok   $*"
}
bad() {
  count
  FAILS=$((FAILS + 1))
  GATE_FAILS[$CUR]=$((GATE_FAILS[$CUR] + 1))
  echo "FAIL $*"
}
# check "<what>" <command...>: ok when the command exits 0.
check() {
  local what=$1
  shift
  if "$@" >/dev/null 2>&1; then ok "$what"; else bad "$what"; fi
}
# same "<what>" <got> <want>
same() {
  if [ "$2" = "$3" ]; then ok "$1: $2"; else bad "$1: got '$2', want '$3'"; fi
}
# holds <file> <fixed text>: exits 0 when the file holds the whole text, its line breaks included.
holds() { node -e 'const fs=require("fs");try{process.exit(fs.readFileSync(process.argv[1],"utf8").includes(process.argv[2])?0:1)}catch{process.exit(2)}' "$1" "$2"; }
has() {
  if holds "$2" "$3"; then ok "$1"; else bad "$1: $2 lacks '$3'"; fi
}
lacks() {
  if holds "$2" "$3"; then bad "$1: $2 holds '$3'"; else ok "$1"; fi
}
note() { echo "--   $*"; }
now_ms() { node -e 'console.log(Date.now())'; }

# A port nothing listens on now, from the system, never 4318 or 4319.
free_port() { node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }

WORLD=$(mktemp -d "${TMPDIR:-/tmp}/sous-qa6-$NAME.XXXXXX")
WORLD=$(cd "$WORLD" && pwd -P)
export SOUS_HOME=$WORLD/home
PROJECT=$WORLD/project
PORT=$(free_port)
while [ "$PORT" = 4318 ] || [ "$PORT" = 4319 ]; do PORT=$(free_port); done
mkdir -p "$SOUS_HOME"
cat >"$SOUS_HOME/config.json" <<EOF
{
  "claudePath": "$CLAUDE_PATH",
  "port": $PORT,
  "defaults": { "harness": "claude", "model": "haiku", "effort": "low" }
}
EOF
echo "world: $WORLD"
echo "SOUS_HOME: $SOUS_HOME"
echo "port: $PORT"
echo "HOME: $HOME, CLAUDE_CONFIG_DIR: ${CLAUDE_CONFIG_DIR:-unset}"

# sous, run in the project folder.
sous() { (cd "$PROJECT" && $SOUS "$@"); }

# The pid, url and token of the home's server, from server.json, and every pid seen, to stop at the end.
SERVERS=()
server_field() { jq -r ".$1" "$SOUS_HOME/server.json" 2>/dev/null; }
server_pid() {
  local pid
  pid=$(server_field pid)
  if [ -n "$pid" ] && [ "$pid" != null ]; then SERVERS+=("$pid"); fi
  echo "$pid"
}
alive() { kill -0 "$1" 2>/dev/null; }

RUNS=()
run_dir() { echo "$SOUS_HOME/runs/$1"; }
events() { cat "$SOUS_HOME/runs/$1/events.jsonl" 2>/dev/null; }

WAITED=
WAIT_CODE=
# wait_run <id> <timeout>: waits for the run with --json, keeps what it printed in WAITED and its exit code in WAIT_CODE.
wait_run() {
  WAITED=$(sous wait "$1" --timeout "$2" --json)
  WAIT_CODE=$?
  echo "--   wait $1 exited $WAIT_CODE, status $(jq -r .status <<<"$WAITED" 2>/dev/null)"
}

# The run's status as the server shows it, and as its own run.json records it.
shown() { sous status "$1" --json | jq -r .status; }
recorded() { jq -r .status "$SOUS_HOME/runs/$1/run.json" 2>/dev/null; }

# entry_dir <run> <entry path>: the folder of an entry in the run's folder (7.1). Each part
# <step>.<n> is steps/<step>/<n>, a part ~<name> is helpers/<name>, and any other part is a branch.
entry_dir() {
  local dir=$SOUS_HOME/runs/$1 part
  local IFS=/
  for part in $2; do
    case "$part" in
    "~"*) dir=$dir/helpers/${part#\~} ;;
    *.[0-9]*) dir=$dir/steps/${part%.*}/${part##*.} ;;
    *) dir=$dir/branches/$part ;;
    esac
  done
  echo "$dir"
}
# entry_field <run> <entry path> <jq filter>: a field of the entry's entry.json.
entry_field() { jq -r "$3" "$(entry_dir "$1" "$2")/entry.json" 2>/dev/null; }
# session_file <session id>: Claude Code's own file of the session.
session_file() { find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -name "$1.jsonl" 2>/dev/null | head -1; }
# entered <run> [frame]: the entries of the run's entered events, in order, on one line; with a frame, those of that frame only.
entered() {
  if [ $# -gt 1 ]; then
    events "$1" | jq -r --arg f "$2" 'select(.kind=="entered" and .frame==$f) | .entry' | tr '\n' ' '
  else
    events "$1" | jq -r 'select(.kind=="entered") | .entry' | tr '\n' ' '
  fi
}
# first_event <run> <jq condition>: the first event of the run that meets it, on one line.
first_event() { events "$1" | jq -c "select($2)" | head -1; }
# poll <seconds> <command...>: runs the command every 2 seconds until it exits 0, for at most that long.
poll() {
  local most=$1 waited=0
  shift
  until "$@" >/dev/null 2>&1; do
    [ "$waited" -ge "$most" ] && return 1
    sleep 2
    waited=$((waited + 2))
  done
}

# The pids of a process's children, and theirs.
tree_of() {
  local p
  for p in $(pgrep -P "$1"); do
    echo "$p"
    tree_of "$p"
  done
}

# keep_run <run> <name>: copies run.json, state.json, events.jsonl, every entry's small files and
# the artifacts in each entry's out/, at every depth of frames, into the evidence folder.
keep_run() {
  local from=$SOUS_HOME/runs/$1 dir=$EVIDENCE/$2
  mkdir -p "$dir"
  cp "$from/run.json" "$from/state.json" "$from/events.jsonl" "$dir/" 2>/dev/null
  (cd "$from" && find steps helpers branches scripts -type f \( -name entry.json -o -name input.md -o -name message.md -o -name scripts.jsonl -o -name transcript.jsonl -o -path '*/out/*' -o -path 'scripts/*' \) 2>/dev/null) |
    while read -r file; do
      mkdir -p "$dir/$(dirname "$file")"
      cp "$from/$file" "$dir/$file"
    done
  echo "--   kept the files of $1 in $NAME/$2"
}

# Stops every server this script saw, by its process id, and waits for each to end.
stop_servers() {
  local pid
  server_pid >/dev/null
  for pid in ${SERVERS[@]+"${SERVERS[@]}"}; do
    if alive "$pid"; then
      kill "$pid" 2>/dev/null
      for _ in $(seq 1 50); do alive "$pid" || break; sleep 0.1; done
    fi
  done
}

# Other processes this script started, by pid, to stop at the end.
STARTED=()
cleanup() {
  local id status pid
  for pid in ${STARTED[@]+"${STARTED[@]}"}; do alive "$pid" && kill "$pid" 2>/dev/null; done
  for id in ${RUNS[@]+"${RUNS[@]}"}; do
    [ -f "$SOUS_HOME/runs/$id/run.json" ] || continue
    status=$(sous status "$id" --json 2>/dev/null | jq -r .status)
    case "$status" in
    running | waiting | interrupted) sous stop "$id" >/dev/null 2>&1 ;;
    esac
    if [ "${KEEP_WORLD:-}" != 1 ]; then sous discard "$id" >/dev/null 2>&1 || echo "--   discard $id failed"; fi
  done
  stop_servers
  if [ "${KEEP_WORLD:-}" = 1 ]; then echo "--   kept the world $WORLD"; else rm -rf "$WORLD"; fi
}

# finish: one result line per gate, then the total. A gate with no check did not run.
finish() {
  local n
  echo
  for n in 1 2 3 4 5 6 7; do
    if [ "${GATE_CHECKS[$n]}" -eq 0 ]; then
      echo "gate $n: not run${GATE_NOTE[$n]:+, ${GATE_NOTE[$n]}}"
    elif [ "${GATE_FAILS[$n]}" -eq 0 ]; then
      echo "gate $n passed: ${GATE_CHECKS[$n]} checks"
    else
      echo "gate $n FAILED: ${GATE_FAILS[$n]} of ${GATE_CHECKS[$n]} checks failed"
    fi
  done
  echo
  if [ "$FAILS" -eq 0 ]; then
    echo "$NAME passed: $CHECKS checks"
    exit 0
  fi
  echo "$NAME FAILED: $FAILS of $CHECKS checks failed"
  exit 1
}
