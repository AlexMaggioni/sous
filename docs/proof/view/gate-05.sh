#!/usr/bin/env bash
# Gate 5: a member's card opens on its node, or as a sheet on a phone. Join opens `sous join` in
# paradev or an installed terminal app. "Copy command" copies the command, and a toast says so.
# Run from the repository root, after `pnpm build`:
#   bash docs/proof/view/gate-05.sh
# Every Join click here runs with SOUS_JOIN_LOG set, so the server logs the open and opens no app.
# Opening the real apps is the lead's QA (gate-05.md). The log goes to docs/proof/view/gate-05/run.log,
# the check's screenshots to docs/proof/view/gate-05/. It exits non-zero when any step fails.

set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"
PROOF=docs/proof/view
mkdir -p "$PROOF/gate-05"
LOG="$PROOF/gate-05/run.log"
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
# The check reads the installed apps, so it runs with no SOUS_JOIN_LOG; it sets one for its Join clicks.
check() { (cd packages/cli && env -u SOUS_JOIN_LOG node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-05-check.ts); }

step "cli test/browser/panels.test.ts (card beside its node, sheet on a phone, Join menu, Copy command toast, Join logged, the card on a short window)" cli_test test/browser/panels.test.ts
step "cli test/browser/phone.test.ts (the card is a sheet from the bottom)" cli_test test/browser/phone.test.ts
step "cli test/join-page.test.ts (POST /runs/<id>/join, the logged line runs sous join, GET /api/join-apps)" cli_test test/join-page.test.ts
step "cli test/join-paradev.test.ts (Join in paradev passes the project and reads the workspace from --json)" cli_test test/join-paradev.test.ts
step "view test/card.test.tsx (the card, Join, the app menu, Copy command writes the command and toasts)" view_test test/card.test.tsx
step "view test/join.test.tsx (Copy command with no clipboard, menu focus)" view_test test/join.test.tsx
step "gate-05-check.ts (clipboard in Chromium, main Join in paradev, installed apps listed)" check

echo "== gate 5: $([ $failed = 0 ] && echo passed || echo FAILED)" | tee -a "$LOG"
exit $failed
