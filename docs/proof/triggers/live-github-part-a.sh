#!/usr/bin/env bash
# The GitHub live story, part A (poll), steps 1 to 12 of docs/proof/triggers/live-github.md, against
# real GitHub, with no agent and no model.
#
#   GITHUB_TOKEN=... LIVE_REPO=<owner>/sous-live-github bash docs/proof/triggers/live-github-part-a.sh
#
# GITHUB_TOKEN is a token of the account that labels the issue. It reaches the repository's issues,
# contents and pull requests. LIVE_REPO names a repository that has a default branch. The script
# makes the label `sous` when it is missing, and a new issue on each run, so a rerun does not depend
# on an earlier one. At the end it closes the issue and the pull requests its runs opened, and
# leaves the repository.
#
# The world is a fresh temporary folder: a HOME and a sous home of their own, the token in the sous
# home's secrets.env (mode 600) and nowhere else on disk, a server on a free port (never 4318 or
# 4319), and a local bare repository as the project's origin, whose default branch `main` holds the
# story's three .sous files. The run starts from it (design 4.5 and 8.1). This machine cannot
# fetch from GitHub with git unattended, so the workflow's script makes the branch, live.txt and the
# pull request through GitHub's API with `gh`, never with `git push` or a token in a URL.
#
# The token stays in the script's own variable. It goes to `gh` as GH_TOKEN in that one command's
# environment, never on a command line. The server's environment has neither GITHUB_TOKEN nor
# GH_TOKEN, so the run's step gets the token only through its `secrets: [GITHUB_TOKEN]`.
#
# The trigger polls every POLL_SECONDS (default 10, the least design 3.1 allows; the story says 30).
# Every wait is bounded. Each check prints PASS or FAIL with the story's step. A failed check makes
# the script exit 1. A trap stops every process the script started, by its process id, closes the
# issue and pull requests when the end did not, and removes the world. KEEP_WORLD=1 keeps it.
#
# CODE names the checkout to run (default: this repository's root), PORT the server's port (default:
# a free one). The output goes to live-github-part-a.log beside the script, or
# live-github-part-a$SUFFIX.log when SUFFIX is set, such as SUFFIX=-pass-2.

set -uo pipefail

PROOF_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=${CODE:-$(cd "$PROOF_DIR/../../.." && pwd)}
SOUS_JS=$ROOT/packages/cli/dist/cli.js
CONNECTOR=$ROOT/packages/connector-github
NAME=live-github-part-a${SUFFIX:-}
LOG=$PROOF_DIR/$NAME.log
POLL_SECONDS=${POLL_SECONDS:-10}
exec > >(tee "$LOG") 2>&1

echo "$NAME, $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo "code: $ROOT ($(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null))"

TOK=${GITHUB_TOKEN:-}
REPO=${LIVE_REPO:-}
# Neither the token nor an agent's marks reach the server or the runs through the environment.
for name in GITHUB_TOKEN GH_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN CLAUDECODE \
  CLAUDE_CODE_SESSION_ID CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_CHILD_SESSION CLAUDE_CODE_SESSION_ATTENDED \
  CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_MESSAGING_SOCKET CLAUDE_CODE_MESSAGING_TOKEN \
  CLAUDE_CODE_CHILD_NOTES_DIR CLAUDE_CODE_EXECPATH CLAUDE_CONFIG_DIR CLAUDE_CODE_OAUTH_TOKEN \
  ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN OPENAI_API_KEY CODEX_HOME SOUS_HOME SOUS_MEMBER SOUS_RUN_ID \
  SOUS_ENTRY SOUS_BIN NODE_TEST_CONTEXT GIT_DIR GIT_WORK_TREE; do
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
# holds <tag> <what> <command...>: passes when the command succeeds.
holds() {
  local tag=$1 what=$2
  shift 2
  if "$@"; then pass "$tag" "$what"; else fail "$tag" "$what"; fi
}
note() { echo "--   $*"; }

# The token, and any text shaped like a GitHub token, never stays in the log.
token_free_log() {
  sync
  if [ -n "$TOK" ] && grep -qF -f <(printf '%s\n' "$TOK") "$LOG"; then return 1; fi
  if grep -qE 'gh[pousr][_][A-Za-z0-9]{16,}|github[_]pat[_][A-Za-z0-9_]{16,}' "$LOG"; then return 1; fi
  return 0
}

finish() {
  echo
  if token_free_log; then pass end "the log holds neither the token nor any text shaped like a GitHub token"; else fail end "the log holds neither the token nor any text shaped like a GitHub token"; fi
  if [ "$FAILS" -eq 0 ]; then
    echo "$NAME passed: $CHECKS checks"
    exit 0
  fi
  echo "$NAME FAILED: $FAILS of $CHECKS checks failed, in:$FAILED_TAGS"
  exit 1
}

if [ ! -f "$SOUS_JS" ]; then
  fail setup "the built command $SOUS_JS is there. Run pnpm install && pnpm build."
  finish
fi
if [ -z "$TOK" ] || [ -z "$REPO" ]; then
  fail setup "GITHUB_TOKEN and LIVE_REPO are set"
  finish
fi
for tool in gh jq git node curl; do
  command -v "$tool" >/dev/null || { fail setup "$tool is on the PATH"; finish; }
done

WORLD=$(mktemp -d "${TMPDIR:-/tmp}/sous-live-github.XXXXXX")
WORLD=$(cd "$WORLD" && pwd -P)
export HOME=$WORLD/user
export SOUS_HOME=$WORLD/sous-home
export SOUS_NOTIFY_LOG=$WORLD/notifications.jsonl
export XDG_CONFIG_HOME=$HOME/.config XDG_DATA_HOME=$HOME/.local/share XDG_CACHE_HOME=$HOME/.cache
export GIT_CONFIG_NOSYSTEM=1
export GH_PROMPT_DISABLED=1 GH_NO_UPDATE_NOTIFIER=1 NO_COLOR=1
PROJECT=$WORLD/project
mkdir -p "$HOME" "$SOUS_HOME"
: >"$SOUS_NOTIFY_LOG"

SERVER_PID=
ALL_PIDS=""
ISSUE=
CLOSED=0

# gh as the token's account. The token goes in this one command's environment only.
ghx() { GH_TOKEN="$TOK" gh "$@"; }
api() { ghx api -H "X-GitHub-Api-Version: 2022-11-28" "$@"; }

stop_server_pid() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill -INT "$SERVER_PID" 2>/dev/null
    for _ in $(seq 1 20); do kill -0 "$SERVER_PID" 2>/dev/null || break; sleep 0.5; done
    kill -0 "$SERVER_PID" 2>/dev/null && kill -9 "$SERVER_PID" 2>/dev/null
    echo "--   stopped the server $SERVER_PID"
  fi
  SERVER_PID=
}

# The processes this script started that still live: by the ids it saw, the run workers, and any
# process whose command line names the world, which is new on each run.
left_pids() {
  local pid f
  for pid in $ALL_PIDS; do kill -0 "$pid" 2>/dev/null && echo "$pid"; done
  for f in "$SOUS_HOME"/runs/*/run.json; do
    [ -f "$f" ] || continue
    pid=$(jq -r '.pid // empty' "$f" 2>/dev/null)
    [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && echo "$pid"
  done
  ps -axo pid=,command= | grep -F -e "$WORLD" | grep -v -e "grep -F" | awk '{print $1}'
}

# Closes the issue and the pull requests the runs opened for it, as the story's end asks.
close_story() {
  [ -n "$ISSUE" ] || return 0
  local pr
  for pr in $(api "repos/$REPO/pulls?state=open&per_page=100" --jq ".[] | select(.title == \"A line for issue $ISSUE\") | .number" 2>/dev/null); do
    ghx pr close "$pr" --repo "$REPO" >/dev/null 2>&1 && echo "--   closed pull request #$pr"
  done
  ghx issue close "$ISSUE" --repo "$REPO" >/dev/null 2>&1 && echo "--   closed issue #$ISSUE"
  CLOSED=1
}

cleanup() {
  local code=$? left="" pid
  trap - EXIT
  stop_server_pid
  SERVER_PID=$(jq -r '.pid // empty' "$SOUS_HOME/server.json" 2>/dev/null)
  stop_server_pid
  for pid in $(left_pids | sort -u); do
    [ "$pid" = "$$" ] && continue
    kill "$pid" 2>/dev/null && left="$left $pid"
  done
  [ -n "$left" ] && echo "--   stopped processes left at the end:$left"
  [ "$CLOSED" = 1 ] || close_story
  if [ "${KEEP_WORLD:-}" = 1 ]; then echo "--   kept the world in $WORLD"; else rm -rf "$WORLD"; fi
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# wait_for <seconds> <command...>: runs the command every second until it succeeds.
wait_for() {
  local limit=$1
  shift
  for _ in $(seq 1 "$limit"); do "$@" && return 0; sleep 1; done
  return 1
}
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }

sous() { (cd "$PROJECT" && node "$SOUS_JS" "$@") 2>&1; }
log_json() { (cd "$PROJECT" && node "$SOUS_JS" trigger log issues-labeled --json --limit 500) 2>/dev/null; }
log_count() { log_json | jq 'length'; }
line_of() { log_json | jq -c --arg d "$1" '[.[] | select(.delivery == $d)] | first // empty'; }
lines_of() { log_json | jq --arg d "$1" '[.[] | select(.delivery == $d)] | length'; }
has_line() { [ -n "$(line_of "$1")" ]; }
comments() { api "repos/$REPO/issues/$ISSUE/comments?per_page=100" -H "Accept: application/vnd.github.full+json"; }
comment_count() { comments | jq 'length'; }
has_comments() { [ "$(comment_count)" -ge "$1" ]; }

########################################################################################
echo
echo "== setup: the repository, the account, the label and a new issue"
REPO_JSON=$(api "repos/$REPO")
same setup "the token reads $REPO" "$(jq -r '.full_name // "unread"' <<<"$REPO_JSON")" "$REPO"
FULL=$(jq -r .full_name <<<"$REPO_JSON")
BASE=$(jq -r .default_branch <<<"$REPO_JSON")
note "$FULL is private: $(jq -r .private <<<"$REPO_JSON"), default branch $BASE"
LOGIN=$(api user --jq .login)
note "the token's account, which labels the issue: $LOGIN"
if ! api "repos/$REPO/labels/sous" --jq .name >/dev/null 2>&1; then
  ghx label create sous --repo "$REPO" --color 5319e7 --description "Starts a sous run" >/dev/null 2>&1
  note "made the label sous"
fi
same setup "the label sous exists" "$(api "repos/$REPO/labels/sous" --jq .name 2>/dev/null)" sous
STAMP=$(date -u +%Y-%m-%dT%H:%M:%SZ)
ISSUE_URL=$(ghx issue create --repo "$REPO" --title "Live story: add a line" --body "The issue of the sous live story, part A, made by live-github-part-a.sh at $STAMP." 2>/dev/null)
ISSUE=${ISSUE_URL##*/}
note "the issue: $ISSUE_URL"
same setup "the new issue has no label" "$(api "repos/$REPO/issues/$ISSUE" --jq '[.labels[].name] | length')" 0
ITEM="github:$FULL#$ISSUE"

echo
echo "== setup: the sous home, the remote and the project"
git config --global user.email qa@example.com
git config --global user.name "sous qa"
git config --global commit.gpgsign false
git config --global init.defaultBranch main
PORT=${PORT:-$(free_port)}
while [ "$PORT" = 4318 ] || [ "$PORT" = 4319 ]; do PORT=$(free_port); done
printf '{\n  "port": %s\n}\n' "$PORT" >"$SOUS_HOME/config.json"
printf 'GITHUB_TOKEN=%s\n' "$TOK" >"$SOUS_HOME/secrets.env"
chmod 600 "$SOUS_HOME/secrets.env"
same setup "secrets.env is readable by its owner alone" "$(ls -l "$SOUS_HOME/secrets.env" | cut -c1-10)" "-rw-------"
same setup "the script's environment has no GITHUB_TOKEN or GH_TOKEN" "$(env | grep -cE '^(GITHUB_TOKEN|GH_TOKEN)=')" 0

BARE=$WORLD/remote.git
SEED=$WORLD/seed
git init -q --bare -b main "$BARE"
git clone -q "$BARE" "$SEED" 2>/dev/null
mkdir -p "$SEED/.sous/workflows" "$SEED/.sous/scripts"
cat >"$SEED/.sous/triggers.yaml" <<EOF
triggers:
  issues-labeled:
    connector: $CONNECTOR
    settings:
      repo: $REPO
    secrets: [GITHUB_TOKEN]
    poll: ${POLL_SECONDS}s
    when:
      kind: labeled
      fields.label: sous
    workflow: live-pr
    inputs:
      ticket: "{{ item }}"
    report:
      to: source
      link: pr_url
EOF
cat >"$SEED/.sous/workflows/live-pr.yaml" <<'EOF'
name: live-pr
description: Open a pull request for the issue that started the run.
inputs:
  ticket: { type: string, required: true }
results:
  pr_url: open-pr/pr-url.txt
steps:
  - id: open-pr
    script: .sous/scripts/open-pr.sh
    secrets: [GITHUB_TOKEN]
    outputs:
      pr-url.txt: The pull request's address.
EOF
{
  echo '#!/bin/sh'
  echo "# Opens a pull request for the issue through GitHub's API: no git push, no token in a URL."
  echo 'set -eu'
  echo "repo=$REPO"
  cat <<'EOF'
number="${SOUS_INPUT_TICKET##*#}"
branch="live-$SOUS_RUN_ID"
line="A line for issue $number."
export GH_TOKEN="$GITHUB_TOKEN"
base=$(gh api "repos/$repo" --jq .default_branch)
sha=$(gh api "repos/$repo/git/ref/heads/$base" --jq .object.sha)
gh api -X POST "repos/$repo/git/refs" -f ref="refs/heads/$branch" -f sha="$sha" --jq .ref
# Append to live.txt when the branch has it, as the story's `>> live.txt` does.
old=""
if file_sha=$(gh api "repos/$repo/contents/live.txt?ref=$branch" --jq .sha 2>/dev/null); then
  old=$(gh api "repos/$repo/contents/live.txt?ref=$branch" --jq .content | tr -d '\n' | base64 -d)
else
  file_sha=""
fi
if [ -n "$old" ]; then content=$(printf '%s\n%s\n' "$old" "$line" | base64 | tr -d '\n'); else content=$(printf '%s\n' "$line" | base64 | tr -d '\n'); fi
if [ -n "$file_sha" ]; then
  gh api -X PUT "repos/$repo/contents/live.txt" -f message="$line" -f content="$content" -f branch="$branch" -f sha="$file_sha" --jq .commit.sha
else
  gh api -X PUT "repos/$repo/contents/live.txt" -f message="$line" -f content="$content" -f branch="$branch" --jq .commit.sha
fi
gh pr create --repo "$repo" --base "$base" --head "$branch" \
  --title "A line for issue $number" --body "Closes #$number." > "$SOUS_OUT/pr-url.txt"
cat "$SOUS_OUT/pr-url.txt"
EOF
} >"$SEED/.sous/scripts/open-pr.sh"
chmod +x "$SEED/.sous/scripts/open-pr.sh"
echo "# The project of the sous live story." >"$SEED/README.md"
git -C "$SEED" add -A
git -C "$SEED" commit -q -m "The live story's trigger and workflow."
git -C "$SEED" push -q origin main 2>/dev/null
git clone -q "$BARE" "$PROJECT" 2>/dev/null
REMOTE_HEAD=$(git -C "$BARE" rev-parse main)
same setup "the project's origin is the local bare repository" "$(git -C "$PROJECT" remote get-url origin)" "$BARE"
same setup "the remote's default branch" "$(git -C "$BARE" symbolic-ref --short HEAD)" main
note "triggers.yaml:"
sed -e "s#$WORLD#<world>#g" -e "s#$ROOT#<sous>#g" "$PROJECT/.sous/triggers.yaml" | sed 's/^/       /'
note "the server's port: $PORT; the trigger polls every ${POLL_SECONDS}s"

########################################################################################
echo
echo "== step 1: sous connector check <sous>/packages/connector-github"
OUT=$(sous connector check "$CONNECTOR")
code=$?
echo "$OUT" | sed 's/^/     /'
same 1 "sous connector check exits 0" "$code" 0
same 1 "the kit's checks that passed" "$(grep -cE '^check [0-9]+  passed' <<<"$OUT")" 7
same 1 "lines that did not pass" "$(grep -E '^(check|case) ' <<<"$OUT" | grep -vc '  passed')" 0
# A command that finds no server starts one by itself. Stop it, so step 2 starts the server.
AUTO=$(jq -r '.pid // empty' "$SOUS_HOME/server.json" 2>/dev/null)
if [ -n "$AUTO" ]; then
  ALL_PIDS="$ALL_PIDS $AUTO"
  note "the check started a server by itself, pid $AUTO; sous serve --stop"
  sous serve --stop | sed 's/^/     /'
  gone() { ! kill -0 "$AUTO" 2>/dev/null; }
  holds 1 "the server the check started, $AUTO, stopped" wait_for 15 gone
fi

########################################################################################
echo
echo "== step 2: sous serve in a terminal of its own"
# The server inherits this environment. macOS's ps shows no process's environment, so the check
# reads the environment the server starts with, here, from a child shell as the server is one.
same 2 "the environment sous serve starts with has no GITHUB_TOKEN or GH_TOKEN" "$(sh -c 'env' | grep -cE '^(GITHUB_TOKEN|GH_TOKEN)=')" 0
(cd "$PROJECT" && exec node "$SOUS_JS" serve --no-open) >"$WORLD/serve-1.out" 2>&1 &
SERVER_PID=$!
ALL_PIDS="$ALL_PIDS $SERVER_PID"
served() { grep -q "Serving the page at" "$WORLD/serve-1.out" 2>/dev/null && [ -f "$SOUS_HOME/server.json" ]; }
holds 2 "sous serve printed its address within 30 seconds" wait_for 30 served
sed 's/^/     /' "$WORLD/serve-1.out"
same 2 "the address sous serve printed" "$(grep -o 'http://[^ ]*' "$WORLD/serve-1.out" | head -1)" "http://127.0.0.1:$PORT"
same 2 "server.json names the server this script started" "$(jq -r .pid "$SOUS_HOME/server.json")" "$SERVER_PID"

########################################################################################
echo
echo "== step 3: sous trigger on issues-labeled"
OUT=$(sous trigger on issues-labeled)
code=$?
echo "     $OUT"
same 3 "sous trigger on exits 0" "$code" 0
same 3 "what it says" "$OUT" "issues-labeled is on."
same 3 "sous trigger list gives the trigger on" "$(sous trigger list --json | jq -c '[.[] | {name, on}]')" '[{"name":"issues-labeled","on":true}]'

########################################################################################
echo
echo "== step 4: sous trigger log issues-labeled, after two polls"
has_baseline() { [ "$(log_json | jq '[.[] | select(.outcome == "baseline")] | length')" -ge 1 ]; }
holds 4 "the first poll wrote its baseline line within 40 seconds" wait_for 40 has_baseline
sleep $((POLL_SECONDS * 2 + 5))
sous trigger log issues-labeled | sed 's/^/     /'
same 4 "the log's lines: one baseline, nothing else" "$(log_json | jq -c '[.[].outcome]')" '["baseline"]'
same 4 "sous status" "$(sous status)" "No runs yet. Start one with sous run."
same 4 "run folders in the sous home" "$(find "$SOUS_HOME/runs" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l | tr -d ' ')" 0
same 4 "comments on issue #$ISSUE" "$(comment_count)" 0

########################################################################################
echo
echo "== step 5: on GitHub, $LOGIN adds the label sous to issue #$ISSUE"
ghx issue edit "$ISSUE" --repo "$REPO" --add-label sous >/dev/null
same 5 "gh issue edit --add-label exits 0" "$?" 0
EVENTS=$(api "repos/$REPO/issues/$ISSUE/events?per_page=100")
E1=$(jq -r '[.[] | select(.event == "labeled")] | last | .id' <<<"$EVENTS")
note "GitHub's event: $(jq -c --arg e "$E1" '.[] | select((.id | tostring) == $e) | {id, event, label: .label.name, actor: .actor.login, type: .actor.type, created_at}' <<<"$EVENTS")"
same 5 "GitHub gives the labeled event's actor and type" "$(jq -r --arg e "$E1" '.[] | select((.id | tostring) == $e) | "\(.actor.login) \(.actor.type) \(.label.name)"' <<<"$EVENTS")" "$LOGIN User sous"

########################################################################################
echo
echo "== step 6: sous trigger log issues-labeled, within a minute"
holds 6 "the log has a line for GitHub's event $E1 within 60 seconds" wait_for 60 has_line "$E1"
sous trigger log issues-labeled | sed 's/^/     /'
L1=$(line_of "$E1")
note "the line: $(sed "s#$WORLD#<world>#g" <<<"$L1")"
R1=$(jq -r '.run // empty' <<<"$L1")
same 6 "its item" "$(jq -r .item <<<"$L1")" "$ITEM"
same 6 "its outcome" "$(jq -r .outcome <<<"$L1")" started
holds 6 "it names a run: $R1" test -n "$R1"
# The log line has no actor or kind field. The delivery it names is GitHub's event $E1 (step 5),
# and the run's attached event.json is that delivery.
EV=$SOUS_HOME/runs/$R1/attached/event.json
note "the delivery the line names, the run's event.json: $(jq -c '{id, kind, item, actor, fields, title}' "$EV" 2>/dev/null)"
same 6 "the delivery's id, kind and label" "$(jq -r '"\(.id) \(.kind) \(.fields.label)"' "$EV" 2>/dev/null)" "$E1 labeled sous"
same 6 "the delivery's actor: the account's login, not a bot" "$(jq -c .actor "$EV" 2>/dev/null)" "{\"name\":\"$LOGIN\",\"bot\":false}"
same 6 "lines for event $E1" "$(lines_of "$E1")" 1
same 4.5 "the run started from the remote's default branch: startCommit" "$(jq -r .startCommit "$SOUS_HOME/runs/$R1/run.json" 2>/dev/null)" "$REMOTE_HEAD"
same 4.5 "the run's tags" "$(jq -c '.tags | [.["sous.item"], .["sous.delivery"]]' "$SOUS_HOME/runs/$R1/run.json" 2>/dev/null)" "[\"$ITEM\",\"$E1\"]"

########################################################################################
echo
echo "== step 7: sous status $R1"
sous wait "$R1" --timeout 90 >/dev/null
same 7 "sous wait $R1 exits 0 (done)" "$?" 0
OUT=$(sous status "$R1")
sed 's/^/     /' <<<"$OUT"
same 7 "the first line of sous status" "$(head -1 <<<"$OUT" | awk '{print $1, $2}')" "$R1 done"
S1=$(sous status "$R1" --json)
same 7 "the run's status (json)" "$(jq -r .status <<<"$S1")" "done"
PR1=$(jq -r '[.results[]? | select(.name == "pr_url") | .value] | first // empty' <<<"$S1")
note "the result pr_url: $PR1"
holds 7 "the result pr_url is a pull request of $FULL" grep -qE "^https://github.com/$FULL/pull/[0-9]+\$" <<<"$PR1"
PRN1=${PR1##*/}

########################################################################################
echo
echo "== step 8: issue #$ISSUE on GitHub"
holds 8 "issue #$ISSUE has two comments within 60 seconds" wait_for 60 has_comments 2
sleep 4
C=$(comments)
jq -c '.[] | {user: .user.login, created_at, body}' <<<"$C" | sed 's/^/     /'
same 8 "the comments' bodies: started, then done with the pull request's link, each with the mark" "$(jq -c '[.[].body]' <<<"$C")" "[\"The run started.\\n\\n<!-- sous -->\",\"The run is done.\\n\\n$PR1\\n\\n<!-- sous -->\"]"
same 8 "the comments' author" "$(jq -r '[.[].user.login] | unique | join(" ")' <<<"$C")" "$LOGIN"
same 8 "the mark shows in no comment's HTML" "$(jq '[.[] | select(.body_html | test("sous --|&lt;!--"))] | length' <<<"$C")" 0
same 8 "the started comment's HTML" "$(jq -r '.[0].body_html' <<<"$C" | tr -d '\n')" '<p dir="auto">The run started.</p>'
same 8 "the done comment's HTML links the pull request" "$(jq -r '.[1].body_html' <<<"$C" | grep -o "href=\"$PR1\"" | head -1)" "href=\"$PR1\""
STARTED_AT=$(jq -r '.[0].created_at' <<<"$C")
ENDED_AT=$(jq -r '.endedAt // empty' <<<"$S1")
note "started comment at $STARTED_AT, run created $(jq -r .createdAt <<<"$S1"), ended $ENDED_AT"
holds 7.0 "the started comment came no later than the run's end, to the second (design 7)" \
  node -e 'process.exit(Date.parse(process.argv[1]) <= Math.floor(Date.parse(process.argv[2]) / 1000) * 1000 ? 0 : 1)' "$STARTED_AT" "$ENDED_AT"

########################################################################################
echo
echo "== step 9: the pull request on GitHub"
PRS=$(api "repos/$REPO/pulls?state=all&per_page=100")
same 9 "pull requests titled 'A line for issue $ISSUE'" "$(jq --arg t "A line for issue $ISSUE" '[.[] | select(.title == $t)] | length' <<<"$PRS")" 1
P1=$(jq -c --argjson n "$PRN1" '.[] | select(.number == $n) | {number, title, state, head: .head.ref, base: .base.ref, body, html_url, user: .user.login}' <<<"$PRS")
note "pull request: $P1"
same 9 "its title, state, head and base" "$(jq -r '"\(.title) | \(.state) | \(.head) | \(.base)"' <<<"$P1")" "A line for issue $ISSUE | open | live-$R1 | $BASE"
same 9 "its body" "$(jq -r .body <<<"$P1")" "Closes #$ISSUE."
same 9 "its address is the run's pr_url" "$(jq -r .html_url <<<"$P1")" "$PR1"
same 9 "its change" "$(api "repos/$REPO/pulls/$PRN1/files" --jq '[.[] | {filename, patch}]' | jq -c .)" "[{\"filename\":\"live.txt\",\"patch\":\"@@ -0,0 +1 @@\\n+A line for issue $ISSUE.\"}]"

########################################################################################
echo
echo "== step 10: two polls later, sous trigger log issues-labeled"
N_BEFORE=$(log_count)
sleep $((POLL_SECONDS * 2 + 5))
sous trigger log issues-labeled | sed 's/^/     /'
same 10 "log lines, two polls later" "$(log_count)" "$N_BEFORE"
same 10 "comments on issue #$ISSUE, two polls later" "$(comment_count)" 2

########################################################################################
echo
echo "== step 11: stop sous serve; remove the label and add it again; start sous serve"
OLD=$SERVER_PID
kill -INT "$SERVER_PID"
stopped() { ! kill -0 "$OLD" 2>/dev/null; }
holds 11 "Ctrl-C (SIGINT) stopped sous serve, pid $OLD, within 15 seconds" wait_for 15 stopped
SERVER_PID=
same 11 "server.json is gone" "$(test -e "$SOUS_HOME/server.json" && echo there || echo gone)" gone
same 11 "no process of the world is left while the server is down" "$(left_pids | sort -u | grep -v "^$$\$" | tr '\n' ' ')" ""
ghx issue edit "$ISSUE" --repo "$REPO" --remove-label sous >/dev/null
same 11 "gh issue edit --remove-label exits 0" "$?" 0
sleep 2
ghx issue edit "$ISSUE" --repo "$REPO" --add-label sous >/dev/null
same 11 "gh issue edit --add-label exits 0" "$?" 0
EVENTS=$(api "repos/$REPO/issues/$ISSUE/events?per_page=100")
jq -c '.[] | {id, event, label: .label.name, actor: .actor.login, created_at}' <<<"$EVENTS" | sed 's/^/     /'
U=$(jq -r '[.[] | select(.event == "unlabeled")] | last | .id' <<<"$EVENTS")
E2=$(jq -r '[.[] | select(.event == "labeled")] | last | .id' <<<"$EVENTS")
same 11 "GitHub's events on the issue: labeled, unlabeled, labeled" "$(jq -c '[.[].event]' <<<"$EVENTS")" '["labeled","unlabeled","labeled"]'
sleep 2
(cd "$PROJECT" && exec node "$SOUS_JS" serve --no-open) >"$WORLD/serve-2.out" 2>&1 &
SERVER_PID=$!
ALL_PIDS="$ALL_PIDS $SERVER_PID"
served2() { grep -q "Serving the page at" "$WORLD/serve-2.out" 2>/dev/null && [ -f "$SOUS_HOME/server.json" ]; }
holds 11 "sous serve started again within 30 seconds" wait_for 30 served2
sed 's/^/     /' "$WORLD/serve-2.out"
both_lines() { has_line "$U" && has_line "$E2"; }
holds 11 "the log has lines for $U and $E2 within 60 seconds" wait_for 60 both_lines
LU=$(line_of "$U")
L2=$(line_of "$E2")
same 11 "the unlabeled event $U: outcome" "$(jq -r .outcome <<<"$LU")" filtered
note "why: $(jq -r .why <<<"$LU")"
same 11 "the labeled event $E2: outcome" "$(jq -r .outcome <<<"$L2")" started
R2=$(jq -r '.run // empty' <<<"$L2")
holds 11 "it names a new run: $R2" test -n "$R2" -a "$R2" != "$R1"
sous wait "$R2" --timeout 90 >/dev/null
same 11 "sous wait $R2 exits 0 (done)" "$?" 0
S2=$(sous status "$R2" --json)
PR2=$(jq -r '[.results[]? | select(.name == "pr_url") | .value] | first // empty' <<<"$S2")
note "run $R2: $(jq -c '{status, results}' <<<"$S2")"
holds 11 "issue #$ISSUE has four comments within 60 seconds" wait_for 60 has_comments 4
sleep $((POLL_SECONDS * 2 + 5))
sous trigger log issues-labeled | sed 's/^/     /'
same 11 "the whole log, two polls after the run: each delivery once" "$(log_json | jq -c '[.[] | [.delivery // "-", .outcome]]')" "[[\"-\",\"baseline\"],[\"$E1\",\"started\"],[\"$U\",\"filtered\"],[\"$E2\",\"started\"]]"
same 11 "the comments of the second run: started, then done with its pull request's link" "$(comments | jq -c '[.[2:][].body]')" "[\"The run started.\\n\\n<!-- sous -->\",\"The run is done.\\n\\n$PR2\\n\\n<!-- sous -->\"]"
same 11 "comments on issue #$ISSUE in all" "$(comment_count)" 4
same 11 "pull requests titled 'A line for issue $ISSUE'" "$(api "repos/$REPO/pulls?state=all&per_page=100" --jq "[.[] | select(.title == \"A line for issue $ISSUE\")] | length")" 2

########################################################################################
echo
echo "== step 12: sous trigger off issues-labeled"
OUT=$(sous trigger off issues-labeled)
code=$?
echo "     $OUT"
same 12 "sous trigger off exits 0" "$code" 0
same 12 "what it says" "$OUT" "issues-labeled is off."
same 12 "sous trigger list gives the trigger off" "$(sous trigger list --json | jq -c '[.[] | {name, on}]')" '[{"name":"issues-labeled","on":false}]'
same 12 "on.json lists no trigger" "$(jq -c . "$SOUS_HOME/triggers/on.json" 2>/dev/null)" "[]"
N_OFF=$(log_count)
sleep $((POLL_SECONDS + 5))
same 12 "no log line after the trigger is off" "$(log_count)" "$N_OFF"

########################################################################################
echo
echo "== the end: stop the server, close the story's issue and pull requests"
OLD=$SERVER_PID
stop_server_pid
gone_end() { ! kill -0 "$OLD" 2>/dev/null; }
holds end "the server $OLD stopped" wait_for 15 gone_end
same end "no process the script started is left" "$(left_pids | sort -u | grep -v "^$$\$" | tr '\n' ' ')" ""
close_story
same end "issue #$ISSUE is closed" "$(api "repos/$REPO/issues/$ISSUE" --jq .state)" closed
same end "open pull requests titled 'A line for issue $ISSUE'" "$(api "repos/$REPO/pulls?state=open&per_page=100" --jq "[.[] | select(.title == \"A line for issue $ISSUE\")] | length")" 0
note "left on GitHub for the owner: issue $ISSUE_URL, pull requests $PR1 and $PR2, branches live-$R1 and live-$R2"

finish
