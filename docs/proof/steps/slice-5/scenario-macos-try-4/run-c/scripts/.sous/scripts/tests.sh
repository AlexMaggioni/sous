#!/bin/sh
# The tests of the project, which the implement step runs at each handoff and wrap-up runs last.
# sous init wrote this file. It runs npm test when package.json has a test script. Otherwise it
# only checks the diff for whitespace errors: replace the last line with your project's tests.
if [ -f package.json ] && node -e 'process.exit(require("./package.json").scripts?.test ? 0 : 1)' 2>/dev/null; then
  exec npm test
fi
echo "This project has no npm test script, so .sous/scripts/tests.sh only runs git diff --check. Replace its last line with the command that runs your tests." >&2
exec python3 -m unittest
