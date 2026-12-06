#!/usr/bin/env bash
# Gate 11: at 375 wide, Team and Thread are tabs, and nothing scrolls the page sideways.
# Run from the repository root, after pnpm build: bash docs/proof/view/gate-11.sh
# It runs the cli's phone and width stories, then gate-11-check.ts, each on a temporary HOME.
# It exits non-zero when any of them fails. Screenshots land in docs/proof/view/gate-11/.
set -uo pipefail
cd "$(dirname "$0")/../../.." || exit 2
status=0
run() {
  echo "== $*"
  "$@" || status=1
}
run bash -c 'cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/browser/phone.test.ts'
run bash -c 'cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/browser/width.test.ts'
run bash -c 'cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-11-check.ts'
if [ "$status" -eq 0 ]; then echo "gate 11: passed"; else echo "gate 11: FAILED"; fi
exit "$status"
