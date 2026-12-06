#!/usr/bin/env bash
# Gate 4: the box answers a question, approves or sends back with a note, and sends a message. In
# the @ list, one member, several, or everyone can be picked by mouse and keyboard. A message to
# several members reaches each one, and the thread shows it once.
# Run from the repository root, after `pnpm build`:
#   bash docs/proof/view/gate-04.sh
# The log goes to docs/proof/view/gate-04/run.log, the check's screenshots to
# docs/proof/view/gate-04/. It exits non-zero when any step fails.

set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"
PROOF=docs/proof/view
mkdir -p "$PROOF/gate-04"
LOG="$PROOF/gate-04/run.log"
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

step "cli test/browser/run-page.test.ts (answer, approve with a note, a send to two shown once)" cli_test test/browser/run-page.test.ts
step "view test/box.test.tsx (each mode of the box, the @ list by mouse and keyboard)" view_test test/box.test.tsx
step "view test/box-pending.test.tsx (no second post while one is out)" view_test test/box-pending.test.tsx
step "cli test/tell-many.test.ts (a tell to two reaches each member's next turn, one entry)" cli_test test/tell-many.test.ts
step "cli test/approve-note.test.ts (approve with a note is the member's next prompt)" cli_test test/approve-note.test.ts
step "cli test/page-actions.test.ts (the page's answer, approve and send back reach the agent)" cli_test test/page-actions.test.ts
step "gate-04-check.ts (from the page in Chromium to each member's next prompt)" cli_test ../../docs/proof/view/gate-04-check.ts

echo "== gate 4: $([ $failed = 0 ] && echo passed || echo FAILED)" | tee -a "$LOG"
exit $failed
