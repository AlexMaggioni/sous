#!/usr/bin/env bash
# Gate 12: the page shows what runs next on Home, the schedule and its button on a workflow's page,
# and the mark on a run. It holds at 1440 and 375 wide, in light and dark, with no console error,
# and passes axe.
#
# Run from the repository root, after `pnpm install` and `pnpm build`, with Chromium installed once
# (`pnpm --filter @sous-run/cli exec playwright install chromium`):
#   bash docs/proof/schedules/gate-12.sh
# The repository is $CODE when the runner sets it, else the folder three levels up (world.sh).
#
# 1. It runs the browser story packages/cli/test/browser/schedules-page.test.ts through
#    test/with-temp-home.mjs, as the package's test script does, and fails unless every test passes
#    and none is skipped, cancelled or todo.
# 2. It runs gate-12/shots.ts the same way. That file starts `sous serve` on the story's own fixture
#    (helpers/schedule-fixture.ts), with a temporary HOME and the fake agent programs, and shoots
#    Home's Next, triager's on row, nightly's held row, sweeper's off row and the fired run's mark,
#    each at 1440x900 and 375x812 in light and dark, into gate-12/. At 375 it also clicks sweeper's
#    Turn on, which the story clicks only at 1440. Each page it opens passes axe and has no console
#    error, page error or CSP violation, and at 375 is no wider than the window. It measures each
#    element of each shot's part whose text overflows a box that hides it, into gate-12/cut-off.json,
#    and every axe violation of any impact, not only serious and critical, into gate-12/axe-all.json.
# 3. It checks that each of the 22 screenshots is a PNG of its size.
# 4. It checks that no `sous serve` that step 2 started still listens.
# 5. It fails when gate-12/axe-all.json lists any violation.
# 6. It fails when gate-12/cut-off.json lists any element: text of the schedules that the page cuts.
#
# Each step prints its name and its result. Output goes to the terminal and to
# docs/proof/schedules/gate-12/run.log. The script stops, and exits non-zero, at the first step
# that fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-12"
mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"

step() {
  local name="$1"; shift
  echo "== $name" | tee -a "$LOG"
  local code=0
  "$@" >>"$LOG" 2>&1 || code=$?
  if [ "$code" = 0 ]; then
    echo "   ok" | tee -a "$LOG"
  else
    echo "   FAILED (exit $code)" | tee -a "$LOG"
    echo "gate 12: FAILED, see $LOG" | tee -a "$LOG"
    exit 1
  fi
}

# Runs test files through the temp-HOME wrapper, as packages/cli's test script does. It fails when
# the run exits non-zero, when no test passed, or when any test failed, was cancelled, skipped or
# left todo, so a file that runs nothing does not pass.
cli_test() {
  local tmp; tmp=$(mktemp "${TMPDIR:-/tmp}/sous-proof-test.XXXXXX")
  echo "\$ (cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test $*)"
  (cd "$ROOT/packages/cli" && GATE_ROOT="$ROOT" node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test "$@") > "$tmp" 2>&1
  local code=$?
  cat "$tmp"
  count() { sed -n "s/^ℹ $1 \([0-9]*\)\$/\1/p" "$tmp"; }
  local passed failed cancelled skipped todo
  passed=$(count pass); failed=$(count fail); cancelled=$(count cancelled); skipped=$(count skipped); todo=$(count todo)
  rm -f "$tmp"
  echo "     exit $code, pass ${passed:-?}, fail ${failed:-?}, cancelled ${cancelled:-?}, skipped ${skipped:-?}, todo ${todo:-?}"
  [ "$code" = 0 ] && [ "${passed:-0}" -gt 0 ] && [ "${failed:-1}" = 0 ] && [ "${cancelled:-1}" = 0 ] && [ "${skipped:-1}" = 0 ] && [ "${todo:-1}" = 0 ]
}

echo "# gate 12, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

step "schedules-page.test.ts: Home's Next, the Schedule sections, the run's mark and Turn on, at 1440 and 375 in light and dark, with axe, no console error but the refused post's 409, and no sideways scroll at 375" \
  cli_test test/browser/schedules-page.test.ts

shots() {
  rm -f "$OUT"/*.png "$OUT/cut-off.json" "$OUT/axe-all.json"
  cli_test "$OUT/shots.ts"
}
step "gate-12/shots.ts: the screenshots, sweeper's off row and its Turn on at 375, each page with axe, no console error and no sideways scroll at 375" shots

SHOTS=(home-next triager-on nightly-held sweeper-off run-mark)
pngs() {
  local name size theme file want got bad=0
  local files=()
  for name in "${SHOTS[@]}"; do for size in desktop phone; do for theme in light dark; do files+=("$name-$size-$theme"); done; done; done
  files+=(sweeper-turned-on-phone-light sweeper-turned-on-phone-dark)
  for file in "${files[@]}"; do
    case "$file" in *-desktop-*) want="1440x900" ;; *) want="375x812" ;; esac
    got=$("$NODE" -e 'const b=require("fs").readFileSync(process.argv[1]);if(b.toString("ascii",1,4)!=="PNG"){console.log("not a PNG");process.exit()}console.log(b.readUInt32BE(16)+"x"+b.readUInt32BE(20))' "$OUT/$file.png" 2>/dev/null || echo "missing")
    if [ "$got" = "$want" ]; then echo "     $file.png: $got"; else echo "     WANT $file.png: $want, got: $got"; bad=1; fi
  done
  echo "     ${#files[@]} screenshots"
  return $bad
}
step "each of the 22 screenshots is a PNG of its window: 1440x900 or 375x812" pngs

servers_gone() {
  local ports port bad=0
  ports=$(sed -n 's#^sous serve at http://127\.0\.0\.1:\([0-9]*\)/$#\1#p' "$LOG")
  [ -n "$ports" ] || { echo "     WANT the ports of step 2's sous serve in the log"; return 1; }
  for port in $ports; do
    if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then echo "     WANT nothing on port $port, got:"; lsof -nP -iTCP:"$port" -sTCP:LISTEN; bad=1; else echo "     port $port: nothing listens"; fi
  done
  return $bad
}
step "no sous serve of step 2 still listens" servers_gone

axe_clean() {
  "$NODE" -e '
const all = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
for (const v of all) console.log(`     ${v.shot}: ${v.impact} ${v.id}: ${v.help} at ${v.nodes.join(", ")}`);
console.log(`     ${all.length} axe violations of any impact on the 22 pages shot`);
process.exit(all.length === 0 ? 0 : 1);' "$OUT/axe-all.json"
}
step "axe finds no violation of any impact, minor and moderate included, on any page shot" axe_clean

uncut() {
  "$NODE" -e '
const cuts = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
for (const c of cuts) console.log(`     CUT in ${c.shot}: ${c.element} "${c.text}", ${c.box}`);
console.log(`     ${cuts.length} cut-off elements in the shots of Next, the Schedule sections and the mark`);
process.exit(cuts.length === 0 ? 0 : 1);' "$OUT/cut-off.json"
}
step "no text of Next, a Schedule section or the mark is cut off, at 1440 or 375, in light or dark" uncut

echo "gate 12: all steps passed" | tee -a "$LOG"
