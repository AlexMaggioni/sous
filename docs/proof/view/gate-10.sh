#!/usr/bin/env bash
# Gate 10: Start begins each of the three sizes of run, and the new run's page opens.
# Run from the repository root: bash docs/proof/view/gate-10.sh. It assumes pnpm build has run.
set -u
cd "$(dirname "$0")/../../.."
failed=0

echo "== cli: test/browser/home-sidebar.test.ts and test/start-page.test.ts"
(cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/browser/home-sidebar.test.ts test/start-page.test.ts) || failed=1

echo "== view: test/start.test.tsx"
(cd packages/view && node ../../test/with-temp-home.mjs ./node_modules/.bin/vitest run test/start.test.tsx) || failed=1

echo "== gate-10-check.ts: the three starts once more, with screenshots"
(cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-10-check.ts) || failed=1

if [ "$failed" -ne 0 ]; then echo "gate 10: FAILED"; exit 1; fi
echo "gate 10: passed"
