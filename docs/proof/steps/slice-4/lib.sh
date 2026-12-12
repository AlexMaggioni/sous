#!/usr/bin/env bash
# Shared by the gate scripts of slice 4, copied from slice 3's lib.sh so each slice's scripts rerun
# alone, with what nesting needs added: the folder of an entry by its path, an entry's transcript
# and the worker's processes. A gate script sets GATE and SOUS at its top, then sources this file.
# It gives the script a world: a temporary SOUS_HOME whose config.json names the real Claude Code,
# a free port of its own (never 4319) and haiku at low effort as the user's defaults, and a
# temporary git project. It removes both at the end, after it stopped and discarded every run the
# script started and stopped each server it saw, by its process id. KEEP_WORLD=1 keeps the world.
#
# The checks print "ok" or "FAIL" with what they checked. `finish` prints the count and exits 1
# when a check failed. Each script writes its output to gate-<m>.log beside it, and copies the
# files that prove the gate into gate-<m>/.

set -uo pipefail

PROOF_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
CLAUDE_PATH=${CLAUDE_PATH:-/Users/alexmaggioni/.local/bin/claude}
# How long `wait` waits, in seconds. The machine is loaded by other work.
WAIT_S=${WAIT_S:-900}
EFFORT=low

# The markers of a Claude Code session, which a person's own shell does not have. CLAUDE_EFFORT
# would change a session's effort.
for name in CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_CHILD_SESSION \
  CLAUDE_CODE_SESSION_ATTENDED CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_MESSAGING_SOCKET \
  CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_CHILD_NOTES_DIR CLAUDE_CODE_EXECPATH SOUS_HOME \
  SOUS_MEMBER SOUS_RUN_ID SOUS_ENTRY SOUS_NOTIFY_LOG SOUS_BIN NODE_TEST_CONTEXT; do
  unset "$name"
done

# SUFFIX names a later pass, such as -pass-2, so its log and files sit beside the first pass's.
NAME=${NAME:-gate-$GATE}${SUFFIX:-}
EVIDENCE=$PROOF_DIR/$NAME
LOG=$PROOF_DIR/$NAME.log
rm -rf "$EVIDENCE"
mkdir -p "$EVIDENCE"
exec > >(tee "$LOG") 2>&1

echo "$NAME, $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo "SOUS=$SOUS"
echo "claude: $("$CLAUDE_PATH" --version 2>/dev/null)"

CHECKS=0
FAILS=0
ok() {
  CHECKS=$((CHECKS + 1))
  echo "ok   $*"
}
bad() {
  CHECKS=$((CHECKS + 1))
  FAILS=$((FAILS + 1))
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
# (grep -F would take each line of a text with line breaks as a pattern of its own, and match any.)
holds() { node -e 'const fs=require("fs");try{process.exit(fs.readFileSync(process.argv[1],"utf8").includes(process.argv[2])?0:1)}catch{process.exit(2)}' "$1" "$2"; }
# has "<what>" <file> <fixed text>: ok when the file holds the text.
has() {
  if holds "$2" "$3"; then ok "$1"; else bad "$1: $2 lacks '$3'"; fi
}
lacks() {
  if holds "$2" "$3"; then bad "$1: $2 holds '$3'"; else ok "$1"; fi
}
note() { echo "--   $*"; }

# A port nothing listens on now, from the system.
free_port() { node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }

WORLD=$(mktemp -d "${TMPDIR:-/tmp}/sous-qa4-$NAME.XXXXXX")
WORLD=$(cd "$WORLD" && pwd -P)
export SOUS_HOME=$WORLD/home
PROJECT=$WORLD/project
PORT=$(free_port)
while [ "$PORT" = 4319 ]; do PORT=$(free_port); done
mkdir -p "$SOUS_HOME" "$PROJECT/.sous/workflows" "$PROJECT/.sous/agents" "$PROJECT/.sous/scripts"
cat >"$SOUS_HOME/config.json" <<EOF
{
  "claudePath": "$CLAUDE_PATH",
  "port": $PORT,
  "defaults": { "harness": "claude", "model": "haiku", "effort": "$EFFORT" }
}
EOF
git -C "$PROJECT" init -q -b main
git -C "$PROJECT" config user.email qa@example.com
git -C "$PROJECT" config user.name "sous qa"
git -C "$PROJECT" config commit.gpgsign false
git -C "$PROJECT" config tag.gpgsign false
echo "world: $WORLD"
echo "port: $PORT"

# Commits everything in the project.
commit_project() {
  git -C "$PROJECT" add -A
  git -C "$PROJECT" commit -q --no-gpg-sign -m "${1:-qa}"
}

# sous2, run in the project folder.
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
# api <method> <path> [curl args...]: calls the API with the token, prints the body, and the status on the last line.
api() {
  local method=$1 path=$2
  shift 2
  curl -s -X "$method" -H "authorization: Bearer $(server_field token)" -w '\n%{http_code}' "$@" "$(server_field url)/api/v1$path"
}

RUNS=()
RUN=
RUN_DIR=
# start_run <run args...>: starts a run in the project and sets RUN and RUN_DIR.
start_run() {
  RUN=$(sous run "$@")
  local code=$?
  if [ $code -ne 0 ] || [ -z "$RUN" ]; then
    bad "run $* started (exit $code)"
    return 1
  fi
  RUNS+=("$RUN")
  RUN_DIR=$SOUS_HOME/runs/$RUN
  server_pid >/dev/null
  echo "--   run $RUN: $*"
}

WAITED=
WAIT_CODE=
# wait_run <id> [timeout]: waits for the run with --json, keeps what it printed in WAITED and its exit code in WAIT_CODE.
wait_run() {
  WAITED=$(sous wait "$1" --timeout "${2:-$WAIT_S}" --json)
  WAIT_CODE=$?
  echo "--   wait $1 exited $WAIT_CODE, status $(jq -r .status <<<"$WAITED" 2>/dev/null)"
}

# The run's status as the server shows it, and as its own run.json records it.
shown() { sous status "$1" --json | jq -r .status; }
recorded() { jq -r .status "$SOUS_HOME/runs/$1/run.json" 2>/dev/null; }

# entry_dir <entry path> [run]: the folder of an entry in the run's folder (7.1). Each part
# <step>.<n> is steps/<step>/<n>, a part ~<name> is helpers/<name>, and any other part is a branch.
entry_dir() {
  local dir=$SOUS_HOME/runs/${2:-$RUN} part
  local IFS=/
  for part in $1; do
    case "$part" in
    "~"*) dir=$dir/helpers/${part#\~} ;;
    *.[0-9]*) dir=$dir/steps/${part%.*}/${part##*.} ;;
    *) dir=$dir/branches/$part ;;
    esac
  done
  echo "$dir"
}
# entry_field <entry path> <jq filter>: a field of the entry's entry.json.
entry_field() { jq -r "$2" "$(entry_dir "$1")/entry.json" 2>/dev/null; }
# transcript <entry path>: the entry's transcript lines.
transcript() { cat "$(entry_dir "$1")/transcript.jsonl" 2>/dev/null; }
# told <entry path>: the text of each message the entry's Claude Code session got, from Claude Code's
# own file of the session, with its blocks joined, one message after a line "---". sous's
# transcript keeps only the last block of a message that starts a turn, so a note before it is read here.
told() {
  local session file
  session=$(entry_field "$1" .session)
  file=$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -name "$session.jsonl" 2>/dev/null | head -1)
  [ -n "$session" ] && [ -n "$file" ] || return 1
  jq -r 'select(.type=="user") | .message.content | if type=="string" then . else (map(.text // empty) | join("")) end | select(. != "") | "---\n" + .' "$file"
}
# entered: the entries of the run's entered events, in order, one line.
entered() { jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | tr '\n' ' '; }

# The pids of a process's children, and theirs.
tree_of() {
  local p
  for p in $(pgrep -P "$1"); do
    echo "$p"
    tree_of "$p"
  done
}

# keep <source> <name>: copies a file of the run into the evidence folder.
keep() {
  if [ -e "$1" ]; then cp -R "$1" "$EVIDENCE/$2"; else echo "--   (no $1 to keep)"; fi
}

# keep_run <prefix> [run]: copies run.json, state.json, events.jsonl, every entry's small files and
# the artifacts in each entry's out/, at every depth of frames.
keep_run() {
  local prefix=$1 dir=$EVIDENCE/$1 from=$SOUS_HOME/runs/${2:-$RUN}
  mkdir -p "$dir"
  cp "$from/run.json" "$from/state.json" "$from/events.jsonl" "$dir/" 2>/dev/null
  (cd "$from" && find steps helpers -type f \( -name entry.json -o -name input.md -o -name message.md -o -name scripts.jsonl -o -name transcript.jsonl -o -path '*/out/*' \) 2>/dev/null) |
    while read -r file; do
      mkdir -p "$dir/$(dirname "$file")"
      cp "$from/$file" "$dir/$file"
    done
  echo "--   kept the files of ${2:-$RUN} in $NAME/$prefix"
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

cleanup() {
  local id status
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
trap cleanup EXIT

finish() {
  echo
  if [ "$FAILS" -eq 0 ]; then
    echo "$NAME passed: $CHECKS checks"
    exit 0
  fi
  echo "$NAME FAILED: $FAILS of $CHECKS checks failed"
  exit 1
}
