#!/usr/bin/env bash
# Slice 2 QA, the generic webhook: gate 5 and gate 7 of triggers design 14, on the running product.
#
# Gate 5. A repeated delivery starts nothing. A delivery from a bot starts nothing. A delivery with
#         a bad signature is refused.
# Gate 7. The delivery log gives, for each delivery the proof sent, the trigger it matched and what
#         happened. The proof checks a line for every delivery it sent, except a 404 for an address
#         no trigger has, which the design logs nowhere (4.2).
#
# The script builds a world in a fresh temporary folder: a HOME and a sous home of their own, no
# token of Claude Code, Codex or Anthropic, a free port (never 4318 or 4319), a project that is a git
# repository with one commit and a local bare remote `origin` (a triggered run starts `from` the
# remote, design 4.5 and 8.1), a workflow of one script step that copies $SOUS_ATTACHED/event.json
# into its output, and .sous/triggers.yaml with three webhook triggers, one per proof of 4.2. Each
# names its secret in the sous home's secrets.env. It runs `sous serve` in the background, then
# `sous trigger on --all`, and sends each delivery with curl to the address `sous trigger list`
# prints. After each delivery it reads the delivery log and the runs through the API, so each
# delivery is pinned to the log lines and runs it made. At the end it reads `sous trigger log
# --json` and the plain `sous trigger log`, and checks them against every delivery it sent.
#
# Each check prints PASS or FAIL with its tag: the gate it serves (5 or 7), the design section of a
# check outside the gates' words (4.2, 4.3), or setup. GATES lists the tags whose failure makes the
# script exit 1: "setup 5" by default, "setup 7" from gate-7-webhook.sh, and GATES=all for every
# check. The last lines count the checks and the failures of each tag. A trap stops the server it started, by its process id, and removes the
# world, also when a check fails. KEEP_WORLD=1 keeps the world for a look.
#
#   bash docs/proof/triggers/slice-2/gate-5-webhook.sh
#
# CODE names the checkout to run (default: this repository's root), PORT the server's port
# (default: a free one). The output goes to gate-5-webhook.log beside the script, or
# gate-5-webhook$SUFFIX.log when SUFFIX is set, such as SUFFIX=-pass-2.

set -uo pipefail

PROOF_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=${CODE:-$(cd "$PROOF_DIR/../../../.." && pwd)}
SOUS_JS=$ROOT/packages/cli/dist/cli.js
NAME=${PROOF_NAME:-gate-5-webhook}${SUFFIX:-}
GATES=${GATES:-setup 5}
LOG=$PROOF_DIR/$NAME.log
exec > >(tee "$LOG") 2>&1

echo "$NAME, $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo "code: $ROOT ($(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null))"
if [ ! -f "$SOUS_JS" ]; then
  echo "FAIL the built command $SOUS_JS is missing. Run pnpm install && pnpm build."
  exit 1
fi

# The markers of an agent session and every token, so nothing reaches a real account.
for name in CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_CHILD_SESSION \
  CLAUDE_CODE_SESSION_ATTENDED CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_MESSAGING_SOCKET \
  CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_CHILD_NOTES_DIR CLAUDE_CODE_EXECPATH CLAUDE_CONFIG_DIR \
  CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN OPENAI_API_KEY CODEX_HOME \
  SOUS_HOME SOUS_MEMBER SOUS_RUN_ID SOUS_ENTRY NODE_TEST_CONTEXT; do
  unset "$name"
done

CHECKS=0
FAILS=0
FAILED_TAGS=""
COUNTED_FAILS=0
TALLY=""
# counts <tag> <PASS|FAIL>: adds the check to the tally printed at the end.
counts() { TALLY="$TALLY
$1 $2"; }
# Whether a failure of this tag makes the script exit 1.
counted() { [ "$GATES" = all ] && return 0; case " $GATES " in *" $1 "*) return 0 ;; esac; return 1; }
# pass|fail "<tag>" "<what>": one check, with the gate or section it serves.
pass() {
  CHECKS=$((CHECKS + 1))
  counts "$1" PASS
  echo "PASS [$1] $2"
}
fail() {
  CHECKS=$((CHECKS + 1))
  FAILS=$((FAILS + 1))
  counts "$1" FAIL
  counted "$1" && COUNTED_FAILS=$((COUNTED_FAILS + 1))
  case " $FAILED_TAGS " in *" $1 "*) ;; *) FAILED_TAGS="$FAILED_TAGS $1" ;; esac
  echo "FAIL [$1] $2"
}
# same "<tag>" "<what>" <got> <want>
same() {
  if [ "$3" = "$4" ]; then pass "$1" "$2: $3"; else fail "$1" "$2: got '$3', want '$4'"; fi
}
note() { echo "--   $*"; }

WORLD=$(mktemp -d "${TMPDIR:-/tmp}/sous-qa2-gate5.XXXXXX")
WORLD=$(cd "$WORLD" && pwd -P)
SERVER_PID=
cleanup() {
  local code=$?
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
  if [ "${KEEP_WORLD:-}" = 1 ]; then echo "--   kept the world $WORLD"; else rm -rf "$WORLD"; fi
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

export HOME=$WORLD/user
export SOUS_HOME=$WORLD/sous-home
export XDG_CONFIG_HOME=$HOME/.config XDG_DATA_HOME=$HOME/.local/share XDG_CACHE_HOME=$HOME/.cache
export GIT_CONFIG_NOSYSTEM=1
PROJECT=$WORLD/project
REMOTE=$WORLD/remote.git
mkdir -p "$HOME" "$SOUS_HOME" "$PROJECT/.sous/workflows"

free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT=${PORT:-$(free_port)}
while [ "$PORT" = 4318 ] || [ "$PORT" = 4319 ]; do PORT=$(free_port); done
printf '{\n  "port": %s\n}\n' "$PORT" >"$SOUS_HOME/config.json"
echo "world: $WORLD, port $PORT"

# The secrets, fresh for each run, so a value found anywhere can only have come from secrets.env.
SIGNING=sig-$(openssl rand -hex 12)
BEARER=bearer-$(openssl rand -hex 12)
TOKEN=token-$(openssl rand -hex 12)
printf 'QA_SIGNING=%s\nQA_BEARER=%s\nQA_TOKEN=%s\n' "$SIGNING" "$BEARER" "$TOKEN" >"$SOUS_HOME/secrets.env"
chmod 600 "$SOUS_HOME/secrets.env"

cat >"$PROJECT/.sous/workflows/echo-event.yaml" <<'EOF'
description: Copies the delivery the run received into its output.
steps:
  - id: show
    run: cat "$SOUS_ATTACHED/event.json" > "$SOUS_OUT/event.txt"
    outputs:
      event.txt: The delivery the run received, as event.json holds it.
EOF
cat >"$PROJECT/.sous/triggers.yaml" <<'EOF'
triggers:
  signed:
    webhook:
      signature: QA_SIGNING
      header: X-Signature-256
      prefix: "sha256="
    map:
      id: "{{ raw.id }}"
      item: "qa:{{ raw.item }}"
      actor.name: "{{ raw.sender.login }}"
      actor.bot: "{{ raw.sender.bot }}"
      labels: "{{ raw.labels }}"
    when:
      labels: { contains: go }
    workflow: echo-event

  bearer-hook:
    webhook:
      bearer: QA_BEARER
    workflow: echo-event

  token-hook:
    webhook:
      token: QA_TOKEN
    workflow: echo-event
EOF
note "triggers.yaml:"
sed 's/^/       /' "$PROJECT/.sous/triggers.yaml"
(
  cd "$PROJECT" &&
    git init -q -b main &&
    git config user.email qa@example.com &&
    git config user.name "sous qa" &&
    git config commit.gpgsign false &&
    git add -A &&
    git commit -q -m "The project of the webhook proof" &&
    git init -q --bare -b main "$REMOTE" &&
    git remote add origin "$REMOTE" &&
    git push -q origin main
) || { fail setup "the project and its remote were made"; exit 1; }

# sous, run in the project folder.
sous() { (cd "$PROJECT" && node "$SOUS_JS" "$@"); }

# The server, in the background, by its own process id.
(cd "$PROJECT" && exec node "$SOUS_JS" serve --no-open --port "$PORT") >"$WORLD/serve.out" 2>&1 &
SERVER_PID=$!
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
  exit 1
fi
same setup "server.json names the server this script started" "$(jq -r .pid "$SOUS_HOME/server.json")" "$SERVER_PID"
note "sous serve, pid $SERVER_PID, at $URL"

api() { curl -s --max-time 30 -H "Authorization: Bearer $API_TOKEN" "$URL/api/v1/$1"; }
log_json() { api "triggers/log?limit=500"; }
run_count() { api runs | jq length; }

out=$(sous check echo-event 2>&1)
code=$?
same setup "sous check echo-event exits 0" "$code" 0
out=$(sous trigger on --all 2>&1)
code=$?
echo "$out" | sed 's/^/       /'
same setup "sous trigger on --all exits 0" "$code" 0
LIST_PLAIN=$(sous trigger list 2>&1)
same setup "sous trigger list exits 0" "$?" 0
echo "$LIST_PLAIN" | sed 's/^/       /'
LIST_JSON=$(sous trigger list --json)
same setup "sous trigger list --json exits 0" "$?" 0
address() { jq -r --arg n "$1" '.[] | select(.name == $n) | .address // empty' <<<"$LIST_JSON"; }
SIGNED=$(address signed)
BEARER_URL=$(address bearer-hook)
TOKEN_URL=$(address token-hook)
for a in "$SIGNED" "$BEARER_URL" "$TOKEN_URL"; do
  if [ -n "$a" ] && grep -qF "address: $a" <<<"$LIST_PLAIN"; then pass setup "sous trigger list prints the address $a"; else fail setup "sous trigger list prints a webhook address (got '$a')"; fi
done
if [ -z "$SIGNED" ] || [ -z "$BEARER_URL" ] || [ -z "$TOKEN_URL" ]; then
  fail setup "every webhook trigger has an address"
  exit 1
fi
HASH=$(basename "$(dirname "$SIGNED")")

# Bodies, written to files and sent byte for byte.
B=$WORLD/bodies
mkdir -p "$B"
sign() { printf 'sha256=%s' "$(openssl dgst -sha256 -hmac "$2" -hex <"$1" | sed 's/^.*= //')"; }
printf '%s' '{"id":"qa-1","item":"42","title":"first","sender":{"login":"ana","bot":false},"labels":["go","ship"]}' >"$B/good.json"
printf '%s' '{"id":"qa-2","item":"43","sender":{"login":"sous-bot","bot":true},"labels":["go"]}' >"$B/bot.json"
printf '%s' '{"id":"qa-3","item":"44","sender":{"login":"ana","bot":false},"labels":["stop","wait"]}' >"$B/filtered.json"
printf '%s' '{"id":"qa-4","item":"45","sender":{"login":"mallory","bot":false},"labels":["go"]}' >"$B/forged.json"
printf '%s' '{"id":"qa-5","item":"46","sender":{"login":"ana","bot":false},"labels":["go"]}' >"$B/unsigned.json"
printf '%s' 'this is { not JSON' >"$B/not-json.txt"
node -e 'process.stdout.write(JSON.stringify({ id: "qa-6", pad: "a".repeat(1024 * 1024) }))' >"$B/big.json"
printf '%s' '{"deploy":"api","n":1}' >"$B/bearer-good.json"
printf '%s' '{"deploy":"api","n":2}' >"$B/bearer-wrong.json"
printf '%s' '{"deploy":"web","n":3}' >"$B/token-good.json"
printf '%s' '{"deploy":"web","n":4}' >"$B/token-wrong.json"
printf '%s' '{"attempt":1}' >"$B/delivery-a.json"
printf '%s' '{"attempt":2}' >"$B/delivery-b.json"
printf '%s' '{"deploy":"off","n":5}' >"$B/token-off.json"
note "the body over 1 MB has $(wc -c <"$B/big.json" | tr -d ' ') bytes"

ANSWERS=$WORLD/answers.txt
EXPECTED=$WORLD/expected.jsonl
: >"$ANSWERS"
: >"$EXPECTED"
STATUS=
ANSWER=
OUTCOME=
RUN=
STARTED_RUNS=""

# deliver <tag> "<what>" <trigger, or - for an address no trigger has> <status> <outcome of the
#   answer, or - when the answer has none> <outcome of the log line> <runs it may make: 0 or 1>
#   <url> <body file> [curl options...]
# Sends one delivery and checks its answer, the runs it made, and the log lines it added.
deliver() {
  local tag=$1 what=$2 trigger=$3 want_status=$4 want_outcome=$5 want_log=$6 want_runs=$7 url=$8 body=$9
  shift 9
  local lines_before runs_before lines_after runs_after added code
  lines_before=$(log_json | jq length)
  runs_before=$(run_count)
  echo
  echo "== $what"
  ANSWER=$(curl -s --max-time 60 -o - -w '\n%{http_code}' -X POST -H 'Content-Type: application/json' --data-binary "@$body" "$@" "$url")
  code=$?
  STATUS=$(tail -n 1 <<<"$ANSWER")
  ANSWER=$(sed '$d' <<<"$ANSWER")
  printf '%s\n' "$ANSWER" >>"$ANSWERS"
  echo "     POST ${url/$TOKEN/<token>} -> curl exit $code, HTTP $STATUS, body $ANSWER"
  same "$tag" "$what: HTTP status" "$STATUS" "$want_status"
  OUTCOME=$(jq -r '.outcome // "-"' <<<"$ANSWER" 2>/dev/null || echo "-")
  RUN=$(jq -r '.run // empty' <<<"$ANSWER" 2>/dev/null)
  if [ "$want_outcome" = started ]; then
    case "$OUTCOME" in
    started | queued) pass "$tag" "$what: outcome $OUTCOME" ;;
    *) fail "$tag" "$what: outcome '$OUTCOME', want started or queued" ;;
    esac
  elif [ "$want_outcome" = refused ]; then
    same "$tag" "$what: the body is only the outcome" "$(jq -c . <<<"$ANSWER" 2>/dev/null)" '{"outcome":"refused"}'
  elif [ "$want_outcome" != - ]; then
    same "$tag" "$what: outcome" "$OUTCOME" "$want_outcome"
  fi
  runs_after=$(run_count)
  same "$tag" "$what: new runs" "$((runs_after - runs_before))" "$want_runs"
  [ -n "$RUN" ] && STARTED_RUNS="$STARTED_RUNS $RUN"

  # Gate 7: the log lines this delivery added.
  local log_all
  log_all=$(log_json)
  lines_after=$(jq length <<<"$log_all")
  added=$(jq -c ".[$lines_before:]" <<<"$log_all")
  echo "     log: $added"
  if [ "$trigger" = - ]; then
    same 7 "$what: no log line, since no trigger has the address" "$((lines_after - lines_before))" 0
    return
  fi
  local log_outcome=$want_log
  [ "$OUTCOME" != - ] && log_outcome=$OUTCOME
  printf '{"what":%s,"trigger":"%s","outcome":"%s","run":"%s"}\n' "$(jq -Rn --arg w "$what" '$w')" "$trigger" "$log_outcome" "$RUN" >>"$EXPECTED"
  same 7 "$what: log lines added" "$((lines_after - lines_before))" 1
  same 7 "$what: the line's trigger" "$(jq -r '.[0].trigger // "-"' <<<"$added")" "$trigger"
  same 7 "$what: the line's outcome" "$(jq -r '.[0].outcome // "-"' <<<"$added")" "$log_outcome"
  if [ -n "$RUN" ]; then
    same 7 "$what: the line's run" "$(jq -r '.[0].run // "-"' <<<"$added")" "$RUN"
  else
    same 7 "$what: the line has no run" "$(jq -r '.[0].run // "-"' <<<"$added")" -
  fi
}

# 1. A good signed delivery.
deliver 5 "1. a good signed delivery" signed 202 started started 1 "$SIGNED" "$B/good.json" -H "X-Signature-256: $(sign "$B/good.json" "$SIGNING")"
FIRST_RUN=$RUN
same 7 "1. the line holds the delivery's id and item" "$(log_json | jq -r '.[-1] | "\(.delivery) \(.item)"')" "qa-1 qa:42"

# 2. The same body again.
deliver 5 "2. the same signed body again" signed 202 duplicate duplicate 0 "$SIGNED" "$B/good.json" -H "X-Signature-256: $(sign "$B/good.json" "$SIGNING")"

# 3. A delivery from a bot, with a good signature.
deliver 5 "3. a delivery whose actor.bot maps to true" signed 202 bot bot 0 "$SIGNED" "$B/bot.json" -H "X-Signature-256: $(sign "$B/bot.json" "$SIGNING")"

# 4. Labels that fail `when`.
deliver 4.3 "4. labels that fail when" signed 202 filtered filtered 0 "$SIGNED" "$B/filtered.json" -H "X-Signature-256: $(sign "$B/filtered.json" "$SIGNING")"
WHY=$(log_json | jq -r '.[-1].why // ""')
note "4. the line's why: $WHY"
if grep -q 'labels' <<<"$WHY"; then pass 4.3 "4. the line's why names the failing path labels"; else fail 4.3 "4. the line's why names the failing path labels: '$WHY'"; fi

# 5. A bad signature: the signature of the body by another key.
deliver 5 "5. a bad signature" signed 401 refused refused 0 "$SIGNED" "$B/forged.json" -H "X-Signature-256: $(sign "$B/forged.json" "not-the-key")"

# 6. No signature header.
deliver 5 "6. no signature header" signed 401 refused refused 0 "$SIGNED" "$B/unsigned.json"

# 7. The bearer and the token.
deliver 4.2 "7a. a good bearer" bearer-hook 202 started started 1 "$BEARER_URL" "$B/bearer-good.json" -H "Authorization: Bearer $BEARER"
deliver 4.2 "7b. a wrong bearer" bearer-hook 401 refused refused 0 "$BEARER_URL" "$B/bearer-wrong.json" -H "Authorization: Bearer ${BEARER}x"
deliver 4.2 "7c. a good token" token-hook 202 started started 1 "$TOKEN_URL?token=$TOKEN" "$B/token-good.json"
deliver 4.2 "7d. a wrong token" token-hook 401 refused refused 0 "$TOKEN_URL?token=wrong-$TOKEN" "$B/token-wrong.json"

# 8. A body that is not JSON, and a body over 1 MB, each with a good signature.
deliver 4.2 "8a. a body that is not JSON" signed 400 refused refused 0 "$SIGNED" "$B/not-json.txt" -H "X-Signature-256: $(sign "$B/not-json.txt" "$SIGNING")"
# A refused hook tells the sender only its status (4.2), so the 413's body is only the outcome.
deliver 4.2 "8b. a body over 1 MB" signed 413 refused refused 0 "$SIGNED" "$B/big.json" -H "X-Signature-256: $(sign "$B/big.json" "$SIGNING")"

# 9. Addresses no trigger has, then a trigger that is off.
# The 404's body is the server's, as docs/reference.md documents it ("No part takes the hook."), and
# design 4.2 asks that a 404 send the same body whether no trigger matched or one refused.
NO_HOOK='{"error":"No part takes this hook."}'
deliver 4.2 "9a. an address of no project" - 404 - - 0 "${SIGNED%/*/*}/00000000/signed" "$B/good.json" -H "X-Signature-256: $(sign "$B/good.json" "$SIGNING")"
BODY_9A=$(jq -c . <<<"$ANSWER" 2>/dev/null)
same 4.2 "9a. the 404's body" "$BODY_9A" "$NO_HOOK"
deliver 4.2 "9b. an address of the project with no such trigger" - 404 - - 0 "${SIGNED%/*}/no-such-trigger" "$B/good.json" -H "X-Signature-256: $(sign "$B/good.json" "$SIGNING")"
BODY_9B=$(jq -c . <<<"$ANSWER" 2>/dev/null)
same 4.2 "9b. the 404's body" "$BODY_9B" "$NO_HOOK"
out=$(sous trigger off token-hook 2>&1)
same setup "sous trigger off token-hook exits 0 ($out)" "$?" 0
deliver 4.2 "9c. a good token to a trigger that is off" token-hook 404 - refused 0 "$TOKEN_URL?token=$TOKEN" "$B/token-off.json"
BODY_9C=$(jq -c . <<<"$ANSWER" 2>/dev/null)
same 4.2 "9c. the 404's body" "$BODY_9C" "$NO_HOOK"
same 4.2 "9a, 9b and 9c: a trigger that is off answers the same 404 body as no trigger" "$BODY_9C" "$BODY_9A"
same 4.2 "9a and 9b: the 404 bodies of no project and of no such trigger are the same" "$BODY_9B" "$BODY_9A"
WHY=$(log_json | jq -r '.[-1].why // ""')
note "9c. the line's why: $WHY"

# 10. X-Delivery-Id twice, with different bodies, on a trigger whose map gives no id.
deliver 5 "10a. a delivery with X-Delivery-Id qa-delivery-77" bearer-hook 202 started started 1 "$BEARER_URL" "$B/delivery-a.json" -H "Authorization: Bearer $BEARER" -H "X-Delivery-Id: qa-delivery-77"
deliver 5 "10b. the same X-Delivery-Id with another body" bearer-hook 202 duplicate duplicate 0 "$BEARER_URL" "$B/delivery-b.json" -H "Authorization: Bearer $BEARER" -H "X-Delivery-Id: qa-delivery-77"

# The runs end, so their counts and statuses settle.
echo
echo "== the runs the deliveries started:$STARTED_RUNS"
for run in $STARTED_RUNS; do
  out=$(sous wait "$run" --timeout 60 --json)
  code=$?
  note "sous wait $run exited $code, status $(jq -r .status <<<"$out" 2>/dev/null)"
done
if [ -n "$FIRST_RUN" ]; then
  EVENT=$(cat "$SOUS_HOME/runs/$FIRST_RUN/steps"/*/out/event.txt 2>/dev/null || true)
  [ -n "$EVENT" ] || EVENT=$(find "$SOUS_HOME/runs/$FIRST_RUN" -name event.txt -exec cat {} \; 2>/dev/null | head -c 100000)
  note "1. the run's output event.txt: $(jq -c . <<<"$EVENT" 2>/dev/null)"
  same 4.2 "1. the run's event.json holds the delivery map filled" \
    "$(jq -c '{id, source, kind, item, actor, labels, raw: .raw.id}' <<<"$EVENT" 2>/dev/null)" \
    '{"id":"qa-1","source":"webhook","kind":"webhook","item":"qa:42","actor":{"name":"ana","bot":false},"labels":["go","ship"],"raw":"qa-1"}'
fi

# Gate 7: sous trigger log --json against every delivery the script sent.
echo
echo "== sous trigger log --json"
LOG_JSON=$(sous trigger log --json --limit 500)
same 7 "sous trigger log --json exits 0" "$?" 0
echo "$LOG_JSON" | jq -c '.[]' | sed 's/^/     /'
GOT_SEQ=$(jq -c '[.[] | {trigger, outcome, run: (.run // "")}]' <<<"$LOG_JSON")
WANT_SEQ=$(jq -sc '[.[] | {trigger, outcome, run}]' "$EXPECTED")
same 7 "the log has one line per delivery sent, except the unknown addresses" "$(jq length <<<"$LOG_JSON")" "$(jq -s length "$EXPECTED")"
if [ "$GOT_SEQ" = "$WANT_SEQ" ]; then
  pass 7 "each line, in order, names the delivery's trigger, the outcome its answer gave, and its run"
else
  fail 7 "the log's lines differ from the deliveries sent"
  note "want: $WANT_SEQ"
  note "got:  $GOT_SEQ"
  jq -sc '.[] | {what, trigger, outcome}' "$EXPECTED" | while read -r want; do
    t=$(jq -r .trigger <<<"$want")
    o=$(jq -r .outcome <<<"$want")
    w=$(jq -r .what <<<"$want")
    n=$(jq --arg t "$t" --arg o "$o" '[.[] | select(.trigger == $t and .outcome == $o)] | length' <<<"$LOG_JSON")
    note "  $w: $t $o, lines of that trigger and outcome: $n"
  done
fi
for run in $STARTED_RUNS; do
  same 7 "the started line of $run carries its run's status now" "$(jq -r --arg r "$run" '.[] | select(.run == $r) | .status' <<<"$LOG_JSON")" done
done

RUNS_API=$(run_count)
RUNS_STATUS=$(sous status --json | jq length)
STARTED_LINES=$(jq '[.[] | select(.outcome == "started" or .outcome == "queued")] | length' <<<"$LOG_JSON")
same 5 "the runs the API lists equal the started and queued lines" "$RUNS_API" "$STARTED_LINES"
same 5 "the runs sous status lists equal the started and queued lines" "$RUNS_STATUS" "$STARTED_LINES"
same 5 "the deliveries started 4 runs: the good signed one, the good bearer, the good token, the first X-Delivery-Id" "$RUNS_API" 4

# Gate 7: the plain sous trigger log shows the same deliveries: one line per delivery that starts
# with its time, then its trigger and its outcome; a why sits on an indented line below.
echo
echo "== sous trigger log"
LOG_PLAIN=$(sous trigger log --limit 500)
same 7 "sous trigger log exits 0" "$?" 0
echo "$LOG_PLAIN" | sed 's/^/     /'
HEADS=$(grep -v '^ ' <<<"$LOG_PLAIN" | grep -v '^$')
same 7 "the plain log has as many deliveries as the JSON log" "$(grep -c . <<<"$HEADS")" "$(jq length <<<"$LOG_JSON")"
i=0
plain_ok=1
while read -r line; do
  head=$(sed -n "$((i + 1))p" <<<"$HEADS")
  at=$(jq -r .at <<<"$line")
  trig=$(jq -r .trigger <<<"$line")
  outc=$(jq -r .outcome <<<"$line")
  case "$head" in
  "$at  $trig  "*"$outc"*) ;;
  *)
    plain_ok=0
    note "plain line $((i + 1)) is '$head', want $at $trig ... $outc"
    ;;
  esac
  i=$((i + 1))
done < <(jq -c '.[]' <<<"$LOG_JSON")
if [ "$plain_ok" = 1 ]; then pass 7 "each plain line names the JSON line's time, trigger and outcome, in order"; else fail 7 "the plain log differs from the JSON log"; fi

# Every trigger of the project off: the project then has no trigger on this machine, so its
# address answers as an address no trigger has, a 404 with the same body and no log line.
echo
echo "== every trigger of the project off"
out=$(sous trigger off --all 2>&1)
same setup "sous trigger off --all exits 0 ($out)" "$?" 0
before=$(log_json | jq length)
runs_before=$(run_count)
printf '%s' '{"id":"qa-7","item":"47","sender":{"login":"ana","bot":false},"labels":["go"]}' >"$B/all-off.json"
answer=$(curl -s --max-time 30 -o - -w '\n%{http_code}' -X POST -H 'Content-Type: application/json' --data-binary "@$B/all-off.json" -H "X-Signature-256: $(sign "$B/all-off.json" "$SIGNING")" "$SIGNED")
code=$(tail -n 1 <<<"$answer")
answer=$(sed '$d' <<<"$answer")
printf '%s\n' "$answer" >>"$ANSWERS"
after=$(log_json | jq length)
echo "     POST $SIGNED -> HTTP $code, body $answer"
same 4.2 "11. a good signed delivery with every trigger off: HTTP status" "$code" 404
same 4.2 "11. a good signed delivery with every trigger off: the 404's body is the same as the others" "$(jq -c . <<<"$answer" 2>/dev/null)" "$BODY_9A"
same 4.2 "11. a good signed delivery with every trigger off: log lines added" "$((after - before))" 0
same 4.2 "11. a good signed delivery with every trigger off: new runs" "$(($(run_count) - runs_before))" 0

# No secret's value in any answer, log line, server output or file the triggers part wrote.
echo
echo "== secrets"
for pair in "QA_SIGNING:$SIGNING" "QA_BEARER:$BEARER" "QA_TOKEN:$TOKEN"; do
  name=${pair%%:*}
  value=${pair#*:}
  found=""
  grep -qF -- "$value" "$ANSWERS" && found="$found answers"
  grep -qF -- "$value" <<<"$LOG_JSON" && found="$found trigger-log-json"
  grep -qF -- "$value" <<<"$LOG_PLAIN" && found="$found trigger-log"
  grep -qF -- "$value" "$WORLD/serve.out" && found="$found serve-output"
  grep -rqF -- "$value" "$SOUS_HOME/triggers" && found="$found triggers-folder"
  grep -rqF -- "$value" "$SOUS_HOME/runs" && found="$found runs-folder"
  if [ -z "$found" ]; then pass 4.2 "the value of $name is in no answer, log line, server output, triggers file or run file"; else fail 4.2 "the value of $name appears in:$found"; fi
done

echo
echo "== server output"
sed 's/^/     /' "$WORLD/serve.out"

echo
echo "== checks by tag (GATES: $GATES)"
for tag in setup 5 7 4.2 4.3; do
  p=$(grep -c "^$tag PASS$" <<<"$TALLY")
  f=$(grep -c "^$tag FAIL$" <<<"$TALLY")
  echo "     [$tag] $p passed, $f failed$(counted "$tag" && echo ", counted for the exit")"
done
if [ "$COUNTED_FAILS" -eq 0 ]; then
  echo "$NAME passed: the checks of $GATES all passed ($FAILS of $CHECKS checks failed in all, in:${FAILED_TAGS:- none})"
  exit 0
fi
echo "$NAME FAILED: $COUNTED_FAILS checks of $GATES failed ($FAILS of $CHECKS checks failed in all, in:$FAILED_TAGS)"
exit 1
