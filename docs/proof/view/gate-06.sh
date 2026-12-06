#!/usr/bin/env bash
# Gate 6: the sidebar switches between Run and Build. Runs group by project or by status. Groups
# fold, and the browser remembers the choice.
# Run from the repository root, after `pnpm build`:
#   bash docs/proof/view/gate-06.sh
# The log goes to docs/proof/view/gate-06/run.log, the check's screenshots to
# docs/proof/view/gate-06/. It exits non-zero when any step fails.

set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"
PROOF=docs/proof/view
mkdir -p "$PROOF/gate-06"
LOG="$PROOF/gate-06/run.log"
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

step "cli test/browser/home-sidebar.test.ts (switch, by status and by project, fold, reload)" cli_test test/browser/home-sidebar.test.ts
step "view test/sidebar.test.tsx (status and folds survive a remount, storage that throws)" view_test test/sidebar.test.tsx
step "view test/build-sidebar.test.tsx (the Build sidebar's lists)" view_test test/build-sidebar.test.tsx
step "view test/run-groups.test.ts (groups by project and by status, a folded project)" view_test test/run-groups.test.ts
step "view test/prefs.test.ts (last page of each mode, storage that throws)" view_test test/prefs.test.ts
step "gate-06-check.ts (a second tab, an unfold through a reload, Build's last page after a reload)" cli_test ../../docs/proof/view/gate-06-check.ts

echo "== gate 6: $([ $failed = 0 ] && echo passed || echo FAILED)" | tee -a "$LOG"
exit $failed
