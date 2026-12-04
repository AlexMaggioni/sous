#!/usr/bin/env bash
# The action on the route to done: runs the tests once more, then commits every change on the run's
# branch. The commit's title is the ticket's first line without its leading #, at most 72
# characters. A ticket that changed no file leaves nothing to commit. When the tests or the commit
# fail, the handoff is refused and the verifier gets the output.
set -euo pipefail

if ! "$(dirname "$0")/tests.sh" </dev/null; then
  echo "The tests fail, so nothing was committed."
  exit 1
fi

title=$(printf '%s\n' "${SOUS_INPUT_TICKET:-}" | sed -e '/^[[:space:]]*$/d' | head -n 1 | sed -e 's/^#*[[:space:]]*//' | cut -c 1-72)
if [ -z "$title" ]; then
  echo "The ticket has no text, so the commit has no title. Start the run with --ticket."
  exit 1
fi

git add -A
if git diff --cached --quiet; then
  echo "The ticket changed no file, so there is nothing to commit."
  exit 0
fi
git commit -q -m "$title"
echo "Committed $(git rev-parse --short HEAD) on $(git rev-parse --abbrev-ref HEAD): $title"
