#!/usr/bin/env bash
# Shared by the gate scripts of slice 2, copied from slice 1's lib.sh so each slice's scripts rerun
# alone. A gate script sets GATE and SOUS at its top, then sources this file. SOUS is the sous2
# command, since slice 3 deleted the dev command (design 14). It gives the script a world: a
# temporary SOUS_HOME whose config.json names the real Claude Code and Codex and a free port for the
# world's own server, and a temporary git project. It removes both at the end, after it stopped and
# discarded every run the script started and stopped that server by the process id in its
# server.json. KEEP_WORLD=1 keeps the world for a look.
#
# The checks print "ok" or "FAIL" with what they checked. `finish` prints the count and exits 1
# when a check failed. Each script writes its output to gate-<m>.log beside it, and copies the
# files that prove the gate into gate-<m>/.

set -uo pipefail

PROOF_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
CLAUDE_PATH=${CLAUDE_PATH:-/Users/alexmaggioni/.local/bin/claude}
CODEX_PATH=${CODEX_PATH:-/opt/homebrew/bin/codex}
# How long `wait` waits, in seconds. The machine is loaded by other work.
WAIT_S=${WAIT_S:-900}
# The smallest models the owner allows: Claude Code haiku at low, Codex gpt-6-luna at low.
LUNA=gpt-6-luna
EFFORT=low

# The markers of a Claude Code session, which a person's own shell does not have. CLAUDE_EFFORT
# would change a session's effort.
for name in CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_CHILD_SESSION \
  CLAUDE_CODE_SESSION_ATTENDED CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_MESSAGING_SOCKET \
  CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_CHILD_NOTES_DIR CLAUDE_CODE_EXECPATH SOUS_HOME \
  SOUS_MEMBER SOUS_RUN_ID SOUS_ENTRY NODE_TEST_CONTEXT; do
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

# The model of a harness: haiku on Claude Code, gpt-6-luna on Codex.
model_of() { if [ "$1" = codex ]; then echo "$LUNA"; else echo haiku; fi; }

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
# has "<what>" <file> <fixed text>: ok when the file holds the text.
has() {
  if grep -qF -- "$3" "$2" 2>/dev/null; then ok "$1"; else bad "$1: $2 lacks '$3'"; fi
}
lacks() {
  if grep -qF -- "$3" "$2" 2>/dev/null; then bad "$1: $2 holds '$3'"; else ok "$1"; fi
}
note() { echo "--   $*"; }

WORLD=$(mktemp -d "${TMPDIR:-/tmp}/sous-qa2-$NAME.XXXXXX")
WORLD=$(cd "$WORLD" && pwd -P)
export SOUS_HOME=$WORLD/home
PROJECT=$WORLD/project
mkdir -p "$SOUS_HOME" "$PROJECT/.sous/workflows" "$PROJECT/.sous/agents" "$PROJECT/.sous/scripts"
# The port of this world's server: PORT, else a free one. Never 4319, sous2's default, which other
# work on this machine uses. sous2 starts its server on the port of config.json.
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT=${PORT:-$(free_port)}
while [ "$PORT" = 4319 ]; do PORT=$(free_port); done
# write_config [<defaults as JSON>]: the home's config.json, with the programs, the port and, when
# given, the user's layer of defaults.
write_config() {
  printf '{\n  "claudePath": "%s",\n  "codexPath": "%s",\n  "port": %s%s\n}\n' "$CLAUDE_PATH" "$CODEX_PATH" "$PORT" "${1:+,
  \"defaults\": $1}" >"$SOUS_HOME/config.json"
}
write_config
# The server writes each notification to this file and sends none to the desktop (design 9.4).
export SOUS_NOTIFY_LOG=$WORLD/notifications.jsonl
git -C "$PROJECT" init -q -b main
git -C "$PROJECT" config user.email qa@example.com
git -C "$PROJECT" config user.name "sous qa"
git -C "$PROJECT" config commit.gpgsign false
git -C "$PROJECT" config tag.gpgsign false
echo "world: $WORLD, port $PORT"

# Commits everything in the project.
commit_project() {
  git -C "$PROJECT" add -A
  git -C "$PROJECT" commit -q --no-gpg-sign -m "${1:-qa}"
}

# sous2, run in the project folder. Its first call starts the world's server in the background.
sous() { (cd "$PROJECT" && $SOUS "$@"); }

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
  echo "--   run $RUN: $*"
}

WAITED=
WAIT_CODE=
# wait_run <id>: waits for the run with --json, keeps what it printed in WAITED and its exit code in WAIT_CODE.
wait_run() {
  WAITED=$(sous wait "$1" --timeout "$WAIT_S" --json)
  WAIT_CODE=$?
  echo "--   wait $1 exited $WAIT_CODE, status $(jq -r .status <<<"$WAITED" 2>/dev/null)"
}

# The run's status as `status --json` shows it.
shown() { sous status "$1" --json | jq -r .status; }

# entry_json <entry dir> <jq filter>
entry_field() { jq -r "$2" "$RUN_DIR/steps/$1/entry.json" 2>/dev/null; }

# keep <source> <name>: copies a file of the run into the evidence folder.
keep() {
  if [ -e "$1" ]; then cp -R "$1" "$EVIDENCE/$2"; else echo "--   (no $1 to keep)"; fi
}

# keep_run <prefix>: copies run.json, state.json, events.jsonl, every entry's small files and the
# artifacts in each entry's out/.
keep_run() {
  local prefix=$1 dir=$EVIDENCE/$1
  mkdir -p "$dir"
  cp "$RUN_DIR/run.json" "$RUN_DIR/state.json" "$RUN_DIR/events.jsonl" "$dir/" 2>/dev/null
  (cd "$RUN_DIR" && find steps helpers -type f \( -name entry.json -o -name input.md -o -name message.md -o -name scripts.jsonl -o -name transcript.jsonl -o -path '*/out/*' \) 2>/dev/null) |
    while read -r file; do
      mkdir -p "$dir/$(dirname "$file")"
      cp "$RUN_DIR/$file" "$dir/$file"
    done
  [ -d "$RUN_DIR/scripts" ] && cp -R "$RUN_DIR/scripts" "$dir/scripts"
  echo "--   kept the files of $RUN in $NAME/$prefix"
}

# The transcript lines of an entry, by its folder under steps/.
transcript() { cat "$RUN_DIR/steps/$1/transcript.jsonl" 2>/dev/null; }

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
  stop_server
  [ -s "$SOUS_NOTIFY_LOG" ] && cp "$SOUS_NOTIFY_LOG" "$EVIDENCE/notifications.jsonl"
  if [ "${KEEP_WORLD:-}" = 1 ]; then echo "--   kept the world $WORLD"; else rm -rf "$WORLD"; fi
}
# Stops the server this script started, by the process id in the home's server.json: SIGTERM, then
# SIGKILL when it still lives after 10 seconds.
stop_server() {
  local pid url
  pid=$(jq -r '.pid // empty' "$SOUS_HOME/server.json" 2>/dev/null)
  url=$(jq -r '.url // empty' "$SOUS_HOME/server.json" 2>/dev/null)
  [ -n "$pid" ] || return 0
  kill "$pid" 2>/dev/null
  for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
  if kill -0 "$pid" 2>/dev/null; then
    kill -9 "$pid" 2>/dev/null
    echo "--   the server $pid at $url did not end on SIGTERM, so it got SIGKILL"
  else
    echo "--   stopped the server $pid at $url"
  fi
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
