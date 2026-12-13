#!/usr/bin/env bash
# Triggers design 14, gates 1 and 7 with the clock as the source (slice 1 QA of PLAN.md).
#
# Gate 1: a matching delivery starts one run, from the latest commit of the remote's default
# branch. The proof checks the run's startCommit against the remote's trunk.
# Gate 7: the delivery log gives, for each delivery the proof caused, the trigger it matched and
# what happened. The proof checks a line for every delivery.
#
# The world is a fresh temporary folder: a HOME and a SOUS_HOME of its own, no token, a server on a
# free port (never 4318 or 4319), a local bare repository whose default branch is trunk, and a
# project folder cloned from it, one commit behind trunk. The project's clock trigger `* * * * *`
# runs a workflow of one script step that saves event.json and `git rev-parse HEAD` as outputs.
#
# The script turns the trigger on, waits for the next minute (75 s at most) and for the run, then
# fires the trigger by hand, tests it, turns it off and waits through one more minute. It stops the
# server and removes the world on exit, even when a check fails. It exits 1 when a check fails.
#
#   bash docs/proof/triggers/slice-1/gate-1-clock.sh
#
# CODE is the repository whose built packages/cli/dist/cli.js runs, by default the one this file is
# in. PORT is the server's port, by default a free one. KEEP_WORLD=1 keeps the world for a look.

set -uo pipefail

PROOF_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
CODE=${CODE:-$(cd "$PROOF_DIR/../../../.." && pwd)}
SOUS_JS=$CODE/packages/cli/dist/cli.js
NAME=gate-1-clock${SUFFIX:-}
EVIDENCE=$PROOF_DIR/$NAME
LOG=$PROOF_DIR/$NAME.log
TRIGGER=tick

# The markers of an agent session and anything that would point sous elsewhere or give it a token.
for name in CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_CHILD_SESSION \
  CLAUDE_CODE_SESSION_ATTENDED CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_MESSAGING_SOCKET \
  CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_CHILD_NOTES_DIR CLAUDE_CODE_EXECPATH CLAUDE_CODE_OAUTH_TOKEN \
  ANTHROPIC_API_KEY OPENAI_API_KEY CODEX_HOME SOUS_HOME SOUS_MEMBER SOUS_RUN_ID SOUS_ENTRY SOUS_BIN \
  NODE_TEST_CONTEXT GIT_DIR GIT_WORK_TREE; do
  unset "$name"
done

rm -rf "$EVIDENCE"
mkdir -p "$EVIDENCE"
exec > >(tee "$LOG") 2>&1

echo "$NAME, $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo "sous: node $SOUS_JS"

CHECKS=0
FAILS=0
ok() { CHECKS=$((CHECKS + 1)); echo "PASS $*"; }
bad() { CHECKS=$((CHECKS + 1)); FAILS=$((FAILS + 1)); echo "FAIL $*"; }
same() { if [ "$2" = "$3" ]; then ok "$1: $2"; else bad "$1: got '$2', want '$3'"; fi; }
differ() { if [ "$2" != "$3" ]; then ok "$1: '$2' is not '$3'"; else bad "$1: both are '$2'"; fi; }
note() { echo "--   $*"; }

if [ ! -f "$SOUS_JS" ]; then
  bad "the built cli is at $SOUS_JS (run pnpm build)"
  exit 1
fi

WORLD=$(mktemp -d "${TMPDIR:-/tmp}/sous-triggers-$NAME.XXXXXX")
WORLD=$(cd "$WORLD" && pwd -P)
export HOME=$WORLD/user
export SOUS_HOME=$WORLD/sous-home
export SOUS_NOTIFY_LOG=$WORLD/notifications.jsonl
export GIT_CONFIG_NOSYSTEM=1
mkdir -p "$HOME" "$SOUS_HOME"
git config --global user.email qa@example.com
git config --global user.name "sous qa"
git config --global commit.gpgsign false
git config --global tag.gpgsign false
git config --global init.defaultBranch trunk

free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT=${PORT:-$(free_port)}
while [ "$PORT" = 4318 ] || [ "$PORT" = 4319 ]; do PORT=$(free_port); done
printf '{\n  "port": %s\n}\n' "$PORT" >"$SOUS_HOME/config.json"
echo "world: $WORLD, port $PORT"

SERVER_PID=
cleanup() {
  local pid
  pid=$(jq -r '.pid // empty' "$SOUS_HOME/server.json" 2>/dev/null)
  for one in $SERVER_PID $pid; do
    kill -0 "$one" 2>/dev/null || continue
    kill "$one" 2>/dev/null
    for _ in $(seq 1 20); do kill -0 "$one" 2>/dev/null || break; sleep 0.5; done
    kill -0 "$one" 2>/dev/null && kill -9 "$one" 2>/dev/null
    echo "--   stopped the server $one on port $PORT"
  done
  [ -f "$SOUS_HOME/server.log" ] && cp "$SOUS_HOME/server.log" "$EVIDENCE/server.log"
  [ -f "$SOUS_HOME/triggers/log.jsonl" ] && cp "$SOUS_HOME/triggers/log.jsonl" "$EVIDENCE/delivery-log.jsonl"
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

PROJECT=$WORLD/project
BARE=$WORLD/remote.git
SEED=$WORLD/seed

# The remote: a bare repository whose default branch is trunk.
git init -q --bare -b trunk "$BARE"
git clone -q "$BARE" "$SEED" 2>/dev/null
mkdir -p "$SEED/.sous/workflows"
cat >"$SEED/.sous/workflows/clock-check.yaml" <<'EOF'
name: clock-check
description: Saves the delivery the run was started with and the commit it runs on.
steps:
  - id: record
    run: |
      cp "$SOUS_ATTACHED/event.json" "$SOUS_OUT/event.json"
      git rev-parse HEAD > "$SOUS_OUT/head.txt"
      echo "event: $(cat "$SOUS_ATTACHED/event.json")"
      echo "head: $(git rev-parse HEAD)"
    outputs:
      event.json: The delivery, as the run received it.
      head.txt: The commit at HEAD in the step's folder.
EOF
cat >"$SEED/.sous/triggers.yaml" <<EOF
triggers:
  $TRIGGER:
    clock: "* * * * *"
    workflow: clock-check
EOF
echo one >"$SEED/notes.txt"
git -C "$SEED" add -A
git -C "$SEED" commit -q -m "the workflow and the clock trigger"
git -C "$SEED" push -q origin trunk 2>/dev/null
# The project is a clone at this first commit.
git clone -q "$BARE" "$PROJECT" 2>/dev/null
# Then trunk gets one commit more, which the project folder has not fetched.
echo two >>"$SEED/notes.txt"
git -C "$SEED" commit -q -am "one commit ahead of the project"
git -C "$SEED" push -q origin trunk 2>/dev/null

TRUNK=$(git -C "$BARE" rev-parse trunk)
PROJECT_HEAD=$(git -C "$PROJECT" rev-parse HEAD)
note "remote $BARE, default branch $(git -C "$BARE" symbolic-ref --short HEAD), trunk at $TRUNK"
note "project $PROJECT at $PROJECT_HEAD, its origin/trunk at $(git -C "$PROJECT" rev-parse origin/trunk)"
same "the remote's default branch" "$(git -C "$BARE" symbolic-ref --short HEAD)" trunk
same "the project's origin" "$(git -C "$PROJECT" remote get-url origin)" "$BARE"
same "the project is one commit behind trunk" "$(git -C "$BARE" rev-parse trunk~1)" "$PROJECT_HEAD"
cp "$SEED/.sous/workflows/clock-check.yaml" "$SEED/.sous/triggers.yaml" "$EVIDENCE/"

HASH=$(node -e 'console.log(require("crypto").createHash("sha256").update(require("fs").realpathSync(process.argv[1])).digest("hex").slice(0,8))' "$PROJECT")
TAG="$HASH#$TRIGGER"

sous() { (cd "$PROJECT" && node "$SOUS_JS" "$@"); }

# The server, in the background, as `sous serve` runs it.
(cd "$PROJECT" && exec node "$SOUS_JS" serve --port "$PORT" --no-open >"$WORLD/serve.out" 2>&1) &
SERVER_PID=$!
for _ in $(seq 1 60); do
  [ -s "$SOUS_HOME/server.json" ] && curl -sf -H "Authorization: Bearer $(jq -r .token "$SOUS_HOME/server.json")" "$(jq -r .url "$SOUS_HOME/server.json")/api/v1/health" >/dev/null && break
  sleep 0.5
done
URL=$(jq -r .url "$SOUS_HOME/server.json" 2>/dev/null)
TOKEN=$(jq -r .token "$SOUS_HOME/server.json" 2>/dev/null)
note "sous serve, process $SERVER_PID, at $URL"
same "the server answers on its own port" "$URL" "http://127.0.0.1:$PORT"
api() { curl -sf -H "Authorization: Bearer $TOKEN" "$URL/api/v1/$1"; }
# The ids of the runs that carry the trigger's tag, through GET /runs?tag=.
tagged_runs() { api "runs?tag=$(node -e 'console.log(encodeURIComponent(process.argv[1]))' "sous.trigger=$TAG")" | jq -r '.[].id' | sort; }
log_json() { sous trigger log "$TRIGGER" --json; }

echo
echo "== sous trigger list"
sous trigger list
echo
echo "== sous trigger on $TRIGGER"
sous trigger on "$TRIGGER"
code=$?
same "trigger on exit code" "$code" 0
ON_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
note "turned on at $ON_AT"
same "runs of the trigger right after on" "$(tagged_runs | wc -l | tr -d ' ')" 0

echo
echo "== the next minute (75 s at most)"
LINE=
for _ in $(seq 1 75); do
  LINE=$(log_json | jq -c 'map(select(.outcome != "problem")) | first // empty')
  [ -n "$LINE" ] && break
  sleep 1
done
note "first log line: $LINE"
if [ -z "$LINE" ]; then
  bad "the clock delivered within 75 s of on"
  finish
fi
RUN=$(jq -r '.run // empty' <<<"$LINE")
DELIVERY=$(jq -r '.delivery // empty' <<<"$LINE")
MINUTE=${DELIVERY#"$TRIGGER@"}
note "delivery $DELIVERY, run $RUN"

echo "== sous wait $RUN"
WAITED=$(sous wait "$RUN" --timeout 60 --json)
code=$?
echo "$WAITED" | jq -c '{id, status, result, reason}'
same "gate 1: the clock's run ends done (wait exit code)" "$code" 0
RUN_JSON=$SOUS_HOME/runs/$RUN/run.json
cp "$RUN_JSON" "$EVIDENCE/clock-run.json" 2>/dev/null
sous status "$RUN" --json >"$EVIDENCE/clock-run-status.json"

echo
echo "== gate 1 checks"
same "gate 1: the delivery's outcome" "$(jq -r .outcome <<<"$LINE")" started
same "gate 1: the delivery's trigger" "$(jq -r .trigger <<<"$LINE")" "$TRIGGER"
same "gate 1: runs of the trigger after the minute" "$(tagged_runs | tr '\n' ' ' | sed 's/ $//')" "$RUN"
START=$(jq -r '.startCommit // empty' "$RUN_JSON")
same "gate 1: the run's startCommit is trunk of the remote" "$START" "$TRUNK"
differ "gate 1: the run's startCommit is not the project folder's HEAD" "$START" "$PROJECT_HEAD"
same "gate 1: the project folder's HEAD did not move" "$(git -C "$PROJECT" rev-parse HEAD)" "$PROJECT_HEAD"
note "the run's from: $(jq -c '.from' "$RUN_JSON"), handsOff: $(jq -c '.handsOff' "$RUN_JSON")"
OUT=$(find "$SOUS_HOME" "$WORLD" -path "*$RUN*" -name head.txt 2>/dev/null | head -1)
EVENT=$(dirname "$OUT")/event.json
note "the step's outputs: $(dirname "$OUT")"
cp "$OUT" "$EVIDENCE/clock-head.txt" 2>/dev/null
cp "$EVENT" "$EVIDENCE/clock-event.json" 2>/dev/null
same "gate 1: the step saw trunk at HEAD" "$(cat "$OUT" 2>/dev/null)" "$TRUNK"
same "gate 1: event.json kind" "$(jq -r .kind "$EVENT" 2>/dev/null)" tick
same "gate 1: event.json source" "$(jq -r .source "$EVENT" 2>/dev/null)" clock
same "gate 1: event.json id" "$(jq -r .id "$EVENT" 2>/dev/null)" "$DELIVERY"
if [[ "$MINUTE" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:00\.000Z$ ]]; then ok "gate 1: the id is <trigger>@<minute in ISO>: $DELIVERY"; else bad "gate 1: the id is <trigger>@<minute in ISO>: $DELIVERY"; fi
same "gate 1: event.json at is that minute" "$(jq -r .at "$EVENT" 2>/dev/null)" "$MINUTE"
same "gate 1: event.json has no item" "$(jq -r '.item // "none"' "$EVENT" 2>/dev/null)" none
if [[ "$MINUTE" > "$ON_AT" ]]; then ok "gate 1: the minute $MINUTE is after on at $ON_AT"; else bad "gate 1: the minute $MINUTE is after on at $ON_AT"; fi
same "gate 1: tag sous.trigger" "$(jq -r '.tags["sous.trigger"]' "$RUN_JSON")" "$TAG"
same "gate 1: tag sous.delivery" "$(jq -r '.tags["sous.delivery"]' "$RUN_JSON")" "$DELIVERY"
same "gate 1: no tag sous.item for a tick" "$(jq -r '.tags["sous.item"] // "none"' "$RUN_JSON")" none
same "gate 1: the run's title is the trigger's name (sous status --json)" "$(jq -r .title "$EVIDENCE/clock-run-status.json")" "$TRIGGER"
same "gate 1: the run's tags as the API shows them" "$(jq -c .tags "$EVIDENCE/clock-run-status.json")" "{\"sous.trigger\":\"$TAG\",\"sous.delivery\":\"$DELIVERY\"}"

echo
echo "== gate 7: the log of the clock's delivery"
log_json >"$EVIDENCE/log-after-clock.json"
same "gate 7: lines for the clock's delivery" "$(jq --arg d "$DELIVERY" '[.[] | select(.delivery == $d)] | length' "$EVIDENCE/log-after-clock.json")" 1
same "gate 7: that line's trigger, outcome and run" "$(jq -r --arg d "$DELIVERY" '.[] | select(.delivery == $d) | "\(.trigger) \(.outcome) \(.run)"' "$EVIDENCE/log-after-clock.json")" "$TRIGGER started $RUN"
same "gate 7: that line's status now" "$(jq -r --arg d "$DELIVERY" '.[] | select(.delivery == $d) | .status' "$EVIDENCE/log-after-clock.json")" done
echo "-- sous trigger log"
sous trigger log "$TRIGGER" | tee "$EVIDENCE/log-plain-after-clock.txt"
if grep -E "  $TRIGGER  $DELIVERY  started  run $RUN  done\$" "$EVIDENCE/log-plain-after-clock.txt" >/dev/null; then
  ok "gate 7: the plain log shows the delivery, started, the run and done"
else
  bad "gate 7: the plain log shows '$TRIGGER  $DELIVERY  started  run $RUN  done'"
fi

echo
echo "== sous trigger test $TRIGGER"
BEFORE_RUNS=$(tagged_runs | wc -l | tr -d ' ')
BEFORE_LINES=$(log_json | jq length)
sous trigger test "$TRIGGER" | tee "$EVIDENCE/test.txt"
code=${PIPESTATUS[0]}
same "test exit code" "$code" 0
sleep 3
same "gate 7: a test starts no run" "$(tagged_runs | wc -l | tr -d ' ')" "$BEFORE_RUNS"
same "gate 7: a test adds no log line" "$(log_json | jq length)" "$BEFORE_LINES"
same "a test starts nothing: run folders" "$(ls "$SOUS_HOME/runs" | wc -l | tr -d ' ')" 1

echo
echo "== sous trigger fire $TRIGGER"
FIRED=$(sous trigger fire "$TRIGGER")
code=$?
echo "$FIRED"
same "fire exit code" "$code" 0
FIRE_RUN=$(sed -nE 's/.*  run ([^ :]+).*/\1/p' <<<"$FIRED" | head -1)
note "fire started run $FIRE_RUN"
differ "gate 7: the fire's run is a second run" "$FIRE_RUN" "$RUN"
WAITED2=$(sous wait "$FIRE_RUN" --timeout 60 --json)
code=$?
echo "$WAITED2" | jq -c '{id, status, result, reason}'
same "the fire's run ends done (wait exit code)" "$code" 0
cp "$SOUS_HOME/runs/$FIRE_RUN/run.json" "$EVIDENCE/fire-run.json" 2>/dev/null
FIRE_DELIVERY=$(jq -r '.tags["sous.delivery"]' "$SOUS_HOME/runs/$FIRE_RUN/run.json")
note "the fire's delivery $FIRE_DELIVERY"
differ "gate 7: the fire's delivery has its own id" "$FIRE_DELIVERY" "$DELIVERY"
same "the fire's run starts from trunk too" "$(jq -r '.startCommit // empty' "$SOUS_HOME/runs/$FIRE_RUN/run.json")" "$TRUNK"
log_json >"$EVIDENCE/log-after-fire.json"
same "gate 7: lines for the fire's delivery" "$(jq --arg d "$FIRE_DELIVERY" '[.[] | select(.delivery == $d)] | length' "$EVIDENCE/log-after-fire.json")" 1
same "gate 7: the fire's line: trigger, outcome, run, status" "$(jq -r --arg d "$FIRE_DELIVERY" '.[] | select(.delivery == $d) | "\(.trigger) \(.outcome) \(.run) \(.status)"' "$EVIDENCE/log-after-fire.json")" "$TRIGGER started $FIRE_RUN done"
same "runs of the trigger after the fire" "$(tagged_runs | wc -l | tr -d ' ')" 2

echo
echo "== sous trigger off $TRIGGER, then the next minute"
sous trigger off "$TRIGGER"
code=$?
same "trigger off exit code" "$code" 0
OFF_LINES=$(log_json | jq length)
NOW_S=$(date +%S)
NOW_S=${NOW_S#0}
WAIT_OFF=$((60 - NOW_S + 5))
note "off at $(date -u +%Y-%m-%dT%H:%M:%SZ); waiting $WAIT_OFF s, past the next minute"
sleep "$WAIT_OFF"
note "now $(date -u +%Y-%m-%dT%H:%M:%SZ)"
same "gate 7: a trigger turned off fires nothing in the next minute: log lines" "$(log_json | jq length)" "$OFF_LINES"
same "a trigger turned off fires nothing in the next minute: runs" "$(tagged_runs | wc -l | tr -d ' ')" 2
same "gate 1: one run of the clock's minute, at the end" "$(api "runs?tag=$(node -e 'console.log(encodeURIComponent(process.argv[1]))' "sous.delivery=$DELIVERY")" | jq -r '.[].id')" "$RUN"

echo
echo "== the delivery log at the end"
sous trigger log | tee "$EVIDENCE/log-plain-end.txt"
log_json >"$EVIDENCE/log-end.json"
# Every delivery the proof caused: the clock's minute and the fire. A test and an off cause none.
same "gate 7: the log names exactly the proof's deliveries" "$(jq -r '[.[] | select(.outcome != "problem") | .delivery] | join(" ")' "$EVIDENCE/log-end.json")" "$DELIVERY $FIRE_DELIVERY"
same "gate 7: no problem lines" "$(jq '[.[] | select(.outcome == "problem" or .outcome == "error")] | length' "$EVIDENCE/log-end.json")" 0

finish
