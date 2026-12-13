#!/usr/bin/env bash
# Slice 3 QA, the dispatcher: gate 4 and gate 7 of triggers design 14, on the running product, with
# the generic webhook as the source.
#
# Gate 4. Five matching deliveries at once run three and queue two, and the two start as slots
#         free.
# Gate 7. The delivery log gives, for each delivery the proof sent, the trigger it matched and what
#         happened. The proof checks a line for every delivery it sent.
#
# Part 1 proves gate 4 on the default cap. No config file in the world names `concurrency`: not
# the project's .sous/config.json, not the sous home's config.json (it holds only the port), and
# not the trigger. So the project's cap is the default of 3 from design 9.1. The script sends five
# deliveries at the same moment, five curl in the background, then holds the runs and releases them
# one by one.
#
# Part 2 proves design 9.4 and choice 9 in a world of its own: trigger `capped` has `concurrency: 1`
# and trigger `open` has no cap of its own, both on the same workflow. Two deliveries to `capped`,
# then one to `open`: the entry that waits on `capped`'s full group does not hold back `open`.
#
# Each world is a fresh temporary folder: a HOME and a sous home of their own, no token of Claude
# Code, Codex or Anthropic, a free port (never 4318 or 4319), a local bare remote whose default
# branch is trunk (a triggered run starts from it, design 4.5 and 8.1), and a project cloned from
# it. The workflow `hold` has one script step. It reads its delivery's id from
# $SOUS_ATTACHED/event.json, marks that it began, and waits until a file of that name exists in the
# world's release folder, for 120 seconds at most, so a lost run ends and the script never hangs.
# The trigger proves its sender with a bearer whose value is fresh on each run, in the sous home's
# secrets.env. Each world runs `sous serve` in the background, then `sous trigger on --all`.
#
# Each check prints PASS or FAIL with its tag: the gate it serves (4 or 7), the design section of a
# check outside the gates' words (8.6, 9.4), or setup. Every failed check makes the script exit 1.
# A trap stops each server it started, by its process id, checks that no process it started is
# left, and removes the worlds, also when a check fails. KEEP_WORLD=1 keeps the worlds for a look.
#
#   bash docs/proof/triggers/slice-3/gate-4-queue.sh
#
# CODE names the checkout to run (default: this repository's root), PORT the servers' port
# (default: a free one for each world). The output goes to gate-4-queue.log beside the script, or
# gate-4-queue$SUFFIX.log when SUFFIX is set, such as SUFFIX=-pass-2.

set -uo pipefail

PROOF_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=${CODE:-$(cd "$PROOF_DIR/../../../.." && pwd)}
SOUS_JS=$ROOT/packages/cli/dist/cli.js
NAME=gate-4-queue${SUFFIX:-}
LOG=$PROOF_DIR/$NAME.log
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
  SOUS_HOME SOUS_MEMBER SOUS_RUN_ID SOUS_ENTRY SOUS_BIN NODE_TEST_CONTEXT GIT_DIR GIT_WORK_TREE; do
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
# same "<tag>" "<what>" <got> <want>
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

TOP=$(mktemp -d "${TMPDIR:-/tmp}/sous-qa3-gate4.XXXXXX")
TOP=$(cd "$TOP" && pwd -P)
SERVER_PID=
ALL_PIDS=""
WORLD=
PORT_ASKED=${PORT:-}
PORT=

# Stops the server of the current world by its process id, and the workers it started, by the
# process ids their run records hold.
stop_server() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null
    for _ in $(seq 1 20); do kill -0 "$SERVER_PID" 2>/dev/null || break; sleep 0.5; done
    if kill -0 "$SERVER_PID" 2>/dev/null; then
      kill -9 "$SERVER_PID" 2>/dev/null
      echo "--   the server $SERVER_PID did not end on SIGTERM, so it got SIGKILL"
    else
      echo "--   stopped the server $SERVER_PID on port $PORT"
    fi
  fi
  SERVER_PID=
}

# The process ids the worlds' run records hold, and the servers'.
started_pids() {
  local f
  echo "$ALL_PIDS"
  for f in "$TOP"/*/sous-home/runs/*/run.json; do
    [ -f "$f" ] && jq -r '.pid // empty' "$f" 2>/dev/null
  done
}

# The processes this script started that still live: the servers and workers by the process ids
# it saw, and any process whose command line names this script's temporary folder, such as a step's
# script, which leads a process group of its own. The folder's name is new on each run, so no
# process of other work matches it.
left_pids() {
  local pid
  for pid in $(started_pids | sort -u); do kill -0 "$pid" 2>/dev/null && echo "$pid"; done
  ps -axo pid=,command= | grep -F "$TOP" | grep -v -e "grep -F" | awk '{print $1}'
}

cleanup() {
  local code=$? left="" pid
  trap - EXIT
  stop_server
  # Each one still alive is stopped with its process group, by its own id.
  for pid in $(left_pids | sort -u); do
    [ "$pid" = "$$" ] && continue
    kill -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null
    left="$left $pid"
  done
  [ -n "$left" ] && echo "--   stopped processes left at the end:$left"
  if [ "${KEEP_WORLD:-}" = 1 ]; then echo "--   kept the worlds in $TOP"; else rm -rf "$TOP"; fi
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }

# make_world <name> <triggers.yaml text>: a fresh world with its remote, project, workflow,
# triggers, secret and server, and the triggers turned on. It sets WORLD, PROJECT, RELEASE, BEGAN,
# SERVER_PID, URL, API_TOKEN, BEARER, LIST_JSON and HASH.
make_world() {
  local name=$1 triggers=$2
  WORLD=$TOP/$name
  export HOME=$WORLD/user
  export SOUS_HOME=$WORLD/sous-home
  export XDG_CONFIG_HOME=$HOME/.config XDG_DATA_HOME=$HOME/.local/share XDG_CACHE_HOME=$HOME/.cache
  export GIT_CONFIG_NOSYSTEM=1
  PROJECT=$WORLD/project
  RELEASE=$WORLD/release
  BEGAN=$WORLD/began
  local bare=$WORLD/remote.git seed=$WORLD/seed
  mkdir -p "$HOME" "$SOUS_HOME" "$RELEASE" "$BEGAN"
  git config --global user.email qa@example.com
  git config --global user.name "sous qa"
  git config --global commit.gpgsign false
  git config --global init.defaultBranch trunk

  PORT=${PORT_ASKED:-$(free_port)}
  while [ "$PORT" = 4318 ] || [ "$PORT" = 4319 ]; do PORT=$(free_port); done
  # The sous home's config names the port and nothing else: no concurrency.
  printf '{\n  "port": %s\n}\n' "$PORT" >"$SOUS_HOME/config.json"
  echo
  echo "==== world $name: $WORLD, port $PORT"

  BEARER=bearer-$(openssl rand -hex 16)
  printf 'QA_BEARER=%s\n' "$BEARER" >"$SOUS_HOME/secrets.env"
  chmod 600 "$SOUS_HOME/secrets.env"

  git init -q --bare -b trunk "$bare"
  git clone -q "$bare" "$seed" 2>/dev/null
  mkdir -p "$seed/.sous/workflows"
  cat >"$seed/.sous/workflows/hold.yaml" <<EOF
description: Holds its run until the proof releases it, by the delivery's id.
steps:
  - id: hold
    run: |
      id=\$(node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).id))' "\$SOUS_ATTACHED/event.json")
      echo "began \$id"
      touch "$BEGAN/\$id"
      for i in \$(seq 1 600); do
        if [ -f "$RELEASE/\$id" ]; then echo "released \$id"; exit 0; fi
        sleep 0.2
      done
      echo "no release for \$id in 120 seconds"
      exit 1
EOF
  printf '%s\n' "$triggers" >"$seed/.sous/triggers.yaml"
  echo "# The project of the queue proof." >"$seed/README.md"
  git -C "$seed" add -A
  git -C "$seed" commit -q -m "the hold workflow and its triggers"
  git -C "$seed" push -q origin trunk 2>/dev/null
  git clone -q "$bare" "$PROJECT" 2>/dev/null
  note "triggers.yaml:"
  sed 's/^/       /' "$PROJECT/.sous/triggers.yaml"
  same setup "the remote's default branch" "$(git -C "$bare" symbolic-ref --short HEAD)" trunk
  same setup "the project's origin" "$(git -C "$PROJECT" remote get-url origin)" "$bare"
  local found
  found=$(grep -rl concurrency "$SOUS_HOME" "$PROJECT/.sous" 2>/dev/null | tr '\n' ' ')
  note "files that name concurrency: ${found:-none}"
  if [ -e "$PROJECT/.sous/config.json" ]; then note "the project has .sous/config.json"; else note "the project has no .sous/config.json"; fi

  (cd "$PROJECT" && exec node "$SOUS_JS" serve --no-open --port "$PORT") >"$WORLD/serve.out" 2>&1 &
  SERVER_PID=$!
  ALL_PIDS="$ALL_PIDS $SERVER_PID"
  URL=
  for _ in $(seq 1 60); do
    if [ -f "$SOUS_HOME/server.json" ]; then
      URL=$(jq -r '.url // empty' "$SOUS_HOME/server.json" 2>/dev/null)
      API_TOKEN=$(jq -r '.token // empty' "$SOUS_HOME/server.json" 2>/dev/null)
      [ -n "$URL" ] && curl -sf --max-time 2 -H "Authorization: Bearer $API_TOKEN" "$URL/api/v1/health" >/dev/null && break
    fi
    sleep 0.5
  done
  if [ -z "$URL" ]; then
    fail setup "sous serve answered within 30 seconds"
    cat "$WORLD/serve.out"
    finish
  fi
  same setup "server.json names the server this script started" "$(jq -r .pid "$SOUS_HOME/server.json")" "$SERVER_PID"
  note "sous serve, pid $SERVER_PID, at $URL"

  local out code
  out=$(sous trigger on --all 2>&1)
  code=$?
  echo "$out" | sed 's/^/       /'
  same setup "sous trigger on --all exits 0" "$code" 0
  LIST_JSON=$(sous trigger list --json)
  same setup "sous trigger list --json exits 0" "$?" 0
  HASH=$(node -e 'console.log(require("crypto").createHash("sha256").update(require("fs").realpathSync(process.argv[1])).digest("hex").slice(0,8))' "$PROJECT")
  : >"$WORLD/answers.txt"
}

sous() { (cd "$PROJECT" && node "$SOUS_JS" "$@"); }
api() { curl -s --max-time 30 -H "Authorization: Bearer $API_TOKEN" "$URL/api/v1/$1"; }
address() { jq -r --arg n "$1" '.[] | select(.name == $n) | .address // empty' <<<"$LIST_JSON"; }
# The status of a run, as GET /runs/<id> gives it.
status_of() { api "runs/$1" | jq -r '.status // "none"'; }
# The statuses of the given runs, as sous status --json gives them, counted: "queued 2 running 3".
status_counts() {
  local ids=$1
  sous status --json | jq -r --arg ids "$ids" '($ids | split(" ") | map(select(. != ""))) as $mine | [.[] | select(.id as $i | $mine | index($i)) | .status] | group_by(.) | map("\(.[0]) \(length)") | join(" ")'
}
# The status events of a run, in order, from GET /runs/<id>/events.
# It prints "unread" when the call gives no list of events, so a check never passes on nothing.
status_events() { api "runs/$1/events" | jq -r 'if type == "array" and length > 0 then [.[] | select(.kind == "status") | .status] | join(" ") else "unread" end' 2>/dev/null || echo unread; }
# wait_for <seconds> <command...>: runs the command every half second until it succeeds.
wait_for() {
  local limit=$1 i
  shift
  for i in $(seq 1 $((limit * 2))); do "$@" && return 0; sleep 0.5; done
  return 1
}
is_status() { [ "$(status_of "$1")" = "$2" ]; }
release() { touch "$RELEASE/$1"; note "released delivery $1"; }

# post <file for the answer> <url> <delivery id> <body>: one webhook delivery with the bearer.
post() {
  curl -s --max-time 60 -o "$1.body" -w '%{http_code}' -X POST \
    -H 'Content-Type: application/json' -H "Authorization: Bearer $BEARER" -H "X-Delivery-Id: $3" \
    --data-binary "$4" "$2" >"$1.code"
  echo $? >"$1.exit"
}

# check_log <tag> <file of expected lines {delivery, trigger, outcome, run}>: gate 7 against
# sous trigger log --json and the plain sous trigger log.
check_log() {
  local tag=$1 expected=$2 log_json log_plain code
  echo
  echo "== sous trigger log --json"
  log_json=$(sous trigger log --json --limit 500)
  code=$?
  same "$tag" "sous trigger log --json exits 0" "$code" 0
  echo "$log_json" | jq -c '.[]' | sed 's/^/     /'
  printf '%s\n' "$log_json" >"$WORLD/log.json"
  same "$tag" "the log has exactly one line per delivery sent" "$(jq length <<<"$log_json")" "$(jq -s length "$expected")"
  while read -r want; do
    local d t o r lines
    d=$(jq -r .delivery <<<"$want")
    t=$(jq -r .trigger <<<"$want")
    o=$(jq -r .outcome <<<"$want")
    r=$(jq -r .run <<<"$want")
    lines=$(jq -c --arg d "$d" '[.[] | select(.delivery == $d)]' <<<"$log_json")
    same "$tag" "delivery $d: log lines" "$(jq length <<<"$lines")" 1
    same "$tag" "delivery $d: the line's trigger, the outcome its answer gave, and its run" \
      "$(jq -r '.[0] | "\(.trigger) \(.outcome) \(.run // "-")"' <<<"$lines")" "$t $o $r"
    same "$tag" "delivery $d: the line's run status now" "$(jq -r '.[0].status // "-"' <<<"$lines")" done
    local happened
    happened=$([ "$(first_status "$r")" = queued ] && echo queued || echo started)
    same "$tag" "delivery $d: the line's outcome is what happened to its run (its first status event)" "$(jq -r '.[0].outcome' <<<"$lines")" "$happened"
  done < <(jq -c . "$expected")

  echo
  echo "== sous trigger log"
  log_plain=$(sous trigger log --limit 500)
  code=$?
  same "$tag" "sous trigger log exits 0" "$code" 0
  echo "$log_plain" | sed 's/^/     /'
  printf '%s\n' "$log_plain" >"$WORLD/log.txt"
  same "$tag" "the plain log has as many deliveries as the JSON log" "$(grep -v '^ ' <<<"$log_plain" | grep -c .)" "$(jq length <<<"$log_json")"
  while read -r want; do
    local d t o r
    d=$(jq -r .delivery <<<"$want")
    t=$(jq -r .trigger <<<"$want")
    o=$(jq -r .outcome <<<"$want")
    r=$(jq -r .run <<<"$want")
    if grep -E "  $t  $d  $o  run $r( |$)" <<<"$log_plain" >/dev/null; then
      pass "$tag" "the plain log shows delivery $d: $t, $o, run $r"
    else
      fail "$tag" "the plain log shows '$t  $d  $o  run $r'"
    fi
  done < <(jq -c . "$expected")
}

# check_secret <tag>: the bearer's value is in no answer, log line, server output or run file.
check_secret() {
  local found=""
  grep -qF -- "$BEARER" "$WORLD/answers.txt" && found="$found answers"
  grep -qF -- "$BEARER" "$WORLD/log.json" && found="$found trigger-log-json"
  grep -qF -- "$BEARER" "$WORLD/log.txt" && found="$found trigger-log"
  grep -qF -- "$BEARER" "$WORLD/serve.out" && found="$found serve-output"
  grep -rqF -- "$BEARER" "$SOUS_HOME/triggers" && found="$found triggers-folder"
  grep -rqF -- "$BEARER" "$SOUS_HOME/runs" && found="$found runs-folder (events, outputs, worker.log)"
  if [ -z "$found" ]; then pass "$1" "the bearer's value is in no answer, log line, server output or run file"; else fail "$1" "the bearer's value appears in:$found"; fi
}

########################################################################################
# Part 1. Five deliveries at once, on the default cap of 3.

make_world part-1 "triggers:
  hold-hook:
    webhook:
      bearer: QA_BEARER
    workflow: hold"
HOOK=$(address hold-hook)
note "the hook's address: $HOOK"
[ -n "$HOOK" ] || { fail setup "the trigger hold-hook has an address"; finish; }

echo
echo "== 1. five deliveries at the same moment"
IDS="d1 d2 d3 d4 d5"
A=$WORLD/answers
mkdir -p "$A"
CURLS=""
for d in $IDS; do
  post "$A/$d" "$HOOK" "$d" "{\"n\":\"$d\"}" &
  CURLS="$CURLS $!"
done
# Only the five requests: a bare wait would also wait for the server and the log's tee.
wait $CURLS
EXPECTED=$WORLD/expected.jsonl
: >"$EXPECTED"
ALL_RUNS=""
for d in $IDS; do
  body=$(cat "$A/$d.body")
  printf '%s\n' "$body" >>"$WORLD/answers.txt"
  echo "     POST $d -> curl exit $(cat "$A/$d.exit"), HTTP $(cat "$A/$d.code"), body $body"
  same 4 "1. delivery $d: HTTP status" "$(cat "$A/$d.code")" 202
  run=$(jq -r '.run // empty' <<<"$body")
  outcome=$(jq -r '.outcome // "-"' <<<"$body")
  if [ -n "$run" ]; then pass 4 "1. delivery $d: the answer names a run, $run"; else fail 4 "1. delivery $d: the answer names a run"; fi
  ALL_RUNS="$ALL_RUNS $run"
  printf '{"delivery":"%s","trigger":"hold-hook","outcome":"%s","run":"%s"}\n' "$d" "$outcome" "$run" >>"$EXPECTED"
done
same 4 "1. answers with outcome started" "$(grep -c '"outcome":"started"' "$WORLD/answers.txt")" 3
same 4 "1. answers with outcome queued" "$(grep -c '"outcome":"queued"' "$WORLD/answers.txt")" 2
same 4 "1. distinct runs" "$(tr ' ' '\n' <<<"$ALL_RUNS" | grep -c .)/$(tr ' ' '\n' <<<"$ALL_RUNS" | grep . | sort -u | wc -l | tr -d ' ')" "5/5"
run_of() { jq -r --arg d "$1" 'select(.delivery == $d) | .run' "$EXPECTED"; }
# Which runs the dispatcher queued, from the runs themselves rather than from the answers: a run
# whose first status event is `queued` (design 8.6). The queued ones in the order the runs were
# made, which is the order the queue took them in (design 9.4).
first_status() { api "runs/$1/events" | jq -r 'if type == "array" then [.[] | select(.kind == "status") | .status] | first // "none" else "unread" end' 2>/dev/null || echo unread; }
QUEUED_IDS=""
STARTED_IDS=""
for d in $IDS; do
  run=$(run_of "$d")
  [ -n "$run" ] || continue
  if [ "$(first_status "$run")" = queued ]; then
    QUEUED_IDS="$QUEUED_IDS $(jq -r .createdAt "$SOUS_HOME/runs/$run/run.json")/$d"
  else
    STARTED_IDS="$STARTED_IDS $d"
  fi
done
QUEUED_IDS=$(tr ' ' '\n' <<<"$QUEUED_IDS" | grep . | sort | sed 's|.*/||' | tr '\n' ' ')
read -r Q1 Q2 <<<"$QUEUED_IDS"
read -r S1 S2 S3 <<<"$STARTED_IDS"
note "the runs' own events: began at once $STARTED_IDS; queued, in the order made: $QUEUED_IDS"
same 4 "1. runs the dispatcher queued (a first status event queued)" "$(wc -w <<<"$QUEUED_IDS" | tr -d ' ')" 2
same 4 "1. runs that began at once" "$(wc -w <<<"$STARTED_IDS" | tr -d ' ')" 3
for d in $IDS; do
  answered=$(jq -r --arg d "$d" 'select(.delivery == $d) | .outcome' "$EXPECTED")
  case " $QUEUED_IDS " in *" $d "*) happened=queued ;; *) happened=started ;; esac
  same 4 "1. delivery $d: the answer's outcome is what happened to its run" "$answered" "$happened"
done
Q1_RUN=$(run_of "$Q1")
Q2_RUN=$(run_of "$Q2")
note "the queued runs: $Q1 is $Q1_RUN, $Q2 is $Q2_RUN"
note "queue.json: $(jq -c . "$SOUS_HOME/queue.json" 2>/dev/null)"
same 9.4 "1. queue.json holds the two queued runs, in the order they were made" "$(jq -r '.[].id' "$SOUS_HOME/queue.json" 2>/dev/null | tr '\n' ' ' | sed 's/ $//')" "$Q1_RUN $Q2_RUN"

echo
echo "== 2. while the three are held"
for d in $STARTED_IDS; do
  if wait_for 20 test -e "$BEGAN/$d"; then pass 4 "2. the step of started delivery $d began"; else fail 4 "2. the step of started delivery $d began within 20 s"; fi
done
sleep 3
STATUS_JSON=$(sous status --json)
same 4 "2. sous status --json exits 0" "$?" 0
printf '%s\n' "$STATUS_JSON" >"$WORLD/status-held.json"
jq -c '.[] | {id, status, title}' <<<"$STATUS_JSON" | sed 's/^/     /'
same 4 "2. the five runs by status (sous status --json)" "$(status_counts "$ALL_RUNS")" "queued 2 running 3"
same 4 "2. the five runs in all" "$(jq --arg ids "$ALL_RUNS" '($ids | split(" ") | map(select(. != ""))) as $m | [.[] | select(.id as $i | $m | index($i))] | length' <<<"$STATUS_JSON")" 5
for d in $Q1 $Q2; do
  same 4 "2. the step of queued delivery $d has not begun" "$(test -e "$BEGAN/$d" && echo began || echo not-begun)" not-begun
done
WORKTREES=$(git -C "$PROJECT" worktree list --porcelain | grep '^worktree ' | sed 's/^worktree //')
note "git worktree list of the project:"
sed 's/^/       /' <<<"$WORKTREES"
REAL_PROJECT=$(cd "$PROJECT" && pwd -P)
for d in $Q1 $Q2; do
  run=$(run_of "$d")
  rec=$SOUS_HOME/runs/$run/run.json
  note "8.6: run $run of $d: $(jq -c '{status, folder, place, branch, startCommit, start, group}' "$rec")"
  same 8.6 "2. queued run $run: its folder is the project's" "$(jq -r .folder "$rec")" "$REAL_PROJECT"
  same 8.6 "2. queued run $run: no branch and no startCommit yet" "$(jq -r '"\(.branch // "none") \(.startCommit // "none")"' "$rec")" "none none"
  same 8.6 "2. queued run $run: no worktree of the project names it" "$(grep -c "$run" <<<"$WORKTREES")" 0
done
for d in $STARTED_IDS; do
  run=$(run_of "$d")
  folder=$(jq -r .folder "$SOUS_HOME/runs/$run/run.json")
  if grep -qxF "$folder" <<<"$WORKTREES"; then pass 8.6 "2. running run $run works in a worktree of its own: $folder"; else fail 8.6 "2. running run $run works in a worktree of its own: '$folder' is not a worktree of the project"; fi
done

# The place in the queue: the webhook's answer gives none, so this asks through `sous run`, which
# prints how many runs are ahead (design 8.6), then takes that run out of the queue with sous stop.
echo
echo "== 2. sous run while the project is full"
RUN_ERR=$WORLD/sous-run.err
EXTRA=$(sous run hold 2>"$RUN_ERR")
code=$?
note "sous run hold exited $code, printed '$EXTRA', and on stderr: $(cat "$RUN_ERR")"
same 8.6 "2. sous run hold exits 0" "$code" 0
same 8.6 "2. sous run prints how many runs are ahead" "$(cat "$RUN_ERR")" "Run $EXTRA waits for a slot, with 2 runs ahead of it."
same 8.6 "2. the extra run is queued" "$(status_of "$EXTRA")" queued
out=$(sous stop "$EXTRA" 2>&1)
code=$?
note "sous stop $EXTRA exited $code: $out"
same 8.6 "2. sous stop takes the extra run out of the queue: exit code" "$code" 0
same 8.6 "2. the extra run is stopped" "$(status_of "$EXTRA")" stopped
same 4 "2. after the stop, the five runs by status" "$(status_counts "$ALL_RUNS")" "queued 2 running 3"

echo
echo "== 3. release one running run"
release "$S1"
if wait_for 10 is_status "$Q1_RUN" running; then
  pass 4 "3. within 10 s, $Q1_RUN, the run queued first ($Q1), is running"
else
  fail 4 "3. within 10 s, $Q1_RUN, the run queued first ($Q1), is running: it is $(status_of "$Q1_RUN")"
fi
wait_for 10 is_status "$(run_of "$S1")" done
same 4 "3. the released run $(run_of "$S1") is done" "$(status_of "$(run_of "$S1")")" done
same 9.4 "3. the run queued second is still queued" "$(status_of "$Q2_RUN")" queued
same 4 "3. three working and one queued" "$(status_counts "$ALL_RUNS")" "done 1 queued 1 running 3"
if wait_for 20 test -e "$BEGAN/$Q1"; then pass 4 "3. the step of $Q1 began"; else fail 4 "3. the step of $Q1 began within 20 s"; fi
note "8.6: run $Q1_RUN once begun: $(jq -c '{status, folder, place, branch, startCommit}' "$SOUS_HOME/runs/$Q1_RUN/run.json")"
folder=$(jq -r .folder "$SOUS_HOME/runs/$Q1_RUN/run.json")
if [ "$folder" != "$REAL_PROJECT" ] && [ -d "$folder" ]; then pass 8.6 "3. the begun run has a worktree of its own: $folder"; else fail 8.6 "3. the begun run has a worktree of its own: '$folder'"; fi

echo
echo "== 4. release a second running run"
release "$S2"
if wait_for 10 is_status "$Q2_RUN" running; then
  pass 4 "4. within 10 s, $Q2_RUN, the last queued run ($Q2), is running"
else
  fail 4 "4. within 10 s, $Q2_RUN, the last queued run ($Q2), is running: it is $(status_of "$Q2_RUN")"
fi
wait_for 10 is_status "$(run_of "$S2")" done
same 4 "4. no run is queued now" "$(status_counts "$ALL_RUNS")" "done 2 running 3"
same 4 "4. the queue file holds no entry" "$(jq length "$SOUS_HOME/queue.json" 2>/dev/null || echo missing)" 0
if wait_for 20 test -e "$BEGAN/$Q2"; then pass 4 "4. the step of $Q2 began"; else fail 4 "4. the step of $Q2 began within 20 s"; fi

echo
echo "== 5. release every run"
for d in $IDS; do release "$d"; done
for run in $ALL_RUNS; do
  out=$(sous wait "$run" --timeout 60 --json)
  code=$?
  same 4 "5. sous wait $run exits 0 (done)" "$code" 0
done
same 4 "5. the five runs by status" "$(status_counts "$ALL_RUNS")" "done 5"
for d in $IDS; do
  run=$(run_of "$d")
  events=$(status_events "$run")
  note "5. the status events of $run ($d): $events"
  printf '%s %s: %s\n' "$d" "$run" "$events" >>"$WORLD/status-events.txt"
  if [ "$d" = "$Q1" ] || [ "$d" = "$Q2" ]; then
    case " $events " in
    *" queued "*"running "*) pass 4 "5. $run waited: its events show queued, then running: '$events'" ;;
    *) fail 4 "5. $run waited: its events show queued, then running: '$events'" ;;
    esac
  else
    case " $events " in
    *" queued "* | " unread ") fail 4 "5. $run began at once: its events have no queued: '$events'" ;;
    *) pass 4 "5. $run began at once: its events have no queued: '$events'" ;;
    esac
  fi
done

check_log 7 "$EXPECTED"
check_secret 7
cp "$WORLD/log.json" "$PROOF_DIR/$NAME.part-1-log.json" 2>/dev/null
stop_server

########################################################################################
# Part 2. A trigger at its cap does not hold back another trigger (design 9.4, choice 9).

make_world part-2 "triggers:
  capped:
    webhook:
      bearer: QA_BEARER
    workflow: hold
    concurrency: 1

  open:
    webhook:
      bearer: QA_BEARER
    workflow: hold"
CAPPED=$(address capped)
OPEN=$(address open)
note "capped: $CAPPED; open: $OPEN"
[ -n "$CAPPED" ] && [ -n "$OPEN" ] || { fail setup "both triggers have an address"; finish; }

EXPECTED=$WORLD/expected.jsonl
: >"$EXPECTED"
A=$WORLD/answers
mkdir -p "$A"
P2_RUNS=""
# send <trigger> <url> <delivery> <outcome wanted>
send() {
  post "$A/$3" "$2" "$3" "{\"n\":\"$3\"}"
  local body run outcome
  body=$(cat "$A/$3.body")
  printf '%s\n' "$body" >>"$WORLD/answers.txt"
  echo "     POST $1 $3 -> curl exit $(cat "$A/$3.exit"), HTTP $(cat "$A/$3.code"), body $body"
  run=$(jq -r '.run // empty' <<<"$body")
  outcome=$(jq -r '.outcome // "-"' <<<"$body")
  same 9.4 "delivery $3 to $1: HTTP status" "$(cat "$A/$3.code")" 202
  same 9.4 "delivery $3 to $1: outcome" "$outcome" "$4"
  if [ -n "$run" ]; then pass 9.4 "delivery $3 to $1: the answer names a run, $run"; else fail 9.4 "delivery $3 to $1: the answer names a run"; fi
  P2_RUNS="$P2_RUNS $run"
  printf '{"delivery":"%s","trigger":"%s","outcome":"%s","run":"%s"}\n' "$3" "$1" "$outcome" "$run" >>"$EXPECTED"
}

echo
echo "== two deliveries to capped, then one to open"
send capped "$CAPPED" a1 started
send capped "$CAPPED" a2 queued
send open "$OPEN" b1 started
A1_RUN=$(run_of a1)
A2_RUN=$(run_of a2)
B1_RUN=$(run_of b1)
for run in $A1_RUN $A2_RUN $B1_RUN; do
  note "run $run: $(jq -c '{status, group, folder}' "$SOUS_HOME/runs/$run/run.json")"
done
same 9.1 "a2's run is in capped's group with cap 1" "$(jq -c .group "$SOUS_HOME/runs/$A2_RUN/run.json")" "{\"name\":\"trigger:$HASH#capped\",\"cap\":1}"
same 9.1 "b1's run is in no group of its own" "$(jq -c '.group // "none"' "$SOUS_HOME/runs/$B1_RUN/run.json")" '"none"'
for d in a1 b1; do
  if wait_for 20 test -e "$BEGAN/$d"; then pass 9.4 "the step of $d began"; else fail 9.4 "the step of $d began within 20 s"; fi
done
sleep 3
same 9.4 "a2 still waits while b1 runs: a1, a2, b1" "$(status_of "$A1_RUN") $(status_of "$A2_RUN") $(status_of "$B1_RUN")" "running queued running"
same 9.4 "the step of a2 has not begun" "$(test -e "$BEGAN/a2" && echo began || echo not-begun)" not-begun

echo
echo "== release a1"
release a1
if wait_for 10 is_status "$A2_RUN" running; then pass 9.4 "within 10 s of a1's release, a2's run $A2_RUN is running"; else fail 9.4 "within 10 s of a1's release, a2's run $A2_RUN is running: it is $(status_of "$A2_RUN")"; fi
same 9.4 "a1's run ends done" "$(wait_for 10 is_status "$A1_RUN" done; status_of "$A1_RUN")" done
if wait_for 20 test -e "$BEGAN/a2"; then pass 9.4 "the step of a2 began"; else fail 9.4 "the step of a2 began within 20 s"; fi

echo
echo "== release every run"
for d in a1 a2 b1; do release "$d"; done
for run in $P2_RUNS; do
  sous wait "$run" --timeout 60 --json >/dev/null
  same 9.4 "sous wait $run exits 0 (done)" "$?" 0
done
same 9.4 "a2's status events show queued, then running" "$(status_events "$A2_RUN" | grep -oE 'queued|running' | tr '\n' ' ' | sed 's/ $//')" "queued running"
for run in $A1_RUN $B1_RUN; do
  events=$(status_events "$run")
  case " $events " in
  *" queued "* | " unread ") fail 9.4 "$run began at once: its events have no queued: '$events'" ;;
  *) pass 9.4 "$run began at once: its events have no queued: '$events'" ;;
  esac
done

check_log 7 "$EXPECTED"
check_secret 7
cp "$WORLD/log.json" "$PROOF_DIR/$NAME.part-2-log.json" 2>/dev/null
stop_server

echo
echo "== processes left"
left=""
for pid in $(left_pids | sort -u); do [ "$pid" != "$$" ] && left="$left $pid"; done
same setup "no process this script started is left" "${left:-none}" none

finish
