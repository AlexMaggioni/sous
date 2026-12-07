#!/usr/bin/env bash
# Gate 15: `pnpm test` passes, the pull request is open, and "Build & test" is green.
#
# Run from the repository root, after `pnpm install`, with the branch pushed:
#   bash docs/proof/schedules/gate-15.sh
#   KEEP_GOING=1 bash docs/proof/schedules/gate-15.sh   # run every step, even after a failure
# It needs `gh` with a login that can read the repository. GH_TOKEN picks one, for example
# GH_TOKEN=$(gh auth token -u AlexMaggioni). REPO names the repository, AlexMaggioni/sous unless
# set. The script checks the code at HEAD. No tracked file has a change, origin/main is in HEAD's
# history, and origin's copy of the branch is HEAD. It reads the verdicts of gates 1 to 14. It
# reads the branch's pull request with `gh pr view`, which must be open, not a draft, into main,
# with its head at HEAD. It runs `pnpm test`, which builds every package, type-checks them and
# runs every test, and keeps each suite's summary. Then it waits, up to WAIT_MIN minutes (25
# unless set), while "Build & test" on the pull request's head is queued or running, and wants it
# to pass. It spends no tokens and merges nothing. Output goes to the terminal and to
# docs/proof/schedules/gate-15/run.log. It stops at the first failed step and exits non-zero,
# unless KEEP_GOING=1, which runs every step and still exits non-zero when one failed.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
cd "$ROOT"
OUT="$HERE/gate-15"
mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
REPO="${REPO:-AlexMaggioni/sous}"
WAIT_MIN="${WAIT_MIN:-25}"
BRANCH=$(git rev-parse --abbrev-ref HEAD)
HEAD_FULL=$(git rev-parse HEAD)
HEAD_SHORT=$(git rev-parse --short HEAD)
TESTLOG=$(mktemp "${TMPDIR:-/tmp}/sous-gate-15.XXXXXX")
GHERR=$(mktemp "${TMPDIR:-/tmp}/sous-gate-15.XXXXXX")
trap 'rm -f "$TESTLOG" "$GHERR"' EXIT
failed=0

finish() {
  if [ "$failed" = 0 ]; then echo "gate 15: all steps passed" | tee -a "$LOG"; else echo "gate 15: FAILED, see $LOG" | tee -a "$LOG"; fi
  exit $failed
}

step() {
  local name="$1"; shift
  echo "== $name" | tee -a "$LOG"
  if "$@" >>"$LOG" 2>&1; then
    echo "   ok" | tee -a "$LOG"
  else
    echo "   FAILED (exit $?)" | tee -a "$LOG"
    failed=1
    [ "${KEEP_GOING:-}" = 1 ] || finish
  fi
}

echo "# gate 15, commit $HEAD_SHORT on $BRANCH, $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

# 1. The code under test is HEAD. Only this gate's own log may differ.
clean_tree() {
  local changed
  changed=$(git status --porcelain --untracked-files=no -- . ':(exclude)docs/proof/schedules/gate-15')
  if [ -n "$changed" ]; then
    echo "     WANT no change to a tracked file:"; echo "$changed" | sed 's/^/       /'; return 1
  fi
  echo "     HEAD $HEAD_FULL, and no tracked file has a change"
}

# 2. The branch holds main as it is now, so the pull request adds only this work.
main_in_history() {
  git fetch -q origin main || { echo "     WANT git fetch origin main to work"; return 1; }
  local main; main=$(git rev-parse --short origin/main)
  if git merge-base --is-ancestor origin/main HEAD; then
    echo "     origin/main is $main, in HEAD's history"
  else
    echo "     WANT origin/main $main in HEAD's history. Merge it first"; return 1
  fi
}

# 3. origin's copy of the branch is HEAD.
pushed() {
  local remote; remote=$(git ls-remote origin "refs/heads/$BRANCH" | cut -f1)
  if [ "$remote" = "$HEAD_FULL" ]; then
    echo "     origin's $BRANCH is $remote"
  else
    echo "     WANT origin's $BRANCH at $HEAD_FULL, got ${remote:-no branch}"; return 1
  fi
}

# 4. Each earlier gate's report gives the verdict passed.
verdicts() {
  local n f line bad=0
  for n in 01 02 03 04 05 06 07 08 09 10 11 12 13 14; do
    f="$HERE/gate-$n.md"
    line=$(grep -m1 '^Verdict:' "$f" 2>/dev/null)
    case "$line" in
      "Verdict: passed"*) echo "     gate-$n.md: $line" ;;
      *) echo "     WANT gate-$n.md to start its verdict with 'Verdict: passed', got: ${line:-nothing}"; bad=1 ;;
    esac
  done
  return $bad
}

# 5. The branch's pull request is open, not a draft, into main, with its head at HEAD.
pr_open() {
  local got number url state draft base head merged bad=0
  got=$(gh pr view "$BRANCH" --repo "$REPO" --json number,url,state,isDraft,baseRefName,headRefOid,mergedAt \
    --jq '"\(.number) \(.url) \(.state) \(.isDraft) \(.baseRefName) \(.headRefOid) \(.mergedAt)"' 2>"$GHERR") \
    || { echo "     WANT gh pr view to find the pull request of $BRANCH on $REPO:"; sed 's/^/       /' "$GHERR"; return 1; }
  read -r number url state draft base head merged <<<"$got"
  echo "     pull request #$number, $url"
  echo "     state $state, draft $draft, base $base, head $head, merged at $merged"
  [ "$state" = OPEN ] || { echo "     WANT state OPEN"; bad=1; }
  [ "$draft" = false ] || { echo "     WANT a pull request that is not a draft"; bad=1; }
  [ "$base" = main ] || { echo "     WANT base main"; bad=1; }
  [ "$head" = "$HEAD_FULL" ] || { echo "     WANT head $HEAD_FULL. Push the branch"; bad=1; }
  [ "$merged" = null ] || { echo "     WANT a pull request nobody merged"; bad=1; }
  return $bad
}

# 6. `pnpm test` exits 0, and each of the four suites gives its summary with no failure.
pnpm_test() {
  local code bad=0
  pnpm test >"$TESTLOG" 2>&1; code=$?
  echo "     pnpm test exit $code, $(wc -l <"$TESTLOG" | tr -d ' ') lines of output"
  grep -E '^ℹ (tests|pass|fail|skipped) |^packages/(harnesses|cli) test: ℹ (tests|pass|fail|skipped) |^packages/view test: +(Test Files|Tests) ' "$TESTLOG" \
    | sed 's/^/     /'
  [ "$code" = 0 ] || { echo "     WANT exit 0. The last 40 lines:"; tail -40 "$TESTLOG" | sed 's/^/       /'; bad=1; }
  grep -qE '^ℹ fail 0$' "$TESTLOG" || { echo "     WANT the architecture test's summary with fail 0"; bad=1; }
  grep -qE '^packages/view test: +Tests +[0-9]+ passed \([0-9]+\)$' "$TESTLOG" \
    || { echo "     WANT the view's summary with every test passed"; bad=1; }
  grep -qE '^packages/harnesses test: ℹ fail 0$' "$TESTLOG" || { echo "     WANT the harnesses' summary with fail 0"; bad=1; }
  grep -qE '^packages/cli test: ℹ fail 0$' "$TESTLOG" || { echo "     WANT the cli's summary with fail 0"; bad=1; }
  return $bad
}

# 7. "Build & test" on the pull request's head passed. While it is queued or running, wait.
green() {
  local got head status conclusion url last="" waited=0
  while :; do
    got=$(gh pr view "$BRANCH" --repo "$REPO" --json headRefOid,statusCheckRollup \
      --jq '.headRefOid as $h | ([.statusCheckRollup[] | select(.name == "Build & test")] | last) as $c
            | "\($h) \($c.status // "none") \($c.conclusion // "none") \($c.detailsUrl // "none")"' 2>"$GHERR") \
      || { echo "     WANT gh pr view to read the checks:"; sed 's/^/       /' "$GHERR"; return 1; }
    read -r head status conclusion url <<<"$got"
    [ "$head" = "$HEAD_FULL" ] || { echo "     WANT the pull request's head at $HEAD_FULL, got $head"; return 1; }
    if [ "$status" = COMPLETED ]; then
      echo "     Build & test on $head: $status $conclusion, $url"
      [ "$conclusion" = SUCCESS ] || { echo "     WANT conclusion SUCCESS"; return 1; }
      return 0
    fi
    [ "$status" = "$last" ] || echo "     after ${waited}s, Build & test is $status"
    last="$status"
    if [ "$waited" -ge $((WAIT_MIN * 60)) ]; then echo "     WANT it done within $WAIT_MIN minutes"; return 1; fi
    sleep 30; waited=$((waited + 30))
  done
}

step "the code under test is HEAD: no tracked file has a change" clean_tree
step "origin/main is in HEAD's history" main_in_history
step "origin's copy of the branch is HEAD" pushed
step "the reports of gates 1 to 14 each give the verdict passed" verdicts
step "the branch's pull request is open, not a draft, into main, with its head at HEAD, and not merged" pr_open
step "pnpm test exits 0, with the architecture, view, harnesses and cli suites each passing" pnpm_test
step "Build & test on the pull request's head passed" green
finish
