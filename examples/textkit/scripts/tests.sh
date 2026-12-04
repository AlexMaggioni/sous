#!/usr/bin/env bash
# The gate before the reviewer: runs the ticket's test command, `npm test` unless the run's --test
# input names another, and fails when the tests fail, so the implementer gets their output.
exec bash -c "${SOUS_INPUT_TEST:-npm test}"
