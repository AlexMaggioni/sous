#!/usr/bin/env bash
# Gate 1: a call with no token gets 401, a call with another Host gets 403, and the same call with
# the token and the right Host works.
#
# `sous2 status` starts the home's server in the background on the world's port. Then curl sends
# the same calls three ways: with no token (and a wrong token), with the token and another Host
# (another name, another port, and a Host the server would take with the wrong port), and with the
# token and the right Host, as 127.0.0.1:<port> and as localhost:<port>. The calls are GET /health,
# GET /runs, POST /check and POST /runs, one of each method. The POST /runs that works starts a run
# of a script step, which the gate's last check sees done. Each answer's status and body is in the log.
#
#   bash docs/proof/steps/slice-3/gate-1.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa3/packages/cli2/dist/cli.js"}
GATE=1
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

cat >"$PROJECT/.sous/workflows/hello.yaml" <<'EOF'
name: hello
steps:
  - id: say
    run: echo hello from gate 1
EOF
commit_project hello

sous status >/dev/null
pid=$(server_pid)
url=$(server_field url)
token=$(server_field token)
same "the server's address" "$url" "http://127.0.0.1:$PORT"
check "the server $pid lives" alive "$pid"
cp "$SOUS_HOME/server.json" "$EVIDENCE/server.json"
same "server.json is readable by the user alone" "$(stat -f %Lp "$SOUS_HOME/server.json")" 600

# call <label> <method> <path> <body or -> [curl args...]: prints the status and the body, and sets CODE and BODY.
CODE=
BODY=
call() {
  local label=$1 method=$2 path=$3 body=$4
  shift 4
  local args=(-s -o "$WORLD/body" -w '%{http_code}' -X "$method" "$@")
  if [ "$body" != - ]; then args+=(-H 'content-type: application/json' --data "$body"); fi
  CODE=$(curl "${args[@]}" "http://127.0.0.1:$PORT/api/v1$path")
  BODY=$(cat "$WORLD/body")
  echo "--   $label: $method $path -> $CODE ${BODY:0:200}"
}

AUTH="authorization: Bearer $token"
CHECK_BODY="{\"project\":\"$PROJECT\",\"name\":\"hello\"}"
RUN_BODY="{\"project\":\"$PROJECT\",\"workflow\":\"hello\",\"inputs\":{}}"
GOOD_HOST="127.0.0.1:$PORT"

echo
echo "No token:"
for spec in "GET /health -" "GET /runs -" "POST /check $CHECK_BODY" "POST /runs $RUN_BODY"; do
  read -r method path body <<<"$spec"
  call "no token" "$method" "$path" "$body"
  same "$method $path with no token" "$CODE" 401
  call "wrong token" "$method" "$path" "$body" -H "authorization: Bearer not-the-token"
  same "$method $path with a wrong token" "$CODE" 401
done
same "no run started without the token" "$(ls "$SOUS_HOME/runs" 2>/dev/null | wc -l | tr -d ' ')" 0

echo
echo "The token and another Host:"
for host in "evil.example" "evil.example:$PORT" "127.0.0.1:$((PORT + 1))" "localhost:1" "127.0.0.2:$PORT"; do
  for spec in "GET /health -" "GET /runs -" "POST /check $CHECK_BODY" "POST /runs $RUN_BODY"; do
    read -r method path body <<<"$spec"
    call "Host $host" "$method" "$path" "$body" -H "$AUTH" -H "Host: $host"
    same "$method $path with the token and Host $host" "$CODE" 403
  done
done
same "no run started with another Host" "$(ls "$SOUS_HOME/runs" 2>/dev/null | wc -l | tr -d ' ')" 0

echo
echo "The token and the right Host:"
for host in "$GOOD_HOST" "localhost:$PORT"; do
  call "Host $host" GET /health - -H "$AUTH" -H "Host: $host"
  same "GET /health with the token and Host $host" "$CODE" 200
  same "its name" "$(jq -r .name <<<"$BODY")" sous
  same "its pid" "$(jq -r .pid <<<"$BODY")" "$pid"
  call "Host $host" GET /runs - -H "$AUTH" -H "Host: $host"
  same "GET /runs with the token and Host $host" "$CODE" 200
  same "its answer is a list" "$(jq -r type <<<"$BODY")" array
  call "Host $host" POST /check "$CHECK_BODY" -H "$AUTH" -H "Host: $host"
  same "POST /check with the token and Host $host" "$CODE" 200
  same "its problems" "$(jq -c .problems <<<"$BODY")" "[]"
done
call "Host $GOOD_HOST" POST /runs "$RUN_BODY" -H "$AUTH" -H "Host: $GOOD_HOST"
same "POST /runs with the token and the right Host" "$CODE" 200
RUN=$(jq -r .id <<<"$BODY")
RUNS+=("$RUN")
RUN_DIR=$SOUS_HOME/runs/$RUN
note "the run it started: $RUN"
wait_run "$RUN" 120
same "the run the call started is done" "$(jq -r .status <<<"$WAITED")" done
same "its result" "$(jq -r .result <<<"$WAITED")" "hello from gate 1"
keep_run run

# The same calls through curl's own Host, which names 127.0.0.1:<port>, and with no token, side by side.
echo
call "curl's own Host, no token" GET /runs -
same "GET /runs with curl's own Host and no token" "$CODE" 401
call "curl's own Host, the token" GET /runs - -H "$AUTH"
same "GET /runs with curl's own Host and the token" "$CODE" 200
same "it lists the run" "$(jq -r '.[0].id' <<<"$BODY")" "$RUN"

finish
