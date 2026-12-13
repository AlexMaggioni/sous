#!/usr/bin/env bash
# Takes the README's six screenshots of the page on a real run of the built sous of this checkout,
# and writes them into docs/assets (OUT names another folder).
#
#   pnpm build
#   bash docs/proof/steps/screenshots/take.sh <world folder>
#
# The world folder must be new or empty, and outside the repository. It gets the run's sous home
# (SOUS_HOME), a copy of the textkit example as the project (its code and tests, with no .sous
# folder and no mail), and a bin folder whose sous runs packages/cli/dist/cli.js. The script runs
# `sous init` in the project, starts `sous serve` on a free port above 4400 (never 4318 or 4319),
# and starts the shipped ticket workflow on one small ticket. Every agent step runs on Claude Code
# haiku at low effort, except decide, on sonnet at low effort. HOME and CLAUDE_CONFIG_DIR stay as
# they are, since Claude Code's login lives there, so Claude Code writes each agent's session files
# into that config folder, under projects/. CLAUDE_PATH names the claude program, else the PATH's.
# The script needs jq.
#
# The moments: home-* while the plan's approval waits, then `sous approve` with a note; run-* once
# both review branches have started; step-* once the run has ended, with the implement step's
# panel open. The run's page at its end goes into <world>/at-end too, to compare. A question of a
# step gets a reply that tells it to decide by itself. A run that ends other than done fails the
# script, before the step shots. At the end the script stops the server it started and prints the
# run's status. The world stays, with the run in it: delete the folder when you are done with it.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd -P)
REPO=$(cd "$HERE/../../../.." && pwd -P)
WORLD=${1:?usage: take.sh <world folder, new or empty>}
OUT=${OUT:-$REPO/docs/assets}
CLAUDE_PATH=${CLAUDE_PATH:-$(command -v claude)}
command -v jq >/dev/null || { echo "take.sh needs jq." >&2 && exit 1; }

# The markers of a Claude Code session, which would change the agents' sessions when this script
# runs from one. A SOUS_HOME of the caller must not leak into the run's.
for name in CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_CHILD_SESSION \
  CLAUDE_CODE_SESSION_ATTENDED CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_MESSAGING_SOCKET \
  CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_CHILD_NOTES_DIR CLAUDE_CODE_EXECPATH SOUS_HOME \
  SOUS_MEMBER SOUS_RUN_ID SOUS_ENTRY SOUS_NOTIFY_LOG SOUS_BIN NODE_TEST_CONTEXT; do
  unset "$name"
done

[ -f "$REPO/packages/cli/dist/cli.js" ] && [ -f "$REPO/packages/view/dist/index.html" ] || {
  echo "sous is not built. Run pnpm build first." >&2
  exit 1
}

# The real path of a folder that need not exist yet: its nearest folder that exists, with its links
# resolved, then the rest of the path. REPO is a real path too, so a link cannot hide the repository.
real_path() {
  local path=$1 rest=
  case "$path" in /*) ;; *) path=$PWD/$path ;; esac
  while [ ! -d "$path" ]; do
    rest=/$(basename "$path")$rest
    path=$(dirname "$path")
  done
  echo "$(cd "$path" && pwd -P)$rest"
}
WORLD=$(real_path "$WORLD")
case "$WORLD/" in "$REPO"/*) echo "The world folder must be outside the repository." >&2 && exit 1 ;; esac
if [ -e "$WORLD" ] && [ -n "$(ls -A "$WORLD")" ]; then
  echo "$WORLD is not empty." >&2
  exit 1
fi
mkdir -p "$WORLD"

export SOUS_HOME=$WORLD/home
PROJECT=$WORLD/textkit
mkdir -p "$SOUS_HOME" "$WORLD/bin"
printf '#!/bin/sh\nexec node %q "$@"\n' "$REPO/packages/cli/dist/cli.js" >"$WORLD/bin/sous"
chmod +x "$WORLD/bin/sous"
# The built sous comes first on the PATH, so an agent's own sous call runs it too.
export PATH="$WORLD/bin:$PATH"
sous() { (cd "$PROJECT" && "$WORLD/bin/sous" "$@"); }

# A free port above 4400 from the system, never 4318 or 4319.
free_port() { node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }
PORT=${PORT:-$(free_port)}
while [ "$PORT" -le 4400 ] || [ "$PORT" = 4318 ] || [ "$PORT" = 4319 ]; do PORT=$(free_port); done
cat >"$SOUS_HOME/config.json" <<EOF
{
  "claudePath": "$CLAUDE_PATH",
  "port": $PORT,
  "notifications": false,
  "defaults": { "harness": "claude", "model": "haiku", "effort": "low" }
}
EOF
echo "world: $WORLD"
echo "SOUS_HOME: $SOUS_HOME"
echo "port: $PORT"
echo "claude: $CLAUDE_PATH, $("$CLAUDE_PATH" --version 2>/dev/null)"

# The server, in the background, stopped by its pid at the end. It starts first, as sous init and
# sous check call it, and a command that finds none starts one of its own.
SERVER_PID=
RUN=
on_exit() {
  local code=$?
  if [ -n "$RUN" ]; then
    case "$(sous status "$RUN" --json 2>/dev/null | jq -r .status)" in
    running | waiting | interrupted) sous stop "$RUN" >/dev/null 2>&1 || true ;;
    esac
  fi
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID"
    for _ in $(seq 1 50); do kill -0 "$SERVER_PID" 2>/dev/null || break; sleep 0.1; done
    if kill -0 "$SERVER_PID" 2>/dev/null; then
      echo "The server $SERVER_PID still runs 5 seconds after it was told to stop. Stop it with kill $SERVER_PID." >&2
    else
      echo "stopped the server $SERVER_PID"
    fi
  fi
  exit "$code"
}
trap on_exit EXIT
(cd "$WORLD" && exec "$WORLD/bin/sous" serve --port "$PORT" --no-open) >"$WORLD/server.log" 2>&1 &
SERVER_PID=$!
URL=http://127.0.0.1:$PORT
for _ in $(seq 1 100); do
  [ "$(jq -r .url "$SOUS_HOME/server.json" 2>/dev/null)" = "$URL" ] && break
  sleep 0.1
done
[ "$(jq -r .pid "$SOUS_HOME/server.json" 2>/dev/null)" = "$SERVER_PID" ] || {
  echo "The server did not start. Its log:" >&2
  cat "$WORLD/server.log" >&2
  exit 1
}
echo "server: $URL, pid $SERVER_PID"

# The project: textkit's code and tests, in a git repository of its own. The author is a name with
# no address, so no screenshot can show one.
mkdir -p "$PROJECT"
cp -R "$REPO/examples/textkit/package.json" "$REPO/examples/textkit/src" "$REPO/examples/textkit/test" "$PROJECT/"
git -C "$PROJECT" init -q -b main
git -C "$PROJECT" config user.name textkit
git -C "$PROJECT" config user.email textkit
git -C "$PROJECT" config commit.gpgsign false
git -C "$PROJECT" config tag.gpgsign false
git -C "$PROJECT" add -A
git -C "$PROJECT" commit -q -m "textkit"
sous init
git -C "$PROJECT" add -A .sous
git -C "$PROJECT" commit -q -m "Add sous"
sous check ticket

TICKET='wordCount counts an empty text as one word

wordCount("") in src/textkit.js returns 1. It should return 0. A text of only spaces, such as "   ",
should also return 0, and leading or trailing spaces should not count as words: wordCount("  a b ")
is 2.'
RUN=$(sous run ticket --ticket "$TICKET" --set model=haiku --set effort=low --set decide.model=sonnet)
echo "run: $RUN"

# wait_for: waits until the run waits for the person or ends. A question gets a reply that
# tells the step to decide by itself, and the wait goes on. Prints the last answer of sous wait.
wait_for() {
  local waited code
  while :; do
    code=0
    waited=$(sous wait "$RUN" --timeout 600 --json) || code=$?
    case "$code" in
    5) continue ;;
    3)
      if [ "$(jq -r '.waits[0].kind' <<<"$waited")" = question ]; then
        sous tell "$RUN" "$(jq -r '.waits[0].entry' <<<"$waited")" "Nobody can answer now. Decide by yourself, and say what you chose in your handoff message." >/dev/null
        continue
      fi
      ;;
    esac
    echo "$waited"
    return
  done
}

# shoot <shot> <out folder> [<run id>]: takes a shot in both themes. A shot that fails lets the run
# go on, so the others are still taken, and the script exits 1 at the end.
FAILED=0
shoot() { node "$HERE/shoot.mjs" "$URL" "$@" || { echo "The shot $1 failed." >&2 && FAILED=1; }; }

WAITED=$(wait_for)
[ "$(jq -r '.waits[0].entry' <<<"$WAITED")" = approve-plan.1 ] || {
  echo "The run does not wait for the plan's approval: $(jq -c '{status, waits}' <<<"$WAITED")" >&2
  exit 1
}
shoot home "$OUT"
sous approve "$RUN" --note "Approved. Keep the change to wordCount and its tests."

# both_reviews: both review branches of the run's first review have started.
both_reviews() {
  [ "$(jq -r 'select(.kind=="entered") | .entry' "$SOUS_HOME/runs/$RUN/events.jsonl" | grep -cE '^review\.1/(correctness|tests)/')" -ge 2 ]
}
until both_reviews; do
  case "$(sous status "$RUN" --json | jq -r .status)" in
  running) sleep 1 ;;
  waiting) wait_for >/dev/null ;;
  *) echo "The run ended before its review: $(sous status "$RUN")" >&2 && exit 1 ;;
  esac
done
sleep 3
shoot run "$OUT" "$RUN"

WAITED=$(wait_for)
STATUS=$(jq -r .status <<<"$WAITED")
if [ "$STATUS" != done ]; then
  echo "The run is $STATUS, not done, so its shots in $OUT must not be committed. Its status:" >&2
  sous status "$RUN" >&2 || true
  exit 1
fi
echo "the run ended: $STATUS"
shoot step "$OUT" "$RUN"
shoot run "$WORLD/at-end" "$RUN"
sous status "$RUN"
exit "$FAILED"
