#!/usr/bin/env bash
# The last step of build-ticket: runs the stage's tests once more, then commits the ticket's work in
# its worktree. The commit's title is the first line of the review step's message, on stdin: the
# ticket's id and title. It prints the branch and the folder the lead lands with land.sh, and that
# output is the helper's result. When the tests or the commit fail, the output goes back to the
# implement step.
set -euo pipefail

title=$(sed -n '/[^[:space:]]/{p;q;}' | cut -c 1-72)
if [ -z "$title" ]; then
  echo "The message is empty. Its first line is the commit's title: the ticket's id and title."
  exit 1
fi
if ! "$(dirname "$0")/stage-tests.sh" </dev/null; then
  echo "The stage's tests fail, so nothing was committed."
  exit 1
fi

git add -A
if git diff --cached --quiet; then
  echo "The ticket changed no file, so there is nothing to commit."
else
  git commit -q --no-verify -m "$title"
  echo "Committed $(git rev-parse --short HEAD): $title"
fi
echo "The ticket's work is on the branch $(git rev-parse --abbrev-ref HEAD) in $PWD."
printf 'Land it with: .sous/scripts/land.sh %q\n' "$PWD"
