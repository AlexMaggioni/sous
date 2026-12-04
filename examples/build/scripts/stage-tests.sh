#!/usr/bin/env bash
# The gate before a ticket's reviewer: runs the stage's tests, the command in STAGE_TEST, which the
# run's --env-file sets. It fails when the tests fail, and when STAGE_TEST is not set.
if [ -z "${STAGE_TEST:-}" ]; then
  echo "STAGE_TEST is not set. Put STAGE_TEST=<the command that runs the stage's tests> in the file of sous2 run --env-file."
  exit 1
fi
exec bash -c "$STAGE_TEST"
