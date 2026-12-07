#!/usr/bin/env bash
# The gate on the implementer's route to the reviewer. It passes when the tests the test writer
# locked are unchanged and the test command, the --test input, passes. scripts/lock-tests.sh locks
# the tests in a commit that the ref refs/worktree/sous/tests/<run> names.
set -euo pipefail
export GIT_LITERAL_PATHSPECS=1

# A member's shell has SOUS_RUN_ID too, but only it has SOUS_MEMBER. A route command never has it.
if [ -n "${SOUS_MEMBER:-}" ]; then
  echo "Only a handoff runs this script."
  exit 1
fi

ref="refs/worktree/sous/tests/${SOUS_RUN_ID:?sous sets SOUS_RUN_ID}"
if ! lock=$(git rev-parse -q --verify "$ref^{commit}"); then
  echo "No tests are locked in this run. The test writer's handoff to the implementer locks them."
  exit 1
fi
changed=$(git diff-tree --root -r -z --no-commit-id --name-only "$lock" | xargs -0 git -c core.quotePath=false diff --name-only "$lock" --)
if [ -n "$changed" ]; then
  echo "These locked tests changed:"
  printf '%s\n' "$changed" | sed 's/^/  /'
  echo "Put each back with: git checkout $lock -- <file>"
  echo "When a locked test is wrong, hand to the person with the test, why it is wrong, and evidence they can rerun."
  exit 1
fi
exec bash -c "${SOUS_INPUT_TEST:-npm test}"
