#!/usr/bin/env bash
# Gate 13: the browser stories run in `pnpm test` on a temporary HOME, with no credentials, locally
# and in CI. The live story on Haiku at low effort starts a run whose member asks, answers from the
# page, and sees the run go on.
#
# Run from the repository root after `pnpm build`:  bash docs/proof/view/gate-13.sh
# With SOUS_LIVE=1 it also runs live story 17 (real tokens, your own login) and saves its output to
# docs/proof/view/gate-13/live-story-17.log. Without it, it checks the saved log.
# Output goes to the terminal and to docs/proof/view/gate-13/run.log.

set -u
cd "$(dirname "$0")/../../.."
ROOT=$(pwd)
OUT=docs/proof/view/gate-13
mkdir -p "$OUT"
exec > >(tee "$OUT/run.log") 2>&1

FAILED=0
check() { # check "<name>" <command...>
  local name=$1; shift
  if "$@"; then echo "ok   $name"; else echo "FAIL $name"; FAILED=1; fi
}

echo "# gate 13, commit $(git rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)"

echo "## How pnpm test reaches the browser stories"
check "root pnpm test builds, type-checks and runs each package's test script" \
  grep -q '"test": "pnpm build && pnpm typecheck && pnpm test:architecture && pnpm -r test"' package.json
check "the cli's test script starts tsx --test on test/**/*.test.ts through with-temp-home.mjs" \
  grep -q '"test": "node ../../test/with-temp-home.mjs tsx --test \\"test/\*\*/\*.test.ts\\""' packages/cli/package.json
check "that glob takes in every file of test/browser" \
  bash -c 'cd packages/cli && node -e "
    const fs = require(\"fs\");
    const all = fs.globSync(\"test/**/*.test.ts\");
    const browser = fs.readdirSync(\"test/browser\").filter((f) => f.endsWith(\".test.ts\")).map((f) => \"test/browser/\" + f);
    const missing = browser.filter((f) => !all.includes(f));
    console.log(\"     \" + browser.length + \" browser stories, \" + missing.length + \" missing from the glob\");
    process.exit(browser.length > 0 && missing.length === 0 ? 0 : 1);"'
check "with-temp-home.mjs points HOME at a new temp folder" \
  grep -q 'const home = mkdtempSync(join(tmpdir(), "sous-test-home-"));' test/with-temp-home.mjs
check "with-temp-home.mjs points the login folders into it" \
  bash -c 'grep -q "CLAUDE_CONFIG_DIR: join(home, \".claude\")" test/with-temp-home.mjs && grep -q "CODEX_HOME: join(home, \".codex\")" test/with-temp-home.mjs'
check "with-temp-home.mjs removes the Claude token and SOUS_LIVE" \
  bash -c 'grep -E "for \(const name of \[.*\"CLAUDE_CODE_OAUTH_TOKEN\".*\"SOUS_LIVE\"" test/with-temp-home.mjs >/dev/null'
check "the live stories skip unless SOUS_LIVE=1" \
  grep -q 'skip: process.env.SOUS_LIVE === "1" ? false' packages/cli/test/live/stories.test.ts

echo "## CI"
check "CI installs Chromium, then runs pnpm test" \
  node -e '
    const lines = require("fs").readFileSync(".github/workflows/ci.yml", "utf8").split("\n");
    const at = (re) => lines.findIndex((l) => re.test(l));
    const install = at(/^\s*- run: pnpm --filter @sous-run\/cli exec playwright install --with-deps chromium\s*$/);
    const test = at(/^\s*- run: pnpm test\s*$/);
    console.log("     install at line " + (install + 1) + ", pnpm test at line " + (test + 1));
    process.exit(install >= 0 && test > install ? 0 : 1);'
check "CI gives the job no secret and no token" \
  bash -c '! grep -nE "secrets\.|TOKEN|API_KEY" .github/workflows/ci.yml'

echo "## The check: HOME, login folders and the server's HOME during a browser story"
check "gate-13-check.ts" \
  bash -c 'cd packages/cli && GATE13_REAL_HOME="$HOME" node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-13-check.ts'

echo "## The browser stories, as pnpm test runs them, with no Claude or Anthropic credential in the shell"
check "packages/cli/test/browser/*.test.ts" \
  bash -c 'cd packages/cli && env -u CLAUDE_CODE_OAUTH_TOKEN -u ANTHROPIC_API_KEY node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test "test/browser/*.test.ts"'

echo "## Live story 17"
LOG="$OUT/live-story-17.log"
if [ "${SOUS_LIVE:-}" = "1" ]; then
  (
    cd packages/cli
    CMD='env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE=1 ../../node_modules/.bin/tsx --test --test-name-pattern "story 17" test/live/stories.test.ts'
    { echo "\$ cd packages/cli && $CMD"; echo "# commit $(git rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)"; } > "$ROOT/$LOG"
    eval "$CMD" >> "$ROOT/$LOG" 2>&1
    echo "exit $?" >> "$ROOT/$LOG"
  )
fi
check "the live story 17 log exists" test -f "$LOG"
check "story 17 passed, and was the one test run" \
  bash -c "grep -q '✔ story 17: a workflow.s member asks the person, who answers from the page, and the run goes on' '$LOG' && grep -q 'ℹ pass 1' '$LOG' && grep -q 'ℹ fail 0' '$LOG' && grep -q 'ℹ skipped 0' '$LOG'"
check "every answer of the run came from Haiku" grep -qE 'all on claude-haiku[^,;]*;' "$LOG"
check "the run ended with the page's answer" grep -q 'PICKED TEAL' "$LOG"
check "the log ends with exit 0" bash -c "[ \"\$(tail -n 1 '$LOG')\" = 'exit 0' ]"
tail -n 12 "$LOG" | sed 's/^/     /'

if [ "$FAILED" = 0 ]; then echo "gate 13: every check passed"; else echo "gate 13: a check failed"; fi
exit "$FAILED"
