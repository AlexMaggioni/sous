#!/usr/bin/env bash
# Gate 3: the thread shows avatars, "to" chips, the person's messages on the right, a gate command
# as one line, and a failed handoff as one gray row. Hovering a message lights its arrow. Clicking an
# arrow or a member filters the thread, and "Show all" clears the filter.
# Run from the repository root, after `pnpm build`:
#   bash docs/proof/view/gate-03.sh
# The log goes to docs/proof/view/gate-03/run.log, the check's screenshots to
# docs/proof/view/gate-03/. It exits non-zero when any step fails.

set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"
PROOF=docs/proof/view
mkdir -p "$PROOF/gate-03"
LOG="$PROOF/gate-03/run.log"
: > "$LOG"
failed=0

step() {
  local name="$1"; shift
  echo "== $name" | tee -a "$LOG"
  if "$@" >>"$LOG" 2>&1; then
    echo "   ok" | tee -a "$LOG"
  else
    echo "   FAILED (exit $?)" | tee -a "$LOG"
    failed=1
  fi
}

cli_test() { (cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test "$@"); }
view_test() { (cd packages/view && node ../../test/with-temp-home.mjs ./node_modules/.bin/vitest run "$@"); }

step "cli test/browser/run-page.test.ts (hover lights the arrow, an arrow click filters, Show all)" cli_test test/browser/run-page.test.ts
step "view test/thread.test.tsx (chips, .msg.me, gate line, failed row, route filter, hover)" view_test test/thread.test.tsx
step "view test/entry-text.test.tsx (briefs, drafts and setup notes)" view_test test/entry-text.test.tsx
step "view test/run-page.test.tsx (a member click filters the thread)" view_test test/run-page.test.tsx
step "view test/team-graph.test.tsx (a lit route, a click on a node or an arrow selects it)" view_test test/team-graph.test.tsx
step "gate-03-check.ts (each case measured in Chromium, light and dark)" cli_test ../../docs/proof/view/gate-03-check.ts

echo "== gate 3: $([ $failed = 0 ] && echo passed || echo FAILED)" | tee -a "$LOG"
exit $failed
