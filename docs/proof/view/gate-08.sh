#!/usr/bin/env bash
# Gate 8: an agent file's avatar line sets the avatar everywhere. A missing line gives a stable
# pick from the name. `sous check` names a bad line.
#
# Run from the repository root, after pnpm build: bash docs/proof/view/gate-08.sh
# Each test runs through the package's temp-HOME wrapper. The output goes to docs/proof/view/gate-08/run.log.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
OUT="$ROOT/docs/proof/view/gate-08"
mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0

step() {
  local name="$1"; shift
  echo "== $name" | tee -a "$LOG"
  if "$@" 2>&1 | tee -a "$LOG" | tail -12; then
    echo "== $name: passed" | tee -a "$LOG"
  else
    echo "== $name: FAILED" | tee -a "$LOG"
    failed=1
  fi
}

step "cli: avatar, avatar line, agent avatar, and the build pages browser story" \
  bash -c 'cd "$0/packages/cli" && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/avatar.test.ts test/avatar-line.test.ts test/agent-avatar.test.ts test/browser/build-pages.test.ts' "$ROOT"

step "view: avatar" \
  bash -c 'cd "$0/packages/view" && node ../../test/with-temp-home.mjs ./node_modules/.bin/vitest run test/avatar.test.tsx' "$ROOT"

step "gate-08-check: a whole line in every place reviewer shows, and sous check on bad lines" \
  bash -c 'cd "$0/packages/cli" && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-08-check.ts' "$ROOT"

if [ "$failed" -ne 0 ]; then echo "gate 8: FAILED" | tee -a "$LOG"; exit 1; fi
echo "gate 8: passed" | tee -a "$LOG"
