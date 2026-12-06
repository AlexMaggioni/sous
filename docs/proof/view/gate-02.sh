#!/usr/bin/env bash
# Gate 2: a run page shows the graph as its base. The chat pane folds to a rail and opens again.
# Folded, a strip on the graph shows what needs the person, with its action. No panel scrolls or
# moves the page.
# Run from the repository root, after `pnpm build`:
#   bash docs/proof/view/gate-02.sh
# The log goes to docs/proof/view/gate-02/run.log, the check's screenshots to
# docs/proof/view/gate-02/. It exits non-zero when any step fails.

set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"
PROOF=docs/proof/view
mkdir -p "$PROOF/gate-02"
LOG="$PROOF/gate-02/run.log"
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

step "cli test/browser/run-page.test.ts (the graph, the fold to the rail, the strip's Answer)" cli_test test/browser/run-page.test.ts
step "cli test/browser/panels.test.ts (the card beside its node, the Join menu with no scroll)" cli_test test/browser/panels.test.ts
step "cli test/browser/phone.test.ts (the phone's tabs, sheet, drawer and menu leave the page still)" cli_test test/browser/phone.test.ts
step "view test/run-frame.test.tsx (the fold adds .pane-closed, the rail opens it, no scroll)" view_test test/run-frame.test.tsx
step "view test/pane.test.tsx (the rail's needs button and count unfold the pane)" view_test test/pane.test.tsx
step "view test/team-graph.test.tsx (the graph's nodes and routes)" view_test test/team-graph.test.tsx
step "gate-02-check.ts (the graph as base, the rail, both strips, every panel still at two sizes)" cli_test ../../docs/proof/view/gate-02-check.ts

echo "== gate 2: $([ $failed = 0 ] && echo passed || echo FAILED)" | tee -a "$LOG"
exit $failed
