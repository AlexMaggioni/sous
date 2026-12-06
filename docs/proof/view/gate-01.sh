#!/usr/bin/env bash
# Gate 1: every screen of the spec table has its shots at 1440x900 and 375x812, light and dark,
# next to mock E's. Run from the repository root, after `pnpm build`:
#   bash docs/proof/view/gate-01.sh
# It needs the network, as E loads its fonts from Google Fonts. It writes the shots to
# docs/proof/view/e/, docs/proof/view/page/ and docs/proof/view/gate-01/, and its log to
# docs/proof/view/gate-01/run.log, and each pair's measured share to docs/proof/view/gate-01/shares.tsv.
# It exits non-zero when any step fails.

set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"
PROOF=docs/proof/view
mkdir -p "$PROOF/gate-01"
LOG="$PROOF/gate-01/run.log"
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

cli_test() {
  (cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test "$@")
}

# 1. The screens story shoots E and the page into the proof folder and writes screens.md.
screens_test() { SOUS_PROOF_DIR="$PROOF" cli_test test/browser/screens.test.ts; }
step "screens.test.ts with SOUS_PROOF_DIR=$PROOF" screens_test

# 2. screens.md lists every screen of the spec table, and each row's shots are on disk.
check_shots() {
  local md="$PROOF/screens.md" bad=0
  [ -f "$md" ] || { echo "no $md"; return 1; }
  # The mock routes of PLAN.md's spec table.
  for hash in home start run/r-7k2m run/r-7k2m/reviewer run/r-3f9a run/r-2b7e run/r-8c1d run/r-9d4c run/r-1c5f \
    workflow/implement-ticket agents agent/implementer skills skill/writing-tests mcp mcp/linear; do
    if grep -q "| \`#$hash\` |\|| #$hash |" "$md"; then echo "spec route #$hash: in screens.md"; else echo "spec route #$hash: MISSING from screens.md"; bad=1; fi
  done
  # Each row's linked shots: four of the page, and four of E unless the row has no E screen.
  while IFS= read -r line; do
    local name page e
    name="$(echo "$line" | cut -d'|' -f2 | xargs)"
    page="$(echo "$line" | grep -o '\[page\]([^)]*)' | wc -l | xargs)"
    e="$(echo "$line" | grep -o '\[E\]([^)]*)' | wc -l | xargs)"
    local want_e=4
    echo "$line" | grep -q "| no E screen |" && want_e=0
    if [ "$page" != 4 ] || [ "$e" != "$want_e" ]; then echo "$name: $page page shots, $e E shots, want 4 and $want_e"; bad=1; fi
    for link in $(echo "$line" | grep -o '\]([^)]*\.png)' | sed 's/^](//; s/)$//'); do
      if [ -s "$PROOF/$link" ]; then :; else echo "$name: $PROOF/$link missing or empty"; bad=1; fi
    done
    echo "$name: $page page shots and $e E shots on disk"
  done < <(grep '^| ' "$md" | grep -v '^| Screen |' | grep -v '^| ---')
  return $bad
}
step "every spec screen has its page and E shots on disk" check_shots

# 3. Start's other two sizes, which screens.test.ts does not shoot, on E and the page. Then every
# pair against gate-01-review.tsv: a pair a person found a difference in with no written reason
# fails, and so does a pair whose share of differing pixels moved since it was read.
step "gate-01-check.ts: Start as one session and as a team, and the review of every pair" cli_test ../../docs/proof/view/gate-01-check.ts
check_start() {
  local bad=0
  for kind in start-session start-team; do
    for size in desktop phone; do
      for theme in light dark; do
        for side in e page; do
          f="$PROOF/gate-01/$side/$kind-$size-$theme.png"
          if [ -s "$f" ]; then echo "$f"; else echo "MISSING $f"; bad=1; fi
        done
      done
    done
  done
  return $bad
}
step "Start's session and team shots on disk" check_start

# 4. The text the shots show.
step "message-text.test.ts" cli_test test/browser/message-text.test.ts
step "home-paths.test.ts" cli_test test/browser/home-paths.test.ts

if [ "$failed" = 0 ]; then echo "gate 01: all steps passed" | tee -a "$LOG"; else echo "gate 01: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
