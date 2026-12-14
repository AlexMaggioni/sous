#!/usr/bin/env bash
# Slice 4 QA, work items and reports: gates 2, 3, 6 and 7 of triggers design 14, and gate 5 for the
# stand-in, on the running product, with the stand-in connector (design 6.6) as the source.
#
# Gate 2. The run receives event.json, and its report target receives started, then finished with
#         the result link.
# Gate 3. A run that reaches an approval step gives the waiting report and a desktop notification.
# Gate 5. (stand-in only) A label added by an account whose name ends in [bot] starts nothing, and
#         the log says why.
# Gate 6. After the server stops and starts again, a poll picks up what arrived meanwhile, once.
# Gate 7. The delivery log gives, for each delivery the proof made, the trigger it matched and what
#         happened. The proof checks a line for every delivery.
#
# The world is a fresh temporary folder: a HOME and a sous home of their own, no token of Claude
# Code, Codex or Anthropic, SOUS_NOTIFY_LOG in the world so notifications are JSON lines and none
# shows on the screen, a server on a free port (never 4318 or 4319), a local bare remote whose
# default branch is trunk and a project cloned from it (design 4.5). The stand-in's ticket service
# runs on a free port with a token that is new on each run, kept in the sous home's secrets.env as
# STAND_IN_TOKEN.
#
# Two triggers poll the service every 10s, the least design 3.1 allows:
#   quick  on `kind: labeled` and `fields.label: go`, workflow quick, report to the source with
#          `link: pr_url`. quick has one script step that copies $SOUS_ATTACHED/event.json into the
#          world and saves pr-url.txt, which the workflow's `results` names pr_url. When the world's
#          hold folder has a file named after the ticket, the step waits for the same name in the
#          release folder, 120 seconds at most.
#   gated  on `kind: labeled` and `fields.label: gate`, workflow gated: an approval, then a script.
#
# Gate 6 stops the server with `sous serve --stop` while a run of quick holds, releases it while
# the server is down, and labels tickets then. Design 7 says a run that began at once writes no
# running event, so its start answer gives the started report, while the run works. The held run's
# ticket has started before the stop, and after the restart gets only done, once.
#
# Every run of the proof gets its started report a few seconds after it starts and before it ends
# (design 7). The runs of quick that the proof starts with a person's label hold until released, so
# the script sees started on the ticket while the run still works. For every run it also measures
# the time from the run's createdAt to the started comment's time, and checks it against
# START_BAR_MS (5000 by default), and checks the comment came before the run's endedAt.
#
# Each service event is a delivery to both triggers, so gate 7 expects one log line per trigger
# and event, with the outcome that event must get: bot for a [bot] account (the stand-in reports as
# sous[bot]), filtered when `when` does not hold, else started.
#
# Each check prints PASS or FAIL with its tag: the gate it serves, the design section of a check
# beside the gates' words, or setup. A failed check makes the script exit 1. Every wait is bounded.
# A trap stops the server and the service by their process ids, stops any process the script
# started that is left, and removes the world, also when a check fails. KEEP_WORLD=1 keeps it.
#
#   bash docs/proof/triggers/slice-4/gate-2-3-6-standin.sh
#
# CODE names the checkout to run (default: this repository's root), PORT the server's port (default:
# a free one). The output goes to gate-2-3-6-standin.log beside the script, or
# gate-2-3-6-standin$SUFFIX.log when SUFFIX is set, such as SUFFIX=-pass-2, and the evidence files
# to the folder of the same name.

set -uo pipefail

PROOF_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=${CODE:-$(cd "$PROOF_DIR/../../../.." && pwd)}
SOUS_JS=$ROOT/packages/cli/dist/cli.js
STAND_IN=$ROOT/test/connectors/stand-in
NAME=gate-2-3-6-standin${SUFFIX:-}
LOG=$PROOF_DIR/$NAME.log
EVIDENCE=$PROOF_DIR/$NAME
rm -rf "$EVIDENCE"
mkdir -p "$EVIDENCE"
exec > >(tee "$LOG") 2>&1

echo "$NAME, $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo "code: $ROOT ($(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null))"
if [ ! -f "$SOUS_JS" ]; then
  echo "FAIL [setup] the built command $SOUS_JS is missing. Run pnpm install && pnpm build."
  exit 1
fi

# The markers of an agent session and every token, so nothing reaches a real account.
for name in CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_CHILD_SESSION \
  CLAUDE_CODE_SESSION_ATTENDED CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_MESSAGING_SOCKET \
  CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_CHILD_NOTES_DIR CLAUDE_CODE_EXECPATH CLAUDE_CONFIG_DIR \
  CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN OPENAI_API_KEY CODEX_HOME \
  SOUS_HOME SOUS_MEMBER SOUS_RUN_ID SOUS_ENTRY SOUS_BIN NODE_TEST_CONTEXT GIT_DIR GIT_WORK_TREE \
  STAND_IN_TOKEN STAND_IN_WEBHOOK_SECRET; do
  unset "$name"
done

CHECKS=0
FAILS=0
FAILED_TAGS=""
pass() {
  CHECKS=$((CHECKS + 1))
  echo "PASS [$1] $2"
}
fail() {
  CHECKS=$((CHECKS + 1))
  FAILS=$((FAILS + 1))
  case " $FAILED_TAGS " in *" $1 "*) ;; *) FAILED_TAGS="$FAILED_TAGS $1" ;; esac
  echo "FAIL [$1] $2"
}
# same <tag> <what> <got> <want>
same() {
  if [ "$3" = "$4" ]; then pass "$1" "$2: $3"; else fail "$1" "$2: got '$3', want '$4'"; fi
}
note() { echo "--   $*"; }

finish() {
  echo
  if [ "$FAILS" -eq 0 ]; then
    echo "$NAME passed: $CHECKS checks"
    exit 0
  fi
  echo "$NAME FAILED: $FAILS of $CHECKS checks failed, in:$FAILED_TAGS"
  exit 1
}

WORLD=$(mktemp -d "${TMPDIR:-/tmp}/sous-qa4-standin.XXXXXX")
WORLD=$(cd "$WORLD" && pwd -P)
export HOME=$WORLD/user
export SOUS_HOME=$WORLD/sous-home
export SOUS_NOTIFY_LOG=$WORLD/notifications.jsonl
export XDG_CONFIG_HOME=$HOME/.config XDG_DATA_HOME=$HOME/.local/share XDG_CACHE_HOME=$HOME/.cache
export GIT_CONFIG_NOSYSTEM=1
PROJECT=$WORLD/project
SEEN=$WORLD/seen
HOLD=$WORLD/hold
RELEASE=$WORLD/release
ANSWERS=$WORLD/answers.txt
mkdir -p "$HOME" "$SOUS_HOME" "$SEEN" "$HOLD" "$RELEASE"
: >"$ANSWERS"
: >"$SOUS_NOTIFY_LOG"

SERVER_PID=
SERVICE_PID=
ALL_PIDS=""

# Stops the server this script started, by its process id.
stop_server_pid() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null
    for _ in $(seq 1 20); do kill -0 "$SERVER_PID" 2>/dev/null || break; sleep 0.5; done
    kill -0 "$SERVER_PID" 2>/dev/null && kill -9 "$SERVER_PID" 2>/dev/null
    echo "--   stopped the server $SERVER_PID"
  fi
  SERVER_PID=
}

# The process ids this script started or its runs hold: the servers, the service and the workers.
started_pids() {
  local f
  echo "$ALL_PIDS"
  for f in "$SOUS_HOME"/runs/*/run.json; do
    [ -f "$f" ] && jq -r '.pid // empty' "$f" 2>/dev/null
  done
}

# The processes this script started that still live: by the ids it saw, any process whose command
# line names the world (new on each run), and any call of the stand-in connector of this checkout.
left_pids() {
  local pid
  for pid in $(started_pids | sort -u); do kill -0 "$pid" 2>/dev/null && echo "$pid"; done
  ps -axo pid=,command= | grep -F -e "$WORLD" -e "$STAND_IN/connector.mjs" | grep -v -e "grep -F" | awk '{print $1}'
}

cleanup() {
  local code=$? left="" pid
  trap - EXIT
  stop_server_pid
  # A server a command started by itself is named in server.json.
  SERVER_PID=$(jq -r '.pid // empty' "$SOUS_HOME/server.json" 2>/dev/null)
  stop_server_pid
  if [ -n "$SERVICE_PID" ] && kill -0 "$SERVICE_PID" 2>/dev/null; then
    kill "$SERVICE_PID" 2>/dev/null
    for _ in $(seq 1 10); do kill -0 "$SERVICE_PID" 2>/dev/null || break; sleep 0.5; done
    echo "--   stopped the ticket service $SERVICE_PID"
  fi
  for pid in $(left_pids | sort -u); do
    [ "$pid" = "$$" ] && continue
    kill -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null
    left="$left $pid"
  done
  [ -n "$left" ] && echo "--   stopped processes left at the end:$left"
  sleep 1
  left=$(left_pids | sort -u | grep -v "^$$\$" | tr '\n' ' ')
  if [ -z "$left" ]; then echo "--   no process the script started is left"; else echo "--   processes still alive at the end: $left"; fi
  if [ "${KEEP_WORLD:-}" = 1 ]; then echo "--   kept the world in $WORLD"; else rm -rf "$WORLD"; fi
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }

git config --global user.email qa@example.com
git config --global user.name "sous qa"
git config --global commit.gpgsign false
git config --global init.defaultBranch trunk

PORT=${PORT:-$(free_port)}
while [ "$PORT" = 4318 ] || [ "$PORT" = 4319 ]; do PORT=$(free_port); done
printf '{\n  "port": %s\n}\n' "$PORT" >"$SOUS_HOME/config.json"
echo "world: $WORLD, server port $PORT"

########################################################################################
# The ticket service.

SERVICE_TOKEN=standin-$(openssl rand -hex 20)
printf 'STAND_IN_TOKEN=%s\n' "$SERVICE_TOKEN" >"$SOUS_HOME/secrets.env"
chmod 600 "$SOUS_HOME/secrets.env"
node "$STAND_IN/service.mjs" --state "$WORLD/service.json" --token "$SERVICE_TOKEN" >"$WORLD/service.out" 2>"$WORLD/service.err" &
SERVICE_PID=$!
ALL_PIDS="$ALL_PIDS $SERVICE_PID"
API=
for _ in $(seq 1 40); do
  API=$(head -1 "$WORLD/service.out" 2>/dev/null)
  [ -n "$API" ] && break
  sleep 0.25
done
if [ -z "$API" ]; then
  fail setup "the ticket service printed its address within 10 seconds"
  cat "$WORLD/service.err"
  finish
fi
note "the ticket service, pid $SERVICE_PID, at $API"

# svc <method> <path> [<json body>]: one call to the service with its token.
svc() {
  if [ $# -ge 3 ]; then
    curl -s --max-time 10 -X "$1" -H "Authorization: Bearer $SERVICE_TOKEN" -H 'Content-Type: application/json' --data-binary "$3" "$API$2"
  else
    curl -s --max-time 10 -X "$1" -H "Authorization: Bearer $SERVICE_TOKEN" "$API$2"
  fi
}
open_ticket() { svc POST /tickets "{\"title\":\"$1\",\"actor\":\"alex\"}" | tee -a "$ANSWERS" | jq -r .id; }
label() { svc POST "/tickets/$1/labels" "{\"label\":\"$2\",\"actor\":\"$3\"}" | tee -a "$ANSWERS" >/dev/null; }
unlabel() { svc DELETE "/tickets/$1/labels/$2" "{\"actor\":\"$3\"}" | tee -a "$ANSWERS" >/dev/null; }
latest_event() { svc GET "/events?after=0&limit=0" | jq -r .latest; }
comments_of() { svc GET "/tickets/$1" | jq -c '[.comments[] | .text]'; }
comment_count() { svc GET "/tickets/$1" | jq '.comments | length'; }

########################################################################################
# The remote, the project, the workflows and the triggers.

BARE=$WORLD/remote.git
SEED=$WORLD/seed
git init -q --bare -b trunk "$BARE"
git clone -q "$BARE" "$SEED" 2>/dev/null
mkdir -p "$SEED/.sous/workflows"
cat >"$SEED/.sous/workflows/quick.yaml" <<EOF
description: Saves the delivery it was started with, and a link as its pr_url result.
steps:
  - id: save
    run: |
      ticket=\$(node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).raw.ticket.id))' "\$SOUS_ATTACHED/event.json")
      cp "\$SOUS_ATTACHED/event.json" "$SEEN/\$SOUS_RUN_ID.json"
      if [ -f "$HOLD/\$ticket" ]; then
        echo "holding for ticket \$ticket"
        for i in \$(seq 1 600); do [ -f "$RELEASE/\$ticket" ] && break; sleep 0.2; done
        [ -f "$RELEASE/\$ticket" ] || { echo "no release for ticket \$ticket in 120 seconds"; exit 1; }
        echo "released ticket \$ticket"
      fi
      echo "https://example.test/results/\$ticket" > "\$SOUS_OUT/pr-url.txt"
      echo "saved the event of ticket \$ticket"
    outputs:
      pr-url.txt: The link the finished report carries.
results:
  pr_url: save/pr-url.txt
EOF
APPROVAL_TEXT="Check the ticket before the script runs."
cat >"$SEED/.sous/workflows/gated.yaml" <<EOF
description: An approval, then a script.
steps:
  - id: gate
    approval: $APPROVAL_TEXT
  - id: after
    run: echo "after the approval"
EOF
cat >"$SEED/.sous/triggers.yaml" <<EOF
triggers:
  quick:
    connector: $STAND_IN
    settings:
      api: $API
    secrets: [STAND_IN_TOKEN]
    poll: 10s
    when:
      kind: labeled
      fields.label: go
    workflow: quick
    inputs: {}
    report:
      to: source
      link: pr_url
  gated:
    connector: $STAND_IN
    settings:
      api: $API
    secrets: [STAND_IN_TOKEN]
    poll: 10s
    when:
      kind: labeled
      fields.label: gate
    workflow: gated
    report: source
EOF
echo "# The project of the stand-in proof." >"$SEED/README.md"
git -C "$SEED" add -A
git -C "$SEED" commit -q -m "the workflows and the stand-in triggers"
git -C "$SEED" push -q origin trunk 2>/dev/null
git clone -q "$BARE" "$PROJECT" 2>/dev/null
same setup "the remote's default branch" "$(git -C "$BARE" symbolic-ref --short HEAD)" trunk
same setup "the project's origin" "$(git -C "$PROJECT" remote get-url origin)" "$BARE"
note "triggers.yaml:"
sed 's/^/       /' "$PROJECT/.sous/triggers.yaml"
# The evidence holds the files with the world's path written as <world>.
for f in triggers.yaml workflows/quick.yaml workflows/gated.yaml; do
  sed "s#$WORLD#<world>#g" "$PROJECT/.sous/$f" >"$EVIDENCE/$(basename "$f")"
done

sous() { (cd "$PROJECT" && node "$SOUS_JS" "$@") 2>&1 | tee -a "$ANSWERS"; return "${PIPESTATUS[0]}"; }
sous_quiet() { (cd "$PROJECT" && node "$SOUS_JS" "$@") 2>&1 | tee -a "$ANSWERS" >/dev/null; return "${PIPESTATUS[0]}"; }


# start_server <output file>: sous serve in the background, as a person runs it.
start_server() {
  (cd "$PROJECT" && exec node "$SOUS_JS" serve --no-open --port "$PORT") >"$1" 2>&1 &
  SERVER_PID=$!
  ALL_PIDS="$ALL_PIDS $SERVER_PID"
  URL=
  for _ in $(seq 1 60); do
    if [ -f "$SOUS_HOME/server.json" ]; then
      URL=$(jq -r '.url // empty' "$SOUS_HOME/server.json" 2>/dev/null)
      API_TOKEN=$(jq -r '.token // empty' "$SOUS_HOME/server.json" 2>/dev/null)
      [ -n "$URL" ] && curl -sf --max-time 2 -H "Authorization: Bearer $API_TOKEN" "$URL/api/v1/health" >/dev/null && return 0
    fi
    sleep 0.5
  done
  return 1
}
api() { curl -s --max-time 30 -H "Authorization: Bearer $API_TOKEN" "$URL/api/v1/$1"; }
enc() { node -e 'console.log(encodeURIComponent(process.argv[1]))' "$1"; }
HASH=$(node -e 'console.log(require("crypto").createHash("sha256").update(require("fs").realpathSync(process.argv[1])).digest("hex").slice(0,8))' "$PROJECT")
# runs_tagged <tag=value>: the ids of the runs with that tag, sorted, on one line.
runs_tagged() { api "runs?tag=$(enc "$1")" | jq -r 'if type == "array" then [.[].id] | sort | join(" ") else "unread" end'; }
runs_of_delivery() { api "runs?tag=$(enc "sous.trigger=$HASH#$1")&tag=$(enc "sous.delivery=$2")" | jq -r 'if type == "array" then [.[].id] | sort | join(" ") else "unread" end'; }
status_of() { api "runs/$1" | jq -r '.status // "none"'; }
status_events() { api "runs/$1/events" | jq -r 'if type == "array" and length > 0 then [.[] | select(.kind == "status") | .status] | join(" ") else "unread" end' 2>/dev/null || echo unread; }
log_json() { (cd "$PROJECT" && node "$SOUS_JS" trigger log --json --limit 500); }
# The log line of a trigger and a delivery, as JSON, or nothing.
line_of() { log_json | jq -c --arg t "$1" --arg d "$2" '[.[] | select(.trigger == $t and .delivery == $d)] | first // empty'; }
# wait_for <seconds> <command...>: runs the command every half second until it succeeds.
wait_for() {
  local limit=$1 i
  shift
  for i in $(seq 1 $((limit * 2))); do "$@" && return 0; sleep 0.5; done
  return 1
}
has_line() { [ -n "$(line_of "$1" "$2")" ]; }
has_comments() { [ "$(comment_count "$1")" -ge "$2" ]; }
is_status() { [ "$(status_of "$1")" = "$2" ]; }
# started_in_time <tag> <ticket> <run> <n>: the nth "The run started." comment on the ticket came
# within START_BAR_MS of the run's createdAt, and before the run's endedAt when it has ended.
START_BAR_MS=${START_BAR_MS:-5000}
started_in_time() {
  local tag=$1 t=$2 r=$3 n=$4 at view created ended delay
  at=$(svc GET "/tickets/$t" | jq -r --argjson n "$n" '[.comments[] | select(.text == "The run started.")][$n - 1].at // empty')
  view=$(api "runs/$r")
  created=$(jq -r '.createdAt // empty' <<<"$view")
  ended=$(jq -r '.endedAt // empty' <<<"$view")
  if [ -z "$at" ] || [ -z "$created" ]; then
    fail "$tag" "run $r: started comment $n on ticket $t (at '${at}') and the run's createdAt ('${created}') are both there"
    return
  fi
  delay=$(node -e 'console.log(Date.parse(process.argv[2]) - Date.parse(process.argv[1]))' "$created" "$at")
  note "run $r: createdAt $created, started comment at $at, endedAt ${ended:-none}: started came ${delay} ms after the run started"
  if [ "$delay" -ge 0 ] && [ "$delay" -le "$START_BAR_MS" ]; then
    pass "$tag" "run $r's started report came ${delay} ms after it started, within ${START_BAR_MS} ms"
  else
    fail "$tag" "run $r's started report came ${delay} ms after it started, within ${START_BAR_MS} ms"
  fi
  if [ -n "$ended" ]; then
    if node -e 'process.exit(Date.parse(process.argv[1]) < Date.parse(process.argv[2]) ? 0 : 1)' "$at" "$ended"; then
      pass "$tag" "run $r's started report ($at) came before the run ended ($ended)"
    else
      fail "$tag" "run $r's started report ($at) came before the run ended ($ended)"
    fi
  fi
}

if ! start_server "$WORLD/serve-1.out"; then
  fail setup "sous serve answered within 30 seconds"
  cat "$WORLD/serve-1.out"
  finish
fi
same setup "the server answers on its own port" "$URL" "http://127.0.0.1:$PORT"
same setup "server.json names the server this script started" "$(jq -r .pid "$SOUS_HOME/server.json")" "$SERVER_PID"
note "sous serve, pid $SERVER_PID, at $URL"
# sous check comes after the server is up: a command that finds no server starts one by itself.
check_out=$(sous check quick && sous check gated)
code=$?
same setup "sous check of both workflows exits 0 ($(echo $check_out))" "$code" 0

echo
echo "== sous trigger on --all"
sous trigger on --all
same setup "sous trigger on --all exits 0" "$?" 0
same setup "on.json lists both triggers" "$(jq -r '[.[].trigger] | sort | join(" ")' "$SOUS_HOME/triggers/on.json" 2>/dev/null)" "gated quick"
# A trigger turns on at a baseline (design 3.4, 6.1 and choice 43): wait for both baseline lines
# before any label is made.
baseline_count() { log_json | jq '[.[] | select(.outcome == "baseline")] | length'; }
two_baselines() { [ "$(baseline_count)" -ge 2 ]; }
if wait_for 40 two_baselines; then pass setup "both triggers polled their baseline within 40 seconds"; else fail setup "both triggers polled their baseline within 40 seconds"; finish; fi
log_json | jq -c '.[] | {trigger, outcome, why}' | sed 's/^/     /'
BASE_EVENT=$(latest_event)
same setup "the service has no event before the proof's" "$BASE_EVENT" 0

########################################################################################
echo
echo "== gate 2: a labeled ticket starts one run, which receives event.json and reports"
T1=$(open_ticket "Fix the login page")
touch "$HOLD/$T1"
label "$T1" go alex
E_T1=$(latest_event)
note "ticket $T1 labeled go by alex: event $E_T1, its run holds until released"
if wait_for 40 has_line quick "$E_T1"; then pass 2 "quick took event $E_T1 within 40 seconds"; else fail 2 "quick took event $E_T1 within 40 seconds"; fi
L=$(line_of quick "$E_T1")
note "log line: $L"
R1=$(jq -r '.run // empty' <<<"$L")
same 2 "event $E_T1: outcome" "$(jq -r .outcome <<<"$L")" started
same 2 "runs of ticket $T1's delivery" "$(runs_of_delivery quick "$E_T1")" "$R1"
same 2 "runs tagged with the item stand-in:$T1" "$(runs_tagged "sous.item=stand-in:$T1")" "$R1"
# Design 7: the start answer gives the started report while the run works.
if wait_for 10 has_comments "$T1" 1; then pass 2 "ticket $T1 got a report within 10 seconds of the log line, while its run holds"; else fail 2 "ticket $T1 got a report within 10 seconds of the log line, while its run holds"; fi
same 2 "ticket $T1's reports while run $R1 works: started only" "$(comments_of "$T1")" '["The run started."]'
same 2 "run $R1 still works when ticket $T1 has its started report" "$(status_of "$R1")" running
touch "$RELEASE/$T1"
note "released run $R1"
WAITED=$(sous wait "$R1" --timeout 60 --json)
code=$?
jq -c '{id, status, reason}' <<<"$WAITED"
same 2 "run $R1 ends done (sous wait exit code)" "$code" 0
same 2 "run $R1 status" "$(status_of "$R1")" done
SEEN1=$SEEN/$R1.json
cp "$SEEN1" "$EVIDENCE/gate-2-event.json" 2>/dev/null
if [ -f "$SEEN1" ]; then pass 2 "the run's step read \$SOUS_ATTACHED/event.json and copied it"; else fail 2 "the run's step read \$SOUS_ATTACHED/event.json and copied it"; fi
note "event.json: $(jq -c 'del(.raw)' "$SEEN1" 2>/dev/null)"
same 2 "event.json id is the service's event id" "$(jq -r .id "$SEEN1" 2>/dev/null)" "$E_T1"
same 2 "event.json source" "$(jq -r .source "$SEEN1" 2>/dev/null)" stand-in
same 2 "event.json kind" "$(jq -r .kind "$SEEN1" 2>/dev/null)" labeled
same 2 "event.json item names the ticket" "$(jq -r .item "$SEEN1" 2>/dev/null)" "stand-in:$T1"
same 2 "event.json fields.label" "$(jq -r .fields.label "$SEEN1" 2>/dev/null)" go
same 2 "event.json actor" "$(jq -c .actor "$SEEN1" 2>/dev/null)" '{"name":"alex","bot":false}'
same 2 "event.json title" "$(jq -r .title "$SEEN1" 2>/dev/null)" "Fix the login page"
same 2 "event.json labels" "$(jq -c .labels "$SEEN1" 2>/dev/null)" '["go"]'
if jq -e '.at | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T")' "$SEEN1" >/dev/null 2>&1; then pass 2 "event.json at is an ISO time: $(jq -r .at "$SEEN1")"; else fail 2 "event.json at is an ISO time"; fi
same 2 "event.json raw is the service's event" "$(jq -c '[.raw.id, .raw.kind, .raw.label, .raw.ticket.id]' "$SEEN1" 2>/dev/null)" "[$E_T1,\"labeled\",\"go\",$T1]"
same 2 "the run's attached file event.json is the delivery the log names (sous.delivery tag)" "$(api "runs/$R1" | jq -r '.tags["sous.delivery"]')" "$E_T1"
same 2 "the run's results give pr_url" "$(api "runs/$R1" | jq -c '[.results[]? | select(.name == "pr_url") | .value]')" "[\"https://example.test/results/$T1\"]"
# Design 7: a run that began at once writes no running event, and still reports started, then done.
same 7.0 "run $R1's status events: it began at once, with no running event" "$(status_events "$R1")" done
if wait_for 30 has_comments "$T1" 2; then pass 2 "ticket $T1 got two reports within 30 seconds"; else fail 2 "ticket $T1 got two reports within 30 seconds"; fi
sleep 4
C1=$(comments_of "$T1")
note "ticket $T1's comments: $C1"
same 2 "ticket $T1's reports: started, then done with the result link, and no other" "$C1" "[\"The run started.\",\"The run is done.\\n\\nhttps://example.test/results/$T1\"]"
same 2 "the reports were posted by sous[bot]" "$(svc GET "/tickets/$T1" | jq -r '[.comments[].actor.name] | unique | join(" ")')" "sous[bot]"
started_in_time 2 "$T1" "$R1" 1
# Ticket 1 is labeled again in gate 6: clear its hold so the later run holds only when asked.
rm -f "$HOLD/$T1" "$RELEASE/$T1"

########################################################################################
echo
echo "== gate 3: a run at an approval gives the waiting report and a desktop notification"
T2=$(open_ticket "Review the billing change")
label "$T2" gate alex
E_T2=$(latest_event)
note "ticket $T2 labeled gate by alex: event $E_T2"
if wait_for 40 has_line gated "$E_T2"; then pass 3 "gated took event $E_T2 within 40 seconds"; else fail 3 "gated took event $E_T2 within 40 seconds"; fi
L=$(line_of gated "$E_T2")
note "log line: $L"
R2=$(jq -r '.run // empty' <<<"$L")
same 3 "event $E_T2: outcome" "$(jq -r .outcome <<<"$L")" started
same 3 "runs of ticket $T2's delivery" "$(runs_of_delivery gated "$E_T2")" "$R2"
if wait_for 30 is_status "$R2" waiting; then pass 3 "run $R2 reached the approval and waits"; else fail 3 "run $R2 reached the approval and waits: status $(status_of "$R2")"; fi
note "run $R2's waits: $(api "runs/$R2" | jq -c '[.waits[]? | {kind, entry, text}]')"
if wait_for 30 has_comments "$T2" 2; then pass 3 "ticket $T2 got two reports within 30 seconds"; else fail 3 "ticket $T2 got two reports within 30 seconds"; fi
waiting_notice() { jq -c --arg r "$R2" 'select(.run == $r and .status == "waiting")' "$SOUS_NOTIFY_LOG" 2>/dev/null | grep -q .; }
if wait_for 20 waiting_notice; then pass 3 "a notification of run $R2's wait is in SOUS_NOTIFY_LOG"; else fail 3 "a notification of run $R2's wait is in SOUS_NOTIFY_LOG"; fi
sleep 4
C2=$(comments_of "$T2")
note "ticket $T2's comments: $C2"
same 3 "ticket $T2's reports: started, then waiting with the approval's text" "$C2" "[\"The run started.\",\"$APPROVAL_TEXT\"]"
NOTICE=$(jq -c --arg r "$R2" 'select(.run == $r and .status == "waiting")' "$SOUS_NOTIFY_LOG")
note "the notification: $NOTICE"
same 3 "one notification of the wait" "$(grep -c . <<<"$NOTICE")" 1
same 3 "the notification's title and text" "$(jq -r '"\(.title) | \(.text)"' <<<"$NOTICE")" "gated: Review the billing change | $APPROVAL_TEXT"
echo "-- sous approve $R2"
sous approve "$R2"
same 3 "sous approve exits 0" "$?" 0
WAITED=$(sous wait "$R2" --timeout 60 --json)
code=$?
jq -c '{id, status, reason}' <<<"$WAITED"
same 3 "run $R2 ends done after the approval (sous wait exit code)" "$code" 0
if wait_for 30 has_comments "$T2" 3; then pass 3 "ticket $T2 got its third report within 30 seconds"; else fail 3 "ticket $T2 got its third report within 30 seconds"; fi
sleep 4
C2=$(comments_of "$T2")
note "ticket $T2's comments: $C2"
same 3 "ticket $T2's reports: started, waiting, then done" "$C2" "[\"The run started.\",\"$APPROVAL_TEXT\",\"The run is done.\"]"
started_in_time 3 "$T2" "$R2" 1

########################################################################################
echo
echo "== gate 5 (stand-in): a label by a [bot] account starts nothing, and the log says why"
T3=$(open_ticket "A ticket a bot labels")
label "$T3" go "helper[bot]"
E_T3=$(latest_event)
note "ticket $T3 labeled go by helper[bot]: event $E_T3"
if wait_for 40 has_line quick "$E_T3"; then pass 5 "quick took event $E_T3 within 40 seconds"; else fail 5 "quick took event $E_T3 within 40 seconds"; fi
L=$(line_of quick "$E_T3")
note "log line: $L"
same 5 "event $E_T3: outcome and why" "$(jq -r '"\(.outcome): \(.why)"' <<<"$L")" "bot: helper[bot] is a bot."
same 5 "event $E_T3: no run in the line" "$(jq -r '.run // "none"' <<<"$L")" none
same 5 "runs tagged with the item stand-in:$T3" "$(runs_tagged "sous.item=stand-in:$T3")" ""
same 5 "ticket $T3 has no report" "$(comments_of "$T3")" "[]"

########################################################################################
echo
echo "== gate 6: a run in flight when the server stops"
T4=$(open_ticket "Ship the export")
touch "$HOLD/$T4"
label "$T4" go alex
E_T4=$(latest_event)
note "ticket $T4 labeled go by alex: event $E_T4, its run holds until released"
if wait_for 40 has_line quick "$E_T4"; then pass 6 "quick took event $E_T4 within 40 seconds"; else fail 6 "quick took event $E_T4 within 40 seconds"; fi
R4=$(line_of quick "$E_T4" | jq -r '.run // empty')
note "run $R4"
# Design 7: a run that began at once writes no running event, so its start answer gives the
# started report, while the run works.
if wait_for 10 has_comments "$T4" 1; then pass 7.0 "ticket $T4 got a report within 10 seconds of the log line, while its run holds"; else fail 7.0 "ticket $T4 got a report within 10 seconds of the log line, while its run holds"; fi
sleep 4
same 7.0 "ticket $T4's reports while run $R4 works: started only" "$(comments_of "$T4")" '["The run started."]'
same 7.0 "run $R4's status events while it works: none, of $(api "runs/$R4/events" | jq 'length' 2>/dev/null) events" "$(api "runs/$R4/events" | jq -r 'if type == "array" and length > 0 then [.[] | select(.kind == "status")] | length | tostring else "unread" end' 2>/dev/null)" 0
same 6 "run $R4 works when the server stops" "$(status_of "$R4")" running
# Every labeled event before the stop has a log line for both triggers: let the polls take the
# report comments too, so the stop comes after a quiet poll.
LATEST_BEFORE=$(latest_event)
both_have() { has_line quick "$1" && has_line gated "$1"; }
if wait_for 40 both_have "$LATEST_BEFORE"; then pass 6 "both triggers took every event up to $LATEST_BEFORE before the stop"; else fail 6 "both triggers took every event up to $LATEST_BEFORE before the stop"; fi
LATEST_BEFORE=$(latest_event)
wait_for 40 both_have "$LATEST_BEFORE"
LINES_BEFORE=$(log_json | jq length)
log_json >"$WORLD/log-before-stop.json"
note "before the stop: service event $LATEST_BEFORE, $LINES_BEFORE log lines"

echo
echo "== gate 6: stop the server the clean way"
OLD_SERVER=$SERVER_PID
sous serve --stop
same 6 "sous serve --stop exits 0" "$?" 0
gone() { ! kill -0 "$OLD_SERVER" 2>/dev/null; }
if wait_for 15 gone; then pass 6 "the server process $OLD_SERVER is gone"; else fail 6 "the server process $OLD_SERVER is gone"; fi
SERVER_PID=
if curl -s --max-time 2 "http://127.0.0.1:$PORT/api/v1/health" >/dev/null; then fail 6 "nothing answers on port $PORT"; else pass 6 "nothing answers on port $PORT"; fi
if [ -e "$SOUS_HOME/server.json" ]; then fail 6 "server.json is removed"; else pass 6 "server.json is removed"; fi
LEFT=$(ps -axo pid=,ppid=,command= | awk -v p="$OLD_SERVER" '$2 == p' ; ps -axo pid=,command= | grep -F "$STAND_IN/connector.mjs" | grep -v grep)
same 6 "no child of the server and no connector call is left" "${LEFT:-none}" none
note "the worker of run $R4 goes on: pid $(jq -r '.pid // "none"' "$SOUS_HOME/runs/$R4/run.json")"

echo
echo "== gate 6: while the server is down"
touch "$RELEASE/$T4"
note "released run $R4"
file_status() { jq -r '.status // "none"' "$SOUS_HOME/runs/$1/run.json" 2>/dev/null; }
ended_while_down() { [ "$(file_status "$R4")" = done ]; }
if wait_for 30 ended_while_down; then pass 6 "run $R4 ended done while the server was down (run.json)"; else fail 6 "run $R4 ended done while the server was down: $(file_status "$R4")"; fi
same 7.0 "ticket $T4 has only its started report while the server is down" "$(comments_of "$T4")" '["The run started."]'
T5=$(open_ticket "Rename the settings page")
touch "$HOLD/$T5"
label "$T5" go alex
E_T5=$(latest_event)
T6=$(open_ticket "Cache the search results")
touch "$HOLD/$T6"
label "$T6" go alex
E_T6=$(latest_event)
note "tickets $T5 and $T6 labeled go: events $E_T5 and $E_T6"
BEFORE_AGAIN=$(latest_event)
label "$T1" go alex
same 6 "a label ticket $T1 has already makes no new event on the service" "$(latest_event)" "$BEFORE_AGAIN"
unlabel "$T1" go alex
E_T1_OFF=$(latest_event)
touch "$HOLD/$T1"
label "$T1" go alex
E_T1_AGAIN=$(latest_event)
note "ticket $T1 lost go (event $E_T1_OFF) and got it again (event $E_T1_AGAIN)"
note "the runs of tickets $T5, $T6 and $T1 will hold until released"
DOWN_LABELS="$E_T5:$T5 $E_T6:$T6 $E_T1_AGAIN:$T1"
LATEST_DOWN=$(latest_event)
svc GET "/events?after=$LATEST_BEFORE" | jq -c '.events[] | {id, kind, label, ticket: .ticket.id, actor: .actor.name}' | sed 's/^/     /'

echo
echo "== gate 6: the server starts again on the same sous home"
if start_server "$WORLD/serve-2.out"; then pass 6 "sous serve answered again on port $PORT"; else fail 6 "sous serve answered again on port $PORT"; cat "$WORLD/serve-2.out"; finish; fi
note "sous serve, pid $SERVER_PID"
same 6 "the triggers stay on after the restart" "$(jq -r '[.[].trigger] | sort | join(" ")' "$SOUS_HOME/triggers/on.json" 2>/dev/null)" "gated quick"
if wait_for 45 both_have "$LATEST_DOWN"; then pass 6 "both triggers took every event made while down, up to $LATEST_DOWN, within 45 seconds"; else fail 6 "both triggers took every event made while down, up to $LATEST_DOWN, within 45 seconds"; fi
DOWN_RUNS=""
for pair in $DOWN_LABELS; do
  e=${pair%%:*}
  t=${pair##*:}
  runs=$(runs_of_delivery quick "$e")
  same 6 "event $e (ticket $t labeled while down): exactly one run" "$(wc -w <<<"$runs" | tr -d ' ')" 1
  same 6 "event $e: the log line's outcome and run" "$(line_of quick "$e" | jq -r '"\(.outcome) \(.run // "-")"')" "started $runs"
  DOWN_RUNS="$DOWN_RUNS $t:$runs"
done
# Design 7: each run started after the restart reports started while it works.
for pair in $DOWN_RUNS; do
  t=${pair%%:*}
  r=${pair##*:}
  started_count() { svc GET "/tickets/$1" | jq '[.comments[] | select(.text == "The run started.")] | length'; }
  want=1
  [ "$t" = "$T1" ] && want=2
  has_started() { [ "$(started_count "$t")" -ge "$want" ]; }
  if wait_for 10 has_started; then pass 7.0 "ticket $t got the started report of run $r within 10 seconds, while it holds"; else fail 7.0 "ticket $t got the started report of run $r within 10 seconds, while it holds"; fi
  note "ticket $t while run $r works: $(comments_of "$t")"
  same 7.0 "run $r still works when ticket $t has its started report" "$(status_of "$r")" running
done
sleep 4
same 7.0 "ticket $T5 while its run works: started only" "$(comments_of "$T5")" '["The run started."]'
same 7.0 "ticket $T6 while its run works: started only" "$(comments_of "$T6")" '["The run started."]'
same 7.0 "ticket $T1 while its second run works: the first run's two reports, then started" "$(comments_of "$T1")" "[\"The run started.\",\"The run is done.\\n\\nhttps://example.test/results/$T1\",\"The run started.\"]"
for t in $T5 $T6 $T1; do touch "$RELEASE/$t"; done
note "released the runs of tickets $T5, $T6 and $T1"
for pair in $DOWN_RUNS; do
  r=${pair##*:}
  WAITED=$(sous wait "$r" --timeout 60 --json)
  same 6 "run $r ends done (sous wait exit code)" "$?" 0
done
same 6 "baseline lines after the restart: still the first two only" "$(baseline_count)" 2

echo
echo "== gate 6: three more polls, then nothing twice"
sleep 35
LATEST_END=$(latest_event)
if wait_for 40 both_have "$LATEST_END"; then pass 7 "both triggers took every event up to $LATEST_END"; else fail 7 "both triggers took every event up to $LATEST_END"; fi
sleep 12
LATEST_END=$(latest_event)
wait_for 40 both_have "$LATEST_END"
same 6 "no event made after the last quiet poll" "$(latest_event)" "$LATEST_END"
for pair in "$E_T1:$T1:quick" "$E_T2:$T2:gated" "$E_T4:$T4:quick" $(for p in $DOWN_LABELS; do echo "$p:quick"; done); do
  e=$(cut -d: -f1 <<<"$pair")
  t=$(cut -d: -f2 <<<"$pair")
  tr=$(cut -d: -f3 <<<"$pair")
  same 6 "event $e (ticket $t, $tr): one run at the end" "$(runs_of_delivery "$tr" "$e" | wc -w | tr -d ' ')" 1
done
QUICK_RUNS=$(runs_tagged "sous.trigger=$HASH#quick")
GATED_RUNS=$(runs_tagged "sous.trigger=$HASH#gated")
same 6 "runs of quick at the end: tickets $T1, $T4, $T5, $T6 and $T1 again" "$(wc -w <<<"$QUICK_RUNS" | tr -d ' ')" 5
same 6 "runs of gated at the end" "$GATED_RUNS" "$R2"
same 6 "runs of ticket $T1: one before the stop and one after" "$(runs_tagged "sous.item=stand-in:$T1" | wc -w | tr -d ' ')" 2

echo
echo "== reports at the end (design 7: a restart neither loses nor repeats one)"
R1B=$(runs_of_delivery quick "$E_T1_AGAIN")
for t in $T1 $T2 $T3 $T4 $T5 $T6; do
  note "ticket $t: $(comments_of "$t")"
  svc GET "/tickets/$t" >"$EVIDENCE/ticket-$t.json"
done
D() { printf '"The run is done.\\n\\nhttps://example.test/results/%s"' "$1"; }
same 6 "ticket $T1: started, done, then started, done of its run after the restart" "$(comments_of "$T1")" "[\"The run started.\",$(D "$T1"),\"The run started.\",$(D "$T1")]"
same 6 "ticket $T2: started, waiting, done, none repeated" "$(comments_of "$T2")" "[\"The run started.\",\"$APPROVAL_TEXT\",\"The run is done.\"]"
same 5 "ticket $T3: no report" "$(comments_of "$T3")" "[]"
same 7.0 "run $R4's status events at the end: it began at once, with no running event" "$(status_events "$R4")" done
same 7.0 "ticket $T4, whose run ended while the server was down: started once, then done once" "$(comments_of "$T4")" "[\"The run started.\",$(D "$T4")]"
same 6 "ticket $T5: started, then done" "$(comments_of "$T5")" "[\"The run started.\",$(D "$T5")]"
same 6 "ticket $T6: started, then done" "$(comments_of "$T6")" "[\"The run started.\",$(D "$T6")]"
# Design 7: each run's started report came a few seconds after it started, before it ended.
started_in_time 7.0 "$T4" "$R4" 1
for pair in $DOWN_RUNS; do
  t=${pair%%:*}
  r=${pair##*:}
  n=1
  [ "$t" = "$T1" ] && n=2
  started_in_time 7.0 "$t" "$r" "$n"
done
DUPES=$(for t in $T1 $T2 $T3 $T4 $T5 $T6; do svc GET "/tickets/$t" | jq -c --arg t "$t" '.comments | group_by(.text) | map(select(length > 1)) | .[] | {ticket: $t, text: .[0].text, n: length}'; done)
note "texts that repeat on a ticket: ${DUPES:-none} (ticket $T1 has two runs, so its two pairs are expected)"
same 6 "no report repeats on a ticket of one run" "$(grep -v "\"ticket\":\"$T1\"" <<<"$DUPES" | grep -c .)" 0
same 3 "notifications of run $R2's wait at the end: one" "$(jq -c --arg r "$R2" 'select(.run == $r and .status == "waiting")' "$SOUS_NOTIFY_LOG" | grep -c .)" 1
cp "$SOUS_NOTIFY_LOG" "$EVIDENCE/notifications.jsonl"

########################################################################################
echo
echo "== gate 7: one log line per delivery"
LOG_JSON=$(log_json)
same 7 "sous trigger log --json exits 0" "$?" 0
printf '%s\n' "$LOG_JSON" >"$WORLD/log.json"
jq -c '.[] | {at, trigger, delivery, item, title, outcome, run, status, why}' <<<"$LOG_JSON" | sed 's/^/     /'
# The lines the proof expects: for each service event and each trigger, the outcome that event
# must get by design 4.4, and its run from the API.
EVENTS=$(svc GET "/events?after=0&limit=100")
svc GET "/events?after=0&limit=100" | jq -c '.events[] | {id, kind, label, comment, ticket: .ticket.id, actor}' >"$EVIDENCE/service-events.jsonl"
EXPECTED=$WORLD/expected.jsonl
: >"$EXPECTED"
for trig in quick gated; do
  want_label=$([ "$trig" = quick ] && echo go || echo gate)
  jq -c --arg t "$trig" --arg l "$want_label" '.events[] | {delivery: (.id | tostring), trigger: $t, item: "stand-in:\(.ticket.id)",
      outcome: (if .actor.bot then "bot" elif .kind != "labeled" or .label != $l then "filtered" else "started" end)}' <<<"$EVENTS" >>"$EXPECTED"
done
N_EVENTS=$(jq '.events | length' <<<"$EVENTS")
note "the service made $N_EVENTS events, so $((N_EVENTS * 2)) deliveries over two triggers, and two baseline lines"
same 7 "the log has one line per delivery, plus the two baselines" "$(jq length <<<"$LOG_JSON")" "$((N_EVENTS * 2 + 2))"
same 7 "lines with an outcome other than a delivery's or baseline (error, problem, refused)" "$(jq '[.[] | select(.outcome | IN("started","queued","bot","filtered","baseline","busy","duplicate") | not)] | length' <<<"$LOG_JSON")" 0
MISMATCH=0
while read -r want; do
  d=$(jq -r .delivery <<<"$want")
  t=$(jq -r .trigger <<<"$want")
  o=$(jq -r .outcome <<<"$want")
  item=$(jq -r .item <<<"$want")
  lines=$(jq -c --arg d "$d" --arg t "$t" '[.[] | select(.delivery == $d and .trigger == $t)]' <<<"$LOG_JSON")
  n=$(jq length <<<"$lines")
  got=$(jq -r '.[0] | "\(.outcome) \(.item)"' <<<"$lines")
  run=$(jq -r '.[0].run // "-"' <<<"$lines")
  api_run=$(runs_of_delivery "$t" "$d")
  [ -z "$api_run" ] && api_run=-
  why=$(jq -r '.[0].why // ""' <<<"$lines")
  status=$(jq -r '.[0].status // "-"' <<<"$lines")
  ok=1
  [ "$n" = 1 ] || ok=0
  [ "$got" = "$o $item" ] || ok=0
  [ "$run" = "$api_run" ] || ok=0
  case "$o" in
    started) [ "$status" = done ] || ok=0 ;;
    bot | filtered) [ -n "$why" ] && [ "$run" = - ] || ok=0 ;;
  esac
  if [ "$ok" = 1 ]; then
    pass 7 "$t delivery $d: one line, $o, item $item, run $run${why:+, why: $why}$([ "$o" = started ] && echo ", status $status")"
  else
    fail 7 "$t delivery $d: $n lines, got '$got' run $run status $status why '$why', want one line '$o $item' with run $api_run"
    MISMATCH=$((MISMATCH + 1))
  fi
done <"$EXPECTED"
same 7 "every line of the log is a delivery the proof expects, or a baseline" "$(jq -r '.[] | select(.outcome != "baseline") | "\(.trigger) \(.delivery)"' <<<"$LOG_JSON" | sort | tr '\n' ' ')" "$(jq -r '"\(.trigger) \(.delivery)"' "$EXPECTED" | sort | tr '\n' ' ')"

echo
echo "== gate 7: sous trigger log"
LOG_PLAIN=$( (cd "$PROJECT" && node "$SOUS_JS" trigger log --limit 500) )
same 7 "sous trigger log exits 0" "$?" 0
printf '%s\n' "$LOG_PLAIN" >"$WORLD/log.txt"
echo "$LOG_PLAIN" | sed 's/^/     /'
same 7 "the plain log has as many lines as the JSON log" "$(grep -v '^ ' <<<"$LOG_PLAIN" | grep -c .)" "$(jq length <<<"$LOG_JSON")"
PLAIN_MISS=""
while read -r want; do
  d=$(jq -r .delivery <<<"$want")
  t=$(jq -r .trigger <<<"$want")
  o=$(jq -r .outcome <<<"$want")
  if [ "$o" = started ]; then
    r=$(runs_of_delivery "$t" "$d")
    pattern="  $t  $d  started  run $r  done\$"
  else
    pattern="  $t  $d  $o\$"
  fi
  grep -qE "$pattern" <<<"$LOG_PLAIN" || PLAIN_MISS="$PLAIN_MISS [$t $d $o]"
done <"$EXPECTED"
same 7 "the plain log shows each delivery with its trigger, outcome, and run and status when it made one" "${PLAIN_MISS:-all $(wc -l <"$EXPECTED" | tr -d ' ') shown}" "all $(wc -l <"$EXPECTED" | tr -d ' ') shown"
sed "s#$WORLD#<world>#g" "$WORLD/log.json" >"$EVIDENCE/delivery-log.json"
sed "s#$WORLD#<world>#g" "$WORLD/log.txt" >"$EVIDENCE/delivery-log.txt"

echo
echo "== no secret's value anywhere"
# The service token lives in secrets.env alone. No other file of the world holds it: logs, the
# delivery log, the triggers' state, the run folders and their outputs, the worktrees, the server's
# output, the notifications, the copies of event.json, the service's state and comments, and every
# answer this script read.
cat "$WORLD/serve-1.out" "$WORLD/serve-2.out" >>"$ANSWERS"
FOUND=$(grep -rlF -- "$SERVICE_TOKEN" "$WORLD" 2>/dev/null | grep -vxF "$SOUS_HOME/secrets.env" | sed "s#$WORLD#<world>#")
same 7 "files of the world that hold the token, other than secrets.env" "${FOUND:-none}" none
FOUND_E=$(grep -rlF -- "$SERVICE_TOKEN" "$EVIDENCE" 2>/dev/null)
same 7 "evidence files that hold the token" "${FOUND_E:-none}" none
same 7 "the delivery log, plain and JSON, holds no secret value" "$(cat "$WORLD/log.json" "$WORLD/log.txt" | grep -cF -- "$SERVICE_TOKEN")" 0
same 7 "the tickets' comments hold no secret value" "$(for t in $T1 $T2 $T3 $T4 $T5 $T6; do svc GET "/tickets/$t"; done | grep -cF -- "$SERVICE_TOKEN")" 0
same 7 "secrets.env is readable by its owner alone" "$(stat -f %Lp "$SOUS_HOME/secrets.env" 2>/dev/null || stat -c %a "$SOUS_HOME/secrets.env")" 600

echo
echo "== the end: stop the server and the service"
cp "$SOUS_HOME/server.log" "$EVIDENCE/server.log" 2>/dev/null
FINAL_SERVER=$SERVER_PID
stop_server_pid
kill "$SERVICE_PID" 2>/dev/null
for _ in $(seq 1 10); do kill -0 "$SERVICE_PID" 2>/dev/null || break; sleep 0.5; done
sleep 1
LEFT=$(left_pids | sort -u | tr '\n' ' ')
same setup "no process the script started is left (server $FINAL_SERVER, service $SERVICE_PID, workers, connector calls)" "${LEFT:-none}" none

finish
