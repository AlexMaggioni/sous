#!/usr/bin/env bash
# Slice 5 QA, the conformance kit (triggers design 6.4 and 6.6), on the running product.
#
# Part A. `sous connector check test/connectors/stand-in` passes each of the kit's seven checks and
#         exits 0, and so does each first-party connector folder with its own recordings:
#         packages/connector-github, -gitlab, -jira, -linear and -clickup. Every one of them lists
#         poll, receive and report, so all seven checks apply to each, and none may be skipped.
#         For each folder the script runs the command as a person does (text) and with --json, and
#         checks the exit code, each check's status, and that every recording ran as a passed case.
# Part B. The kit can fail. Each break is made in a copy of the stand-in in the world, never in the
#         real folder, and the copy as it is passes first, so the failure comes from the break:
#           check 1  a case gives a secret that describe does not list;
#           check 2  a poll case's expect gives another kind than the connector answers;
#           check 3  the connector adds a random field to each delivery, so two runs differ;
#           check 4  the baseline poll's expect gives another cursor than the connector answers;
#           check 5  the restart poll gives again an id the case before it gave;
#           check 6  the connector's receive accepts any proof;
#           check 7  the report case's exchange gives another body than the connector sends.
#         Each broken copy must make `sous connector check` exit non-zero, mark that check failed,
#         and print a failure that names the check.
# Part C. Design 6.4, check 7: "Each exchange that is a POST, PUT or PATCH gives its body, and any
#         other must send none. The body rule holds for the exchanges of every case, poll cases
#         too." A copy of the Linear connector, whose poll calls POST /graphql, has the body taken
#         out of one poll exchange. By those words the kit must refuse it. For contrast, the same
#         break in the stand-in's report case is checked too.
# At the end the real stand-in folder must be as it was: the same hash of its files, and no change
# in git.
#
# The world is a fresh temporary folder: a HOME and a sous home of their own, no token of Claude
# Code, Codex or Anthropic, and `sous serve` on a free port (never 4318 or 4319). Each check prints
# PASS or FAIL with its tag (A, B, C or setup). A failed check makes the script exit 1. Every wait
# is bounded. A trap stops the server by its process id, stops any process the script started that
# is left, and removes the world, also when a check fails. KEEP_WORLD=1 keeps it.
#
#   bash docs/proof/triggers/slice-5/kit.sh
#
# CODE names the checkout to run (default: this repository's root), PORT the server's port (default:
# a free one). The output goes to kit.log beside the script, or kit$SUFFIX.log when SUFFIX is set,
# such as SUFFIX=-pass-2.

set -uo pipefail

PROOF_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=${CODE:-$(cd "$PROOF_DIR/../../../.." && pwd)}
SOUS_JS=$ROOT/packages/cli/dist/cli.js
STAND_IN=$ROOT/test/connectors/stand-in
NAME=kit${SUFFIX:-}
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
  SOUS_HOME SOUS_MEMBER SOUS_RUN_ID SOUS_ENTRY SOUS_BIN NODE_TEST_CONTEXT GIT_DIR GIT_WORK_TREE \
  STAND_IN_TOKEN STAND_IN_WEBHOOK_SECRET GITHUB_TOKEN GH_TOKEN GITLAB_TOKEN JIRA_TOKEN \
  LINEAR_API_KEY CLICKUP_TOKEN; do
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

WORLD=$(mktemp -d "${TMPDIR:-/tmp}/sous-qa5-kit.XXXXXX")
WORLD=$(cd "$WORLD" && pwd -P)
export HOME=$WORLD/user
export SOUS_HOME=$WORLD/sous-home
export SOUS_NOTIFY_LOG=$WORLD/notifications.jsonl
export XDG_CONFIG_HOME=$HOME/.config XDG_DATA_HOME=$HOME/.local/share XDG_CACHE_HOME=$HOME/.cache
export GIT_CONFIG_NOSYSTEM=1
mkdir -p "$HOME" "$SOUS_HOME" "$WORLD/copies" "$WORLD/out"

SERVER_PID=
ALL_PIDS=""

stop_server_pid() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null
    for _ in $(seq 1 20); do kill -0 "$SERVER_PID" 2>/dev/null || break; sleep 0.5; done
    kill -0 "$SERVER_PID" 2>/dev/null && kill -9 "$SERVER_PID" 2>/dev/null
    echo "--   stopped the server $SERVER_PID"
  fi
  SERVER_PID=
}

# The processes this script started that still live: by the ids it saw, and any process whose
# command line names the world (new on each run).
left_pids() {
  local pid
  for pid in $(echo "$ALL_PIDS" | tr ' ' '\n' | sort -u); do kill -0 "$pid" 2>/dev/null && echo "$pid"; done
  ps -axo pid=,command= | grep -F -e "$WORLD" | grep -v -e "grep -F" | awk '{print $1}'
}

cleanup() {
  local code=$? left="" pid
  trap - EXIT
  stop_server_pid
  SERVER_PID=$(jq -r '.pid // empty' "$SOUS_HOME/server.json" 2>/dev/null)
  stop_server_pid
  for pid in $(left_pids | sort -u); do
    [ "$pid" = "$$" ] && continue
    kill "$pid" 2>/dev/null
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

PORT=${PORT:-$(free_port)}
while [ "$PORT" = 4318 ] || [ "$PORT" = 4319 ]; do PORT=$(free_port); done
printf '{\n  "port": %s\n}\n' "$PORT" >"$SOUS_HOME/config.json"
echo "world: $WORLD, server port $PORT"

# The real stand-in before the run: a hash of its files, node_modules left out.
tree_hash() { (cd "$1" && find . -path ./node_modules -prune -o -type f -print | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256 | cut -d' ' -f1); }
STAND_IN_HASH=$(tree_hash "$STAND_IN")
note "the stand-in's files hash to $STAND_IN_HASH"

(cd "$WORLD" && exec node "$SOUS_JS" serve --no-open --port "$PORT") >"$WORLD/serve.out" 2>&1 &
SERVER_PID=$!
ALL_PIDS="$ALL_PIDS $SERVER_PID"
URL=
for _ in $(seq 1 60); do
  if [ -f "$SOUS_HOME/server.json" ]; then
    URL=$(jq -r '.url // empty' "$SOUS_HOME/server.json" 2>/dev/null)
    TOKEN=$(jq -r '.token // empty' "$SOUS_HOME/server.json" 2>/dev/null)
    [ -n "$URL" ] && curl -sf --max-time 2 -H "Authorization: Bearer $TOKEN" "$URL/api/v1/health" >/dev/null && break
  fi
  URL=
  sleep 0.5
done
if [ -z "$URL" ]; then
  fail setup "sous serve answered within 30 seconds"
  cat "$WORLD/serve.out"
  finish
fi
pass setup "sous serve, pid $SERVER_PID, answers at $URL"
same setup "the server's address is on the world's port" "${URL##*:}" "$PORT"

# kit <folder> <out name>: runs `sous connector check` on the folder as text and as JSON. The
# exit codes go to $WORLD/out/<name>.text.code and .json.code. Each call is bounded at 300 seconds.
bounded() { perl -e 'alarm shift; exec @ARGV' "$@"; }
kit() {
  (cd "$WORLD" && bounded 300 node "$SOUS_JS" connector check "$1") >"$WORLD/out/$2.text" 2>&1
  echo $? >"$WORLD/out/$2.text.code"
  (cd "$WORLD" && bounded 300 node "$SOUS_JS" connector check "$1" --json) >"$WORLD/out/$2.json" 2>"$WORLD/out/$2.json.err"
  echo $? >"$WORLD/out/$2.json.code"
}
show() { sed 's/^/     | /' "$WORLD/out/$1.text" | cut -c1-400; }

########################################################################################
# Part A. The stand-in and the first-party connectors pass.

check_passes() {
  local tag=$1 folder=$2 name=$3 n status cases recordings
  kit "$folder" "$name"
  note "sous connector check ${folder#"$ROOT"/}"
  show "$name"
  same "$tag" "$name: sous connector check exits" "$(cat "$WORLD/out/$name.text.code")" 0
  same "$tag" "$name: sous connector check --json exits" "$(cat "$WORLD/out/$name.json.code")" 0
  same "$tag" "$name: the report is ok" "$(jq -r .ok "$WORLD/out/$name.json" 2>/dev/null || echo unread)" true
  same "$tag" "$name: the report lists checks" "$(jq -c '[.checks[].check]' "$WORLD/out/$name.json" 2>/dev/null || echo unread)" "[1,2,3,4,5,6,7]"
  for n in 1 2 3 4 5 6 7; do
    status=$(jq -r --argjson n "$n" '.checks[] | select(.check == $n) | .status' "$WORLD/out/$name.json" 2>/dev/null || echo unread)
    same "$tag" "$name: check $n passed (JSON)" "$status" passed
    if grep -qE "^check $n  passed  " "$WORLD/out/$name.text"; then
      pass "$tag" "$name: the text prints check $n passed"
    else
      fail "$tag" "$name: the text prints check $n passed"
    fi
  done
  recordings=$(cd "$folder/recordings" && ls *.json | LC_ALL=C sort | jq -R . | jq -sc .)
  cases=$(jq -c '[.cases[].file] | sort' "$WORLD/out/$name.json" 2>/dev/null || echo unread)
  same "$tag" "$name: a case for each of its $(echo "$recordings" | jq length) recordings" "$cases" "$recordings"
  same "$tag" "$name: every case passed" "$(jq -r '[.cases[] | select(.status != "passed") | .file] | join(" ")' "$WORLD/out/$name.json" 2>/dev/null || echo unread)" ""
  same "$tag" "$name: no failure" "$(jq -r '.failures | length' "$WORLD/out/$name.json" 2>/dev/null || echo unread)" 0
}

echo
echo "== Part A: the stand-in and the first-party connectors pass the kit"
check_passes A "$STAND_IN" stand-in
for one in github gitlab jira linear clickup; do
  check_passes A "$ROOT/packages/connector-$one" "$one"
done

########################################################################################
# Part B. Each check fails on a copy of the stand-in broken in what it covers.

# copy_stand_in <name>: a copy of the stand-in in the world, its link to the connector helper
# pointed at this checkout's. Prints the copy's folder.
copy_stand_in() {
  local to=$WORLD/copies/$1
  mkdir -p "$to"
  (cd "$STAND_IN" && find . -path ./node_modules -prune -o -type f -print | cpio -pdm "$to" 2>/dev/null)
  mkdir -p "$to/node_modules/@sous-run"
  ln -s "$ROOT/packages/connector" "$to/node_modules/@sous-run/connector"
  echo "$to"
}
# edit_json <file> <jq program>: changes a recording in a copy.
edit_json() { jq "$2" "$1" >"$1.new" && mv "$1.new" "$1"; }

# check_fails <tag> <name> <check> <what was broken>
check_fails() {
  local tag=$1 name=$2 n=$3 status
  kit "$WORLD/copies/$name" "$name"
  note "$name: $4"
  show "$name"
  local code
  code=$(cat "$WORLD/out/$name.text.code")
  if [ "$code" != 0 ]; then pass "$tag" "$name: sous connector check exits non-zero ($code)"; else fail "$tag" "$name: sous connector check exits non-zero (got 0)"; fi
  code=$(cat "$WORLD/out/$name.json.code")
  if [ "$code" != 0 ]; then pass "$tag" "$name: sous connector check --json exits non-zero ($code)"; else fail "$tag" "$name: sous connector check --json exits non-zero (got 0)"; fi
  same "$tag" "$name: the report is not ok" "$(jq -r .ok "$WORLD/out/$name.json" 2>/dev/null || echo unread)" false
  status=$(jq -r --argjson n "$n" '.checks[] | select(.check == $n) | .status' "$WORLD/out/$name.json" 2>/dev/null || echo unread)
  same "$tag" "$name: check $n failed (JSON)" "$status" failed
  if grep -qE "^check $n  failed  " "$WORLD/out/$name.text"; then
    pass "$tag" "$name: the text prints check $n failed"
  else
    fail "$tag" "$name: the text prints check $n failed"
  fi
  if grep -E "^failure: " "$WORLD/out/$name.text" | grep -qE "(check $n:|checks ([0-9]+, )*([0-9]+ and )?$n:|checks $n and )"; then
    pass "$tag" "$name: a failure names check $n"
  else
    fail "$tag" "$name: a failure names check $n"
  fi
}

echo
echo "== Part B: each check fails on a copy of the stand-in broken in what it covers"
C=$(copy_stand_in as-is)
check_passes B "$C" as-is

C=$(copy_stand_in break-1)
edit_json "$C/recordings/11-receive-labeled.json" '.secrets.EXTRA_SECRET = "x"'
check_fails B break-1 1 "11-receive-labeled.json gives the secret EXTRA_SECRET, which describe does not list"

C=$(copy_stand_in break-2)
edit_json "$C/recordings/03-poll-restart.json" '.expect.deliveries[0].kind = "unlabeled"'
check_fails B break-2 2 "03-poll-restart.json expects the kind unlabeled where the connector answers labeled"

C=$(copy_stand_in break-3)
perl -0pi -e 's/const fields = \{ state: ticket\.state \};/const fields = { state: ticket.state, nonce: String(Math.random()) };/' "$C/connector.mjs"
same B "break-3: the copy's connector adds a random field" "$(grep -c 'nonce: String(Math.random())' "$C/connector.mjs")" 1
check_fails B break-3 3 "the connector adds a random fields.nonce to each delivery"

C=$(copy_stand_in break-4)
edit_json "$C/recordings/01-poll-baseline.json" '.expect.cursor = "7"'
check_fails B break-4 4 "01-poll-baseline.json expects the cursor 7 where the connector answers 1"

C=$(copy_stand_in break-5)
E8=$(jq -c '.exchanges[0].response.body.events[] | select(.id == 8)' "$C/recordings/02-poll-kinds.json")
D8=$(jq -c '.expect.deliveries[] | select(.id == "8")' "$C/recordings/02-poll-kinds.json")
jq --argjson e "$E8" --argjson d "$D8" '.exchanges[0].response.body.events |= [$e] + . | .expect.deliveries |= [$d] + .' \
  "$C/recordings/03-poll-restart.json" >"$C/recordings/03-poll-restart.json.new" &&
  mv "$C/recordings/03-poll-restart.json.new" "$C/recordings/03-poll-restart.json"
same B "break-5: 03-poll-restart.json now gives the ids" "$(jq -c '[.expect.deliveries[].id]' "$C/recordings/03-poll-restart.json")" '["8","9"]'
check_fails B break-5 5 "03-poll-restart.json, from 02's cursor, gives again event 8, which 02-poll-kinds.json gave"

C=$(copy_stand_in break-6)
perl -0pi -e 's/if \(sent\.length !== good\.length \|\| !timingSafeEqual\(sent, good\)\) \{/if (false && (sent.length !== good.length || !timingSafeEqual(sent, good))) {/' "$C/connector.mjs"
same B "break-6: the copy's receive accepts any proof" "$(grep -c 'if (false && (sent.length' "$C/connector.mjs")" 1
check_fails B break-6 6 "the connector's receive accepts any signature"

C=$(copy_stand_in break-7)
edit_json "$C/recordings/30-report-comment.json" '.exchanges[0].request.body.text = "The run is done."'
check_fails B break-7 7 "30-report-comment.json expects another comment text than the connector sends"

########################################################################################
# Part C. Design 6.4, check 7: the body rule holds for poll cases too.

echo
echo "== Part C: the body rule of check 7 holds for the exchanges of every case, poll cases too"

# The same break in a report case, which the kit refuses, for contrast.
C=$(copy_stand_in report-no-body)
edit_json "$C/recordings/30-report-comment.json" 'del(.exchanges[0].request.body)'
kit "$C" report-no-body
note "report-no-body: 30-report-comment.json's POST exchange gives no body"
show report-no-body
code=$(cat "$WORLD/out/report-no-body.text.code")
if [ "$code" != 0 ]; then pass C "report-no-body: sous connector check exits non-zero ($code)"; else fail C "report-no-body: sous connector check exits non-zero (got 0)"; fi
same C "report-no-body: the report is not ok" "$(jq -r .ok "$WORLD/out/report-no-body.json" 2>/dev/null || echo unread)" false
if jq -r '.failures[]' "$WORLD/out/report-no-body.json" 2>/dev/null | grep -q '^30-report-comment.json: '; then
  pass C "report-no-body: a failure names 30-report-comment.json"
else
  fail C "report-no-body: a failure names 30-report-comment.json"
fi

# A copy of the Linear connector: its built program, its package.json and its recordings.
LIN=$WORLD/copies/linear-poll-no-body
mkdir -p "$LIN/node_modules/@sous-run"
cp -R "$ROOT/packages/connector-linear/package.json" "$ROOT/packages/connector-linear/dist" "$ROOT/packages/connector-linear/recordings" "$LIN/"
ln -s "$ROOT/packages/connector" "$LIN/node_modules/@sous-run/connector"
same C "linear-poll-no-body: 02-poll.json's exchange 2 is a POST with a body before the break" \
  "$(jq -r '.exchanges[1].request | "\(.method) \(.path) \(has("body"))"' "$LIN/recordings/02-poll.json")" "POST /graphql true"
edit_json "$LIN/recordings/02-poll.json" 'del(.exchanges[1].request.body)'
kit "$LIN" linear-poll-no-body
note "linear-poll-no-body: 02-poll.json's second exchange, a POST /graphql, gives no body"
show linear-poll-no-body
code=$(cat "$WORLD/out/linear-poll-no-body.text.code")
if [ "$code" != 0 ]; then pass C "linear-poll-no-body: sous connector check exits non-zero ($code)"; else fail C "linear-poll-no-body: sous connector check exits non-zero (got 0): a poll case whose POST exchange gives no body passes the kit"; fi
same C "linear-poll-no-body: the report is not ok" "$(jq -r .ok "$WORLD/out/linear-poll-no-body.json" 2>/dev/null || echo unread)" false
if jq -r '.failures[]' "$WORLD/out/linear-poll-no-body.json" 2>/dev/null | grep -q '^02-poll.json'; then
  pass C "linear-poll-no-body: a failure names 02-poll.json"
else
  fail C "linear-poll-no-body: a failure names 02-poll.json"
fi

########################################################################################
# The real stand-in is as it was.

echo
same setup "the real stand-in's files hash as before" "$(tree_hash "$STAND_IN")" "$STAND_IN_HASH"
same setup "git sees no change in the real stand-in" "$(git -C "$ROOT" status --porcelain -- test/connectors/stand-in | wc -l | tr -d ' ')" 0

finish
