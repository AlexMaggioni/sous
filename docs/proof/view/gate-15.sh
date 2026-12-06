#!/usr/bin/env bash
# Gate 15: `pnpm test` passes. The branch is pushed, a pull request is open on AlexMaggioni/sous,
# and the "Build & test" check is green. It is not merged.
#
# Run from the repository root, on the branch, with gh logged in as AlexMaggioni:
#   bash docs/proof/view/gate-15.sh
# It runs `pnpm test` first, then asks GitHub. Output goes to the terminal and to
# docs/proof/view/gate-15/run.log.

set -u
cd "$(dirname "$0")/../../.."
OUT=docs/proof/view/gate-15
mkdir -p "$OUT"
exec > >(tee "$OUT/run.log") 2>&1

FAILED=0
check() { # check "<name>" <command...>
  local name=$1; shift
  if "$@"; then echo "ok   $name"; else echo "FAIL $name"; FAILED=1; fi
}

BRANCH=$(git rev-parse --abbrev-ref HEAD)
HEAD_SHA=$(git rev-parse HEAD)
echo "# gate 15, branch $BRANCH, commit $(git rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)"

echo "## pnpm test"
pnpm test > "$OUT/pnpm-test.log" 2>&1
CODE=$?
grep -E "Tests +[0-9]+ passed|ℹ (pass|fail) " "$OUT/pnpm-test.log" | sed 's/^/     /'
check "pnpm test exits 0 (full log in $OUT/pnpm-test.log)" test "$CODE" = 0

echo "## The branch is pushed"
git fetch -q origin "$BRANCH"
check "origin/$BRANCH is this commit" test "$(git rev-parse "origin/$BRANCH")" = "$HEAD_SHA"

echo "## The pull request"
export GH_TOKEN
GH_TOKEN=$(gh auth token -u AlexMaggioni)
PR=$(gh pr view "$BRANCH" -R AlexMaggioni/sous --json number,url,state,mergedAt,isDraft,baseRefName,headRefName,headRefOid,statusCheckRollup)
echo "$PR" > "$OUT/pr.json"
field() { node -e 'const pr = JSON.parse(process.argv[1]); const v = process.argv[2].split(".").reduce((o, k) => o?.[k], pr); console.log(v ?? "")' "$PR" "$1"; }
echo "     $(field url)"
check "the pull request is open" test "$(field state)" = OPEN
check "it is not merged" test -z "$(field mergedAt)"
check "it asks to merge $BRANCH into main" test "$(field headRefName) $(field baseRefName)" = "$BRANCH main"
check "its head is this commit" test "$(field headRefOid)" = "$HEAD_SHA"

echo "## The Build & test check"
BUILD=$(node -e '
  const pr = JSON.parse(process.argv[1]);
  const run = (pr.statusCheckRollup ?? []).find((one) => one.name === "Build & test");
  console.log(run ? `${run.status} ${run.conclusion} ${run.detailsUrl}` : "missing");' "$PR")
echo "     $BUILD"
check "Build & test completed with success on this commit" test "${BUILD%% http*}" = "COMPLETED SUCCESS"

if [ "$FAILED" = 0 ]; then echo "gate 15: every check passed"; else echo "gate 15: a check failed"; fi
exit "$FAILED"
