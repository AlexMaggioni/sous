#!/usr/bin/env bash
# Part 1 of the triggers gates, design 14: gates 1 to 7 on one machine, with no outside service, no
# person and no token. The workflows are scripts and approvals, so no agent runs.
#
# The script runs the four slice scripts in turn, each copied into a folder of its own and run on
# this checkout (CODE), each in its own fresh world. It reads each one's PASS and FAIL lines and
# counts them toward the gate each line names. Then it runs checks of its own in one more world, for
# the sentences the slice scripts leave out, and then runs the kit's proof, slice-5/kit.sh.
#
# Which checks prove each sentence of each gate:
#
# Part 1's setting: "a local bare repository whose default branch is trunk and one commit ahead of
#   the project folder". slice-1 (its setup lines) and this script's own world (setup: the remote's
#   default branch is trunk, the project is one commit behind it). slice-3 and slice-4 also use a
#   bare remote on trunk.
#
# Gate 1. "A matching delivery starts one run, from the latest commit of the remote's default
#   branch."
#     slice-1 gate-1-clock.sh, lines "gate 1:": the clock's delivery starts one run, which ends
#       done; the run's startCommit is trunk and not the project folder's HEAD; the step saw trunk.
#     own checks [1]: a generic webhook delivery, a stand-in webhook (the connector's receive) and
#       a stand-in poll each start exactly one run (one run tagged with the delivery), and each run
#       starts from trunk, not from the project folder's HEAD, and its step sees trunk at HEAD.
#   "The proof checks the run's startCommit against the remote's trunk."
#     slice-1 "gate 1: the run's startCommit is trunk of the remote"; own checks [1] "startCommit is
#       trunk" for each of the three runs.
#
# Gate 2. "The run receives event.json,"
#     slice-4 [2]: the run's event.json is the delivery, with its id, kind, item and fields.
#     slice-1 "gate 1: event.json ..." and own checks [1] "event.json" (the run's delivery id).
#   "and its report target receives started, then finished with the result link."
#     slice-4 [2]: the ticket's comments are started, then done with the pr_url link, in order and
#       once each.
#
# Gate 3. "A run that reaches an approval step gives the waiting report and a desktop
#   notification."
#     slice-4 [3]: the gated run waits, the ticket gets the waiting report with the approval's
#       text, and SOUS_NOTIFY_LOG gets one notification for it.
#
# Gate 4. "Five matching deliveries at once run three and queue two, and the two start as slots
#   free."
#     slice-3 gate-4-queue.sh [4]: five deliveries sent at once, three started and two queued, the
#       two begin as runs end, in order, never more than three at once.
#
# Gate 5. "A repeated delivery starts nothing."
#     slice-2 gate-5-webhook.sh [5]: the same signed body again, and the same X-Delivery-Id, give
#       duplicate and no run.
#     own checks [5]: the same body again to the generic webhook; a stand-in event sent again to
#       the connector's receive gives duplicate and no run.
#     slice-4 [6]: a poll after the restart takes nothing twice (the poll side of a repeat).
#   "A delivery from a bot starts nothing."
#     slice-2 [5]: a webhook whose actor.bot maps to true gives bot and no run.
#     slice-4 [5]: a stand-in label by helper[bot], taken by a poll, gives bot and no run.
#     own checks [5]: the generic webhook's bot, and a stand-in label by helper[bot] sent by the
#       service to the connector's receive, each give bot and no run.
#   "A delivery with a bad signature is refused."
#     slice-2 [5]: a bad signature and no signature give 401, {"outcome":"refused"} and no run.
#     own checks [5]: the same on the generic webhook here, and a stand-in event signed with the
#       wrong secret, and one with no signature, to the connector's receive, give 401, refused and
#       no run.
#
# Gate 6. "After the server stops and starts again, a poll picks up what arrived meanwhile, once."
#     slice-4 [6]: `sous serve --stop`, labels while the server is down, a new `sous serve`; the
#       first poll after it takes each event that arrived, once: one run per labeled ticket, one
#       log line per event and trigger, the held run's ticket gets done once.
#
# Gate 7. "The delivery log gives, for each delivery above, the trigger it matched and what
#   happened. The proof checks a line for every delivery it sent."
#     slice-1 "gate 7:": the clock's minute and the fire, one line each, trigger, outcome, run and
#       status; a test adds no line.
#     slice-2 [7]: one line per delivery sent, in order, with its trigger, outcome and run (a 404
#       for an address no trigger has gets none, design 4.2).
#     slice-3 [7]: one line per delivery of the five and of the cap's three.
#     slice-4 [7]: one line per service event and trigger, plus the two baselines, with outcome,
#       item, run and why.
#     own checks [7]: one line for each of the deliveries this script sends, refused ones too, in
#       order, with its trigger and outcome, and its run when one started.
#
# The kit (design 6.6: "It has recordings and passes the kit, so part 1 proves gate 6 and the kit
#   with no outside service"): slice-5/kit.sh, counted on a line of its own.
#
# Every gate also counts the exit code of each slice script that serves it: a slice script that
# fails fails each of its gates. Checks of a slice script that serve a design section or the setup,
# not a gate, are printed as "beside the gates".
#
# Each world is a fresh temporary folder: a HOME and a sous home of their own, no token of Claude
# Code, Codex or Anthropic, servers on free ports (never 4318 or 4319). A trap stops the servers and
# services this script started, by their process ids, checks that none is left, and removes its
# folders, also when a check fails. KEEP_WORLD=1 keeps them. Every wait is bounded.
#
#   bash docs/proof/triggers/part-1.sh
#
# CODE names the checkout to run (default: this repository's root). The output goes to part-1.log
# beside the script, or part-1$SUFFIX.log when SUFFIX is set, such as SUFFIX=-pass-2. The slice
# scripts' logs and evidence go to part-1/, named after each script with the same suffix.

set -uo pipefail

PROOF_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=${CODE:-$(cd "$PROOF_DIR/../../.." && pwd)}
SOUS_JS=$ROOT/packages/cli/dist/cli.js
STAND_IN=$ROOT/test/connectors/stand-in
SUFFIX=${SUFFIX:-}
NAME=part-1$SUFFIX
LOG=$PROOF_DIR/$NAME.log
OUTDIR=$PROOF_DIR/part-1
mkdir -p "$OUTDIR"
exec > >(tee "$LOG") 2>&1

echo "$NAME, $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo "code: $ROOT ($(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null))"
if [ ! -f "$SOUS_JS" ]; then
  echo "FAIL [setup] the built command $SOUS_JS is missing. Run pnpm install && pnpm build."
  exit 1
fi

# The markers of an agent session and every token, so nothing reaches a real account. The slice
# scripts run with this environment.
for name in CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_CHILD_SESSION \
  CLAUDE_CODE_SESSION_ATTENDED CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_MESSAGING_SOCKET \
  CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_CHILD_NOTES_DIR CLAUDE_CODE_EXECPATH CLAUDE_CONFIG_DIR \
  CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN OPENAI_API_KEY CODEX_HOME \
  SOUS_HOME SOUS_MEMBER SOUS_RUN_ID SOUS_ENTRY SOUS_BIN NODE_TEST_CONTEXT GIT_DIR GIT_WORK_TREE \
  STAND_IN_TOKEN STAND_IN_WEBHOOK_SECRET GITHUB_TOKEN GH_TOKEN GITLAB_TOKEN JIRA_TOKEN \
  LINEAR_API_KEY CLICKUP_TOKEN PORT GATES PROOF_NAME KEEP_WORLD_SLICES; do
  unset "$name"
done
KEEP=${KEEP_WORLD:-}
unset KEEP_WORLD

# The tally: one line per check, "<bucket> <source> <PASS|FAIL>". Buckets are 1 to 7, kit, and
# beside (a slice script's setup or design-section check).
TALLY=$(mktemp "${TMPDIR:-/tmp}/sous-qa5-part1-tally.XXXXXX")
OWN_FAILS=0
OWN_CHECKS=0
record() { echo "$1 $2 $3" >>"$TALLY"; }
pass() {
  OWN_CHECKS=$((OWN_CHECKS + 1))
  record "$1" part-1.sh PASS
  echo "PASS [$1] $2"
}
fail() {
  OWN_CHECKS=$((OWN_CHECKS + 1))
  OWN_FAILS=$((OWN_FAILS + 1))
  record "$1" part-1.sh FAIL
  echo "FAIL [$1] $2"
}
same() {
  if [ "$3" = "$4" ]; then pass "$1" "$2: $3"; else fail "$1" "$2: got '$3', want '$4'"; fi
}
differ() {
  if [ "$3" != "$4" ]; then pass "$1" "$2: '$3' is not '$4'"; else fail "$1" "$2: both are '$3'"; fi
}
note() { echo "--   $*"; }
bounded() { perl -e 'alarm shift; exec @ARGV' "$@"; }
# The same, as a command env can run.
BOUNDED=(perl -e 'alarm shift; exec @ARGV')

WORK=$(mktemp -d "${TMPDIR:-/tmp}/sous-qa5-part1.XXXXXX")
WORK=$(cd "$WORK" && pwd -P)
SERVER_PID=
ALL_PIDS=""
WORLD=$WORK/world

left_pids() {
  local pid
  for pid in $(echo "$ALL_PIDS" | tr ' ' '\n' | sort -u); do kill -0 "$pid" 2>/dev/null && echo "$pid"; done
  for f in "$WORLD"/sous-home/runs/*/run.json; do
    [ -f "$f" ] && pid=$(jq -r '.pid // empty' "$f" 2>/dev/null) && [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && echo "$pid"
  done
  ps -axo pid=,command= | grep -F -e "$WORK" | grep -v -e "grep -F" | awk '{print $1}'
}

stop_pid() {
  local pid=$1
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null || return 0
  kill "$pid" 2>/dev/null
  for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
  kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null
  echo "--   stopped process $pid"
}

cleanup() {
  local code=$? left="" pid
  trap - EXIT
  stop_pid "$SERVER_PID"
  stop_pid "$(jq -r '.pid // empty' "$WORLD/sous-home/server.json" 2>/dev/null)"
  for pid in $ALL_PIDS; do stop_pid "$pid"; done
  for pid in $(left_pids | sort -u); do
    [ "$pid" = "$$" ] && continue
    kill "$pid" 2>/dev/null
    left="$left $pid"
  done
  [ -n "$left" ] && echo "--   stopped processes left at the end:$left"
  sleep 1
  left=$(left_pids | sort -u | grep -v "^$$\$" | tr '\n' ' ')
  if [ -z "$left" ]; then echo "--   no process the script started is left"; else echo "--   processes still alive at the end: $left"; fi
  if [ "$KEEP" = 1 ]; then echo "--   kept $WORK"; else rm -rf "$WORK"; fi
  rm -f "$TALLY"
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

########################################################################################
# 1. The slice scripts, each in a folder of its own.

# run_slice <slice folder> <script> <name> <gates it serves> [VAR=value...]: copies the committed
# script into $WORK, runs it on this checkout, moves its log and evidence into part-1/, and counts
# its PASS and FAIL lines toward the gates they name.
run_slice() {
  local slice=$1 script=$2 name=$3 gates=$4 code start
  shift 4
  local dir=$WORK/$slice
  mkdir -p "$dir"
  cp "$PROOF_DIR/$slice/$script" "$dir/$script"
  echo
  echo "== $slice/$script, run as $dir/$script $*"
  if git -C "$ROOT" diff --quiet HEAD -- "docs/proof/triggers/$slice/$script" 2>/dev/null; then
    note "$slice/$script is as committed at $(git -C "$ROOT" rev-parse --short HEAD)"
  else
    note "$slice/$script differs from the commit at HEAD"
  fi
  start=$(date +%s)
  (cd "$ROOT" && env CODE="$ROOT" SUFFIX="$SUFFIX" "$@" "${BOUNDED[@]}" 1500 bash "$dir/$script") >"$WORK/$name.out" 2>&1
  code=$?
  note "$slice/$script exited $code after $(($(date +%s) - start)) s; its last lines:"
  tail -n 4 "$WORK/$name.out" | sed 's/^/     | /'
  # Its outputs, the script left out, into part-1/.
  rm -f "$dir/$script"
  local f
  for f in "$dir"/* ; do
    [ -e "$f" ] || continue
    rm -rf "$OUTDIR/$(basename "$f")"
    mv "$f" "$OUTDIR/"
  done
  # The counts.
  local log=$OUTDIR/$name$SUFFIX.log
  if [ ! -f "$log" ]; then
    for g in $gates; do record "$g" "$name" FAIL; done
    echo "FAIL [$gates] $name wrote no log at $log"
    return
  fi
  awk -v src="$name" -v slice="$slice" '
    /^(PASS|FAIL) / {
      status = $1; bucket = "beside"
      if ($2 ~ /^\[[^]]+\]$/) {
        tag = substr($2, 2, length($2) - 2)
        if (tag ~ /^[1-7]$/) bucket = tag
      } else if (match($0, /gate [1-7]:/)) {
        bucket = substr($0, RSTART + 5, 1)
      }
      print bucket, src, status
    }' "$log" >>"$TALLY"
  for g in $gates; do
    if [ "$code" = 0 ]; then
      record "$g" "$name" PASS
      echo "PASS [$g] $slice/$script exits 0 on this head"
    else
      record "$g" "$name" FAIL
      echo "FAIL [$g] $slice/$script exits 0 on this head: it exited $code"
    fi
  done
  note "$name: $(grep -c '^PASS ' "$log") PASS and $(grep -c '^FAIL ' "$log") FAIL lines, log $log"
  grep '^FAIL ' "$log" | sed 's/^/     | /'
}

run_slice slice-1 gate-1-clock.sh gate-1-clock "1 7"
run_slice slice-2 gate-5-webhook.sh gate-5-webhook "5 7" GATES=all
run_slice slice-3 gate-4-queue.sh gate-4-queue "4 7"
run_slice slice-4 gate-2-3-6-standin.sh gate-2-3-6-standin "2 3 5 6 7"

########################################################################################
# 2. Checks of this script: gate 1 for a webhook, a stand-in webhook and a stand-in poll; gate 5 on
#    the stand-in's receive; gate 7 for each of these deliveries.

echo
echo "== part-1.sh's own world: a webhook, the stand-in's receive and the stand-in's poll, on trunk"

mkdir -p "$WORLD"
export HOME=$WORLD/user
export SOUS_HOME=$WORLD/sous-home
export SOUS_NOTIFY_LOG=$WORLD/notifications.jsonl
export XDG_CONFIG_HOME=$HOME/.config XDG_DATA_HOME=$HOME/.local/share XDG_CACHE_HOME=$HOME/.cache
export GIT_CONFIG_NOSYSTEM=1
SEEN=$WORLD/seen
EVIDENCE=$OUTDIR/own$SUFFIX
rm -rf "$EVIDENCE"
mkdir -p "$HOME" "$SOUS_HOME" "$SEEN" "$EVIDENCE"
: >"$SOUS_NOTIFY_LOG"

git config --global user.email qa@example.com
git config --global user.name "sous qa"
git config --global commit.gpgsign false
git config --global init.defaultBranch trunk

free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
PORT=$(free_port)
while [ "$PORT" = 4318 ] || [ "$PORT" = 4319 ]; do PORT=$(free_port); done
printf '{\n  "port": %s\n}\n' "$PORT" >"$SOUS_HOME/config.json"

PROJECT=$WORLD/project
HASH=$(node -e 'console.log(require("crypto").createHash("sha256").update(process.argv[1]).digest("hex").slice(0,8))' "$PROJECT")
HOOK_SECRET=hook-$(openssl rand -hex 16)
POLL_TOKEN=standin-$(openssl rand -hex 16)
HOOK_TOKEN=standin-$(openssl rand -hex 16)
WEBHOOK_SECRET=whsec-$(openssl rand -hex 16)
printf 'HOOK_SECRET=%s\nSTAND_IN_TOKEN=%s\nSTAND_IN_WEBHOOK_SECRET=%s\n' "$HOOK_SECRET" "$POLL_TOKEN" "$WEBHOOK_SECRET" >"$SOUS_HOME/secrets.env"
chmod 600 "$SOUS_HOME/secrets.env"
note "world $WORLD, server port $PORT, project hash $HASH"

# The two ticket services: A is polled, B posts each event to the stand-in's hook address.
# start_service <name> <token> [options...]: sets SERVICE_API to its address.
start_service() {
  local name=$1 token=$2
  shift 2
  node "$STAND_IN/service.mjs" --state "$WORLD/$name.json" --token "$token" "$@" >"$WORLD/$name.out" 2>"$WORLD/$name.err" &
  ALL_PIDS="$ALL_PIDS $!"
  SERVICE_API=
  for _ in $(seq 1 40); do
    SERVICE_API=$(head -1 "$WORLD/$name.out" 2>/dev/null)
    [ -n "$SERVICE_API" ] && break
    sleep 0.25
  done
}
STANDIN_HOOK_URL=http://127.0.0.1:$PORT/hooks/$HASH/standin-hook
start_service service-a "$POLL_TOKEN"
API_A=$SERVICE_API
start_service service-b "$HOOK_TOKEN" --webhook "$STANDIN_HOOK_URL" --webhook-secret "$WEBHOOK_SECRET"
API_B=$SERVICE_API
if [ -n "$API_A" ] && [ -n "$API_B" ]; then
  pass setup "the two ticket services listen: A at $API_A (polled), B at $API_B (posts to $STANDIN_HOOK_URL)"
else
  fail setup "the two ticket services printed their addresses within 10 seconds"
fi
svc() {
  local api=$1 token=$2
  shift 2
  if [ $# -ge 3 ]; then
    curl -s --max-time 30 -X "$1" -H "Authorization: Bearer $token" -H 'Content-Type: application/json' --data-binary "$3" "$api$2"
  else
    curl -s --max-time 30 -X "$1" -H "Authorization: Bearer $token" "$api$2"
  fi
}

# The remote on trunk, and the project one commit behind it.
BARE=$WORLD/remote.git
SEED=$WORLD/seed
git init -q --bare -b trunk "$BARE"
git clone -q "$BARE" "$SEED" 2>/dev/null
mkdir -p "$SEED/.sous/workflows"
cat >"$SEED/.sous/workflows/save.yaml" <<EOF
description: Saves the delivery it was started with and the commit it runs on.
steps:
  - id: save
    run: |
      cp "\$SOUS_ATTACHED/event.json" "$SEEN/\$SOUS_RUN_ID.json"
      git rev-parse HEAD > "$SEEN/\$SOUS_RUN_ID.head"
      echo "saved the event and HEAD \$(git rev-parse HEAD)"
EOF
cat >"$SEED/.sous/triggers.yaml" <<EOF
triggers:
  hook:
    webhook:
      signature: HOOK_SECRET
    map:
      id: "{{ raw.id }}"
      item: "qa:{{ raw.item }}"
      actor.name: "{{ raw.who }}"
      actor.bot: "{{ raw.bot }}"
    workflow: save
    report: none
  standin-hook:
    connector: $STAND_IN
    settings:
      api: $API_B
    secrets: [STAND_IN_WEBHOOK_SECRET]
    when:
      kind: labeled
      fields.label: go
    workflow: save
    report: none
  standin-poll:
    connector: $STAND_IN
    settings:
      api: $API_A
    secrets: [STAND_IN_TOKEN]
    poll: 10s
    when:
      kind: labeled
      fields.label: go
    workflow: save
    report: none
EOF
echo one >"$SEED/notes.txt"
git -C "$SEED" add -A
git -C "$SEED" commit -q -m "the workflow and the triggers"
git -C "$SEED" push -q origin trunk 2>/dev/null
git clone -q "$BARE" "$PROJECT" 2>/dev/null
echo two >>"$SEED/notes.txt"
git -C "$SEED" commit -q -am "one commit ahead of the project"
git -C "$SEED" push -q origin trunk 2>/dev/null
TRUNK=$(git -C "$BARE" rev-parse trunk)
PROJECT_HEAD=$(git -C "$PROJECT" rev-parse HEAD)
same setup "the remote's default branch" "$(git -C "$BARE" symbolic-ref --short HEAD)" trunk
same setup "the project is one commit behind trunk" "$(git -C "$BARE" rev-parse trunk~1)" "$PROJECT_HEAD"
cp "$SEED/.sous/workflows/save.yaml" "$EVIDENCE/"
sed -e "s#$WORLD#<world>#g" -e "s#$ROOT#<code>#g" "$SEED/.sous/triggers.yaml" >"$EVIDENCE/triggers.yaml"

sous() { (cd "$PROJECT" && bounded 120 node "$SOUS_JS" "$@"); }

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
  URL=
  sleep 0.5
done
same setup "sous serve answers on the world's port" "$URL" "http://127.0.0.1:$PORT"
api() { curl -s --max-time 30 -H "Authorization: Bearer $API_TOKEN" "$URL/api/v1/$1"; }
enc() { node -e 'console.log(encodeURIComponent(process.argv[1]))' "$1"; }
log_json() { sous trigger log --json --limit 500; }
runs_of_delivery() { api "runs?tag=$(enc "sous.trigger=$HASH#$1")&tag=$(enc "sous.delivery=$2")" | jq -r 'if type == "array" then [.[].id] | sort | join(" ") else "unread" end'; }
run_count() { api runs | jq length; }

out=$(sous trigger on --all 2>&1)
same setup "sous trigger on --all exits 0" "$?" 0
echo "$out" | sed 's/^/     | /'
LIST_JSON=$(sous trigger list --json)
address() { jq -r --arg n "$1" '.[] | select(.name == $n) | .address // empty' <<<"$LIST_JSON"; }
HOOK_URL=$(address hook)
same setup "the webhook's address" "$HOOK_URL" "http://127.0.0.1:$PORT/hooks/$HASH/hook"
# The address of a connector trigger with no poll is the generic webhook's form (design 4.2); the
# script builds it from the project hash, since `sous trigger list` gives no address for it.
note "sous trigger list --json gives standin-hook the address '$(address standin-hook)'; service B posts to $STANDIN_HOOK_URL"

# The baseline of the poll trigger, 30 seconds at most.
BASELINE=
for _ in $(seq 1 30); do
  BASELINE=$(log_json | jq -c '[.[] | select(.trigger == "standin-poll" and .outcome == "baseline")] | first // empty')
  [ -n "$BASELINE" ] && break
  sleep 1
done
if [ -n "$BASELINE" ]; then pass setup "standin-poll wrote its baseline line"; else fail setup "standin-poll wrote its baseline line within 30 seconds"; fi

# EXPECTED holds one JSON line per delivery sent: trigger, outcome, delivery id (or "" when the
# delivery was refused before it had one), run.
EXPECTED=$WORLD/expected.jsonl
: >"$EXPECTED"
expect_line() { jq -nc --arg t "$1" --arg o "$2" --arg d "$3" --arg r "$4" --arg w "$5" '{trigger:$t, outcome:$o, delivery:$d, run:$r, what:$w}' >>"$EXPECTED"; }
STATUS=
OUTCOME=
RUN=

# hook_send <tag> <what> <url> <body file> <want status> <want outcome> <want runs> [signature]
# Posts one body, checks the answer and the runs it made, and notes the expected log line.
hook_send() {
  local tag=$1 what=$2 url=$3 body=$4 want_status=$5 want_outcome=$6 want_runs=$7 sig=${8:-} header=${9:-X-Signature-256}
  local before after answer
  before=$(run_count)
  if [ -n "$sig" ]; then
    answer=$(curl -s --max-time 60 -w '\n%{http_code}' -X POST -H 'Content-Type: application/json' -H "$header: $sig" --data-binary "@$body" "$url")
  else
    answer=$(curl -s --max-time 60 -w '\n%{http_code}' -X POST -H 'Content-Type: application/json' --data-binary "@$body" "$url")
  fi
  STATUS=$(tail -n 1 <<<"$answer")
  answer=$(sed '$d' <<<"$answer")
  # A connector's receive may give several deliveries: its answer lists each with its outcome.
  OUTCOME=$(jq -r '.outcome // (.deliveries // [] | if length == 1 then .[0].outcome else "-" end)' <<<"$answer" 2>/dev/null || echo "-")
  RUN=$(jq -r '.run // (.deliveries // [] | .[0].run) // empty' <<<"$answer" 2>/dev/null)
  echo "     POST ${url#"$URL"} -> HTTP $STATUS $answer"
  same "$tag" "$what: HTTP status" "$STATUS" "$want_status"
  if [ "$want_outcome" = started ]; then
    case "$OUTCOME" in started | queued) pass "$tag" "$what: outcome $OUTCOME" ;; *) fail "$tag" "$what: outcome '$OUTCOME', want started or queued" ;; esac
  else
    same "$tag" "$what: outcome" "$OUTCOME" "$want_outcome"
  fi
  after=$(run_count)
  same "$tag" "$what: new runs" "$((after - before))" "$want_runs"
}

B=$WORLD/bodies
mkdir -p "$B"
sign() { printf 'sha256=%s' "$(openssl dgst -sha256 -hmac "$2" -hex <"$1" | sed 's/^.*= //')"; }

echo
echo "== the generic webhook"
printf '%s' '{"id":"w-1","item":"1","who":"ana","bot":false}' >"$B/w1.json"
printf '%s' '{"id":"w-3","item":"3","who":"helper","bot":true}' >"$B/w3.json"
printf '%s' '{"id":"w-4","item":"4","who":"mallory","bot":false}' >"$B/w4.json"
printf '%s' '{"id":"w-5","item":"5","who":"mallory","bot":false}' >"$B/w5.json"
hook_send 1 "webhook w-1, signed" "$HOOK_URL" "$B/w1.json" 202 started 1 "$(sign "$B/w1.json" "$HOOK_SECRET")"
W1_RUN=$RUN
expect_line hook "$OUTCOME" w-1 "$RUN" "webhook w-1"
hook_send 5 "webhook w-1 again, the same body" "$HOOK_URL" "$B/w1.json" 202 duplicate 0 "$(sign "$B/w1.json" "$HOOK_SECRET")"
expect_line hook duplicate w-1 "" "webhook w-1 again"
hook_send 5 "webhook w-3, from a bot" "$HOOK_URL" "$B/w3.json" 202 bot 0 "$(sign "$B/w3.json" "$HOOK_SECRET")"
expect_line hook bot w-3 "" "webhook w-3 from a bot"
hook_send 5 "webhook w-4, signed with another secret" "$HOOK_URL" "$B/w4.json" 401 refused 0 "$(sign "$B/w4.json" "not-the-secret")"
expect_line hook refused "" "" "webhook w-4 with a bad signature"
hook_send 5 "webhook w-5, no signature" "$HOOK_URL" "$B/w5.json" 401 refused 0
expect_line hook refused "" "" "webhook w-5 with no signature"

echo
echo "== the stand-in's receive: service B posts each event, signed, to the stand-in hook trigger"
# svc_b_step <what> <method> <path> <body>: one call to service B, which posts its event before it
# answers. Gives the event id it made.
svc_b_step() {
  local before after
  before=$(run_count)
  svc "$API_B" "$HOOK_TOKEN" "$2" "$3" "$4" >>"$WORLD/service-b-answers.txt"
  echo >>"$WORLD/service-b-answers.txt"
  LATEST=$(svc "$API_B" "$HOOK_TOKEN" GET "/events?after=0&limit=0" | jq -r .latest)
  after=$(run_count)
  note "$1: service B's event $LATEST, new runs $((after - before))"
  NEW_RUNS=$((after - before))
}
svc_b_step "ticket 1 opened by alex" POST /tickets '{"title":"Fix the login","actor":"alex"}'
expect_line standin-hook filtered "$LATEST" "" "stand-in event $LATEST, opened"
svc_b_step "ticket 1 labeled go by alex" POST /tickets/1/labels '{"label":"go","actor":"alex"}'
S_EVENT=$LATEST
same 1 "service B's event $S_EVENT (labeled go) started one run" "$NEW_RUNS" 1
S_RUN=$(runs_of_delivery standin-hook "$S_EVENT")
expect_line standin-hook started "$S_EVENT" "$S_RUN" "stand-in event $S_EVENT, labeled go"
svc_b_step "ticket 2 opened by alex" POST /tickets '{"title":"Second","actor":"alex"}'
expect_line standin-hook filtered "$LATEST" "" "stand-in event $LATEST, opened"
svc_b_step "ticket 2 labeled go by helper[bot]" POST /tickets/2/labels '{"label":"go","actor":"helper[bot]"}'
BOT_EVENT=$LATEST
same 5 "a stand-in label by helper[bot], through the connector's receive, starts nothing" "$NEW_RUNS" 0
expect_line standin-hook bot "$BOT_EVENT" "" "stand-in event $BOT_EVENT, labeled go by helper[bot]"

# The same event again, signed as the service signs it.
svc "$API_B" "$HOOK_TOKEN" GET "/events?after=$((S_EVENT - 1))&limit=1" | jq -cj '.events[0]' >"$B/s-again.json"
same 5 "the body sent again is service B's event $S_EVENT" "$(jq -r .id "$B/s-again.json")" "$S_EVENT"
hook_send 5 "stand-in event $S_EVENT sent again to the connector's receive" "$STANDIN_HOOK_URL" "$B/s-again.json" 202 duplicate 0 "$(sign "$B/s-again.json" "$WEBHOOK_SECRET")" x-standin-signature
expect_line standin-hook duplicate "$S_EVENT" "" "stand-in event $S_EVENT again"
# A new labeled event that would start a run, signed with another secret, then with no signature.
jq -c '.id = 900 | .ticket.id = 9 | .actor = {name: "mallory", bot: false}' "$B/s-again.json" | tr -d '\n' >"$B/s-forged.json"
hook_send 5 "a stand-in labeled event signed with another secret" "$STANDIN_HOOK_URL" "$B/s-forged.json" 401 refused 0 "$(sign "$B/s-forged.json" "not-the-secret")" x-standin-signature
expect_line standin-hook refused "" "" "stand-in event 900 with a bad signature"
jq -c '.id = 901 | .ticket.id = 9' "$B/s-forged.json" | tr -d '\n' >"$B/s-unsigned.json"
hook_send 5 "a stand-in labeled event with no signature" "$STANDIN_HOOK_URL" "$B/s-unsigned.json" 401 refused 0
expect_line standin-hook refused "" "" "stand-in event 901 with no signature"
same setup "service B wrote no failed webhook" "$(grep -c 'answered\|failed' "$WORLD/service-b.err" 2>/dev/null || true)" 0

echo
echo "== the stand-in's poll: service A, polled every 10 seconds"
svc "$API_A" "$POLL_TOKEN" POST /tickets '{"title":"Polled","actor":"alex"}' >/dev/null
P_OPEN=$(svc "$API_A" "$POLL_TOKEN" GET "/events?after=0&limit=0" | jq -r .latest)
svc "$API_A" "$POLL_TOKEN" POST /tickets/1/labels '{"label":"go","actor":"alex"}' >/dev/null
P_EVENT=$(svc "$API_A" "$POLL_TOKEN" GET "/events?after=0&limit=0" | jq -r .latest)
P_RUN=
for _ in $(seq 1 40); do
  P_RUN=$(runs_of_delivery standin-poll "$P_EVENT")
  [ -n "$P_RUN" ] && [ "$P_RUN" != unread ] && break
  P_RUN=
  sleep 1
done
if [ -n "$P_RUN" ]; then pass 1 "the poll took service A's event $P_EVENT (labeled go) within 40 seconds: run $P_RUN"; else fail 1 "the poll took service A's event $P_EVENT within 40 seconds"; fi
expect_line standin-poll filtered "$P_OPEN" "" "service A event $P_OPEN, opened"
expect_line standin-poll started "$P_EVENT" "$P_RUN" "service A event $P_EVENT, labeled go"

echo
echo "== gate 1: each run starts from trunk"
for pair in "hook w-1 $W1_RUN" "standin-hook $S_EVENT $S_RUN" "standin-poll $P_EVENT $P_RUN"; do
  set -- $pair
  trig=$1 del=$2 run=${3:-}
  if [ -z "$run" ]; then fail 1 "$trig delivery $del: a run to check"; continue; fi
  same 1 "$trig delivery $del: exactly one run is tagged with it" "$(runs_of_delivery "$trig" "$del")" "$run"
  sous wait "$run" --timeout 60 --json >"$WORLD/wait-$run.json" 2>&1
  same 1 "$trig delivery $del: run $run ends done (sous wait exit code)" "$?" 0
  START=$(api "runs/$run" | jq -r '.startCommit // empty')
  [ -z "$START" ] && START=$(jq -r '.startCommit // empty' "$SOUS_HOME/runs/$run/run.json" 2>/dev/null)
  same 1 "$trig delivery $del: run $run's startCommit is trunk of the remote" "$START" "$TRUNK"
  differ 1 "$trig delivery $del: run $run's startCommit is not the project folder's HEAD" "$START" "$PROJECT_HEAD"
  same 1 "$trig delivery $del: the step saw trunk at HEAD" "$(cat "$SEEN/$run.head" 2>/dev/null)" "$TRUNK"
  same 1 "$trig delivery $del: the run's event.json is the delivery" "$(jq -r .id "$SEEN/$run.json" 2>/dev/null)" "$del"
  cp "$SEEN/$run.json" "$EVIDENCE/$trig-event.json" 2>/dev/null
  jq '{id, status, startCommit, tags}' "$SOUS_HOME/runs/$run/run.json" >"$EVIDENCE/$trig-run.json" 2>/dev/null
done
same 1 "the project folder's HEAD did not move" "$(git -C "$PROJECT" rev-parse HEAD)" "$PROJECT_HEAD"
same 1 "runs in all: one per started delivery" "$(run_count)" 3

echo
echo "== gate 7: a line for every delivery this script sent"
LOG_ALL=$(log_json)
printf '%s\n' "$LOG_ALL" | jq '[.[] | del(.project)]' >"$EVIDENCE/delivery-log.json"
sous trigger log --limit 500 >"$EVIDENCE/delivery-log.txt" 2>&1
same 7 "sous trigger log exits 0" "$?" 0
for trig in hook standin-hook standin-poll; do
  got=$(jq -c --arg t "$trig" '[.[] | select(.trigger == $t and .outcome != "baseline")] | sort_by(.at) | map({outcome, delivery: (.delivery // ""), run: (.run // "")})' <<<"$LOG_ALL")
  want=$(jq -sc --arg t "$trig" '[.[] | select(.trigger == $t) | {outcome, delivery, run}]' "$EXPECTED")
  same 7 "$trig: lines in the log" "$(jq length <<<"$got")" "$(jq length <<<"$want")"
  n=$(jq length <<<"$want")
  for i in $(seq 0 $((n - 1))); do
    w=$(jq -c ".[$i]" <<<"$want")
    what=$(jq -sr --arg t "$trig" "[.[] | select(.trigger == \$t)][$i].what" "$EXPECTED")
    g=$(jq -c ".[$i] // {}" <<<"$got")
    if [ "$(jq -r .delivery <<<"$w")" = "" ]; then
      # A refused delivery has no id the log can carry: its outcome and run are checked.
      same 7 "$trig, $what: the line's outcome and run" "$(jq -r '"\(.outcome) \(.run)"' <<<"$g")" "$(jq -r '"\(.outcome) \(.run)"' <<<"$w")"
    else
      same 7 "$trig, $what: the line's outcome, delivery and run" "$(jq -r '"\(.outcome) \(.delivery) \(.run)"' <<<"$g")" "$(jq -r '"\(.outcome) \(.delivery) \(.run)"' <<<"$w")"
    fi
  done
done
same 7 "lines with error or problem" "$(jq '[.[] | select(.outcome == "error" or .outcome == "problem")] | length' <<<"$LOG_ALL")" 0
same 7 "the log holds the deliveries sent and the one baseline, nothing more" "$(jq length <<<"$LOG_ALL")" "$(($(wc -l <"$EXPECTED" | tr -d ' ') + 1))"
for secret in "$HOOK_SECRET" "$POLL_TOKEN" "$HOOK_TOKEN" "$WEBHOOK_SECRET"; do
  if grep -rqF "$secret" "$EVIDENCE" "$SOUS_HOME/runs" "$WORLD/serve.out" 2>/dev/null || grep -qF "$secret" <<<"$LOG_ALL"; then
    fail 7 "a secret of secrets.env is in the log, a run file or the evidence"
  else
    pass 7 "the secret ${secret%%-*}-... is in no log line, run file, server output or evidence"
  fi
done

stop_pid "$SERVER_PID"
SERVER_PID=
for pid in $ALL_PIDS; do stop_pid "$pid"; done

########################################################################################
# 3. The kit.

echo
echo "== slice-5/kit.sh"
mkdir -p "$WORK/slice-5"
cp "$PROOF_DIR/slice-5/kit.sh" "$WORK/slice-5/kit.sh"
(cd "$ROOT" && env -u SOUS_HOME -u SOUS_NOTIFY_LOG CODE="$ROOT" SUFFIX="$SUFFIX" "${BOUNDED[@]}" 900 bash "$WORK/slice-5/kit.sh") >"$WORK/kit.out" 2>&1
KIT_CODE=$?
rm -f "$WORK/slice-5/kit.sh"
rm -rf "$OUTDIR/kit$SUFFIX.log"
mv "$WORK/slice-5/kit$SUFFIX.log" "$OUTDIR/" 2>/dev/null
note "slice-5/kit.sh exited $KIT_CODE; its last lines:"
tail -n 3 "$WORK/kit.out" | sed 's/^/     | /'
if [ -f "$OUTDIR/kit$SUFFIX.log" ]; then
  awk '/^(PASS|FAIL) / { print "kit", "kit.sh", $1 }' "$OUTDIR/kit$SUFFIX.log" >>"$TALLY"
  grep '^FAIL ' "$OUTDIR/kit$SUFFIX.log" | sed 's/^/     | /'
fi
if [ "$KIT_CODE" = 0 ]; then record kit kit.sh PASS; echo "PASS [kit] slice-5/kit.sh exits 0"; else record kit kit.sh FAIL; echo "FAIL [kit] slice-5/kit.sh exits 0: it exited $KIT_CODE"; fi

########################################################################################
# The gates.

echo
echo "== part 1, gate by gate"
ANY_FAIL=0
for g in 1 2 3 4 5 6 7 kit; do
  total=$(awk -v g="$g" '$1 == g' "$TALLY" | wc -l | tr -d ' ')
  failed=$(awk -v g="$g" '$1 == g && $3 == "FAIL"' "$TALLY" | wc -l | tr -d ' ')
  from=$(awk -v g="$g" '$1 == g { n[$2]++ } END { for (s in n) printf "%s %d, ", s, n[s] }' "$TALLY" | sed 's/, $//')
  label="gate $g"
  [ "$g" = kit ] && label="the kit"
  if [ "$total" -gt 0 ] && [ "$failed" = 0 ]; then
    echo "$label  PASS  $total checks ($from)"
  else
    ANY_FAIL=1
    echo "$label  FAIL  $failed of $total checks failed ($from)"
  fi
done
beside=$(awk '$1 == "beside"' "$TALLY" | wc -l | tr -d ' ')
beside_failed=$(awk '$1 == "beside" && $3 == "FAIL"' "$TALLY" | wc -l | tr -d ' ')
setup_failed=$(awk '$1 == "setup" && $3 == "FAIL"' "$TALLY" | wc -l | tr -d ' ')
echo "beside the gates: $beside checks of the slice scripts' setup and design sections, $beside_failed failed; part-1.sh setup failures: $setup_failed"
[ "$setup_failed" = 0 ] || ANY_FAIL=1

echo
if [ "$ANY_FAIL" = 0 ]; then
  echo "$NAME passed"
  exit 0
fi
echo "$NAME FAILED"
exit 1
