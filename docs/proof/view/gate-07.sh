#!/usr/bin/env bash
# Gate 7: the Build pages show a workflow with its graph and details, an agent with its avatar,
# model, effort, tools, skills, MCP servers, file, instructions and the workflows that use it, a
# skill, and an MCP server. Create and edit show as disabled hints.
#
# Run from the repository root, after pnpm build: bash docs/proof/view/gate-07.sh
# Each test runs through the package's temp-HOME wrapper. The output goes to docs/proof/view/gate-07/run.log.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
OUT="$ROOT/docs/proof/view/gate-07"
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

step "cli: build pages browser story and catalog tests" \
  bash -c 'cd "$0/packages/cli" && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/browser/build-pages.test.ts test/catalog.test.ts test/catalog-mcp.test.ts test/catalog-setup.test.ts test/fixture-catalog.test.ts' "$ROOT"

step "view: workflow, details, agent, skill and MCP, catalog list, disabled look" \
  bash -c 'cd "$0/packages/view" && node ../../test/with-temp-home.mjs ./node_modules/.bin/vitest run test/workflow-page.test.tsx test/workflow-details.test.tsx test/agent.test.tsx test/skill-mcp.test.tsx test/catalog-list.test.tsx test/disabled-look.test.tsx' "$ROOT"

step "gate-07-check: writer's MCP servers, a Codex agent, the disabled hints, screenshots" \
  bash -c 'cd "$0/packages/cli" && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-07-check.ts' "$ROOT"

if [ "$failed" -ne 0 ]; then echo "gate 7: FAILED" | tee -a "$LOG"; exit 1; fi
echo "gate 7: passed" | tee -a "$LOG"
