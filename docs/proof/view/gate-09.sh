#!/usr/bin/env bash
# Gate 9: a running run's page shows a new message, a status change or a typing line within two
# seconds, with no reload. Run from the repository root: bash docs/proof/view/gate-09.sh
# It assumes pnpm build has run. GATE09_BAR_MS changes the bar of gate-09-check.ts (2000 by default).
set -u
cd "$(dirname "$0")/../../.."
failed=0

echo "== cli: test/browser/live.test.ts"
(cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/browser/live.test.ts) || failed=1

echo "== gate-09-check.ts: each change timed from the write, and no navigation"
(cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-09-check.ts) || failed=1

if [ "$failed" -ne 0 ]; then echo "gate 9: FAILED"; exit 1; fi
echo "gate 9: passed"
