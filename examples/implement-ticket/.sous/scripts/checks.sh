#!/usr/bin/env bash
# The check step of implement-ticket, and the first check of open-pr.sh. It passes when the tests
# that the write-tests step locked are unchanged and the test command, the --test input, passes.
# lock-tests.sh locks the tests in a commit that the ref refs/worktree/sous/tests/<run> names.
set -euo pipefail
export GIT_LITERAL_PATHSPECS=1

# An agent's shell has SOUS_RUN_ID too, but only a script that sous runs has SOUS_OUT.
if [ -z "${SOUS_OUT:-}" ]; then
  echo "Only sous runs this script."
  exit 1
fi

ref="refs/worktree/sous/tests/${SOUS_RUN_ID:?sous sets SOUS_RUN_ID}"
if ! lock=$(git rev-parse -q --verify "$ref^{commit}"); then
  echo "No tests are locked in this run. The handoff of the write-tests step locks them."
  exit 1
fi
changed=$(git diff-tree --root -r -z --no-commit-id --name-only "$lock" | xargs -0 git -c core.quotePath=false diff --name-only "$lock" --)
if [ -n "$changed" ]; then
  echo "These locked tests changed:"
  printf '%s\n' "$changed" | sed 's/^/  /'
  echo "Put each back with: git checkout $lock -- <file>"
  echo "When a locked test is wrong, ask the person with the test, why it is wrong, and evidence they can rerun."
  exit 1
fi
exec bash -c "${SOUS_INPUT_TEST:-npm test}"
