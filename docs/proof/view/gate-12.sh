#!/usr/bin/env bash
# Gate 12: axe finds no serious or critical issue on any screen. Every action works from the
# keyboard, and focus is always visible.
# Run from the repository root, after pnpm build: bash docs/proof/view/gate-12.sh
# It runs the cli's a11y and a11y-keys stories, then gate-12-check.ts, each on a temporary HOME.
# It exits non-zero when any of them fails. Screenshots land in docs/proof/view/gate-12/.
set -uo pipefail
cd "$(dirname "$0")/../../.." || exit 2
status=0
run() {
  echo "== $*"
  "$@" || status=1
}
run bash -c 'cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/browser/a11y.test.ts'
run bash -c 'cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/browser/a11y-keys.test.ts'
run bash -c 'cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-12-check.ts'
if [ "$status" -eq 0 ]; then echo "gate 12: passed"; else echo "gate 12: FAILED"; fi
exit "$status"
