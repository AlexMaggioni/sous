#!/usr/bin/env bash
# The last step of implement-ticket: it commits the work, pushes it and opens the pull request.
# The message it gets on stdin, from the review or the verify step, is the pull request. Its first
# line is the title, such as "IE-323: Export the report as CSV", and the rest is the body. It runs
# checks.sh first, so the locked tests are unchanged and the test command passes. The branch is the
# title in lower case, with one dash for each run of other characters. The pull request goes into
# the --base input, else the repository's default branch. When a part fails, the run is blocked
# with this output, and sous resume runs the script again.
set -euo pipefail

message=$(cat)
title=$(printf '%s\n' "$message" | awk '/[^[:space:]]/ { print; exit }')
body=$(printf '%s\n' "$message" | awk 'seen { print; next } /[^[:space:]]/ { seen = 1 }' | sed '/[^[:space:]]/,$!d')
if [ -z "$title" ]; then
  echo "The message is empty. Its first line is the pull request's title, the ticket's key and title, and the rest is its body."
  exit 1
fi
if ! "$(dirname "$0")/checks.sh" </dev/null; then
  echo "The checks fail, so nothing was committed or pushed."
  exit 1
fi

base=${SOUS_INPUT_BASE:-}
if [ -z "$base" ]; then
  base=$(gh repo view --json defaultBranchRef --jq .defaultBranchRef.name 2>/dev/null || git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##' || true)
fi
if [ -z "$base" ]; then
  echo "The repository's default branch is unknown, so nothing was pushed. Name the branch with the run's --base input."
  exit 1
fi
branch=$(printf '%s' "$title" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+//' | cut -c 1-60 | sed -E 's/-+$//')

git add -A
if ! git diff --cached --quiet; then
  git commit -q --no-verify -m "$title"
fi
if ! git push -q -u origin "HEAD:refs/heads/$branch" 2>&1; then
  echo "The push of $branch failed, so no pull request was opened."
  exit 1
fi
if ! opened=$(gh pr create --head "$branch" --base "$base" --title "$title" --body "$body" 2>&1); then
  printf '%s\n' "$opened"
  echo "The branch $branch is pushed, but gh pr create failed."
  exit 1
fi
echo "Pushed $(git rev-parse --short HEAD) to the branch $branch."
echo "Opened the pull request into $base: $(printf '%s\n' "$opened" | grep -m 1 '^http' || printf '%s' "$opened")"
