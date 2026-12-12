#!/usr/bin/env bash
# Gate 5: the SDK example of 10.3 runs as written.
#
# The script copies the example from section 10.3 of docs/features/steps/DESIGN.md, byte for byte,
# into example.mts in a folder of its own, where `npm install` puts the packed @sous-run/sdk (from
# `pnpm pack` of packages/sdk, which builds nothing). A `sous2` on the PATH runs SOUS, as an
# installed sous2 would, and no server runs, so connect() starts one. The project is made by
# `sous2 init`. Its ticket.yaml says sonnet and its implementer says high effort, which the owner's
# rule for live tests does not allow, so the script sets haiku and low in the project's copies
# before it commits. Then `node example.mts` runs with the project as its folder, as the example's
# process.cwd() means. The example prints nothing, so the run's own files show what it did: a run
# of ticket with the ticket "Fix the empty count", whose plan.1 saved plan.md, approved at
# approve-plan.1 with the note "Go.", and gone on to implement. The script then stops the run.
# It also type-checks the example against the packed SDK's types with the repository's tsc.
#
#   bash docs/proof/steps/slice-3/gate-5.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa3/packages/cli2/dist/cli.js"}
GATE=5
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
REPO=$(cd "$PROOF_DIR/../../../.." && pwd)

# The example, as the design writes it.
EXAMPLE_DIR=$WORLD/example
mkdir -p "$EXAMPLE_DIR"
awk '/^### 10.3 /{in_s=1} /^### 10.4 /{in_s=0} in_s && /^```ts$/{code=1; next} in_s && code && /^```$/{exit} in_s && code{print}' \
  "$REPO/docs/features/steps/DESIGN.md" >"$EXAMPLE_DIR/example.mts"
cp "$EXAMPLE_DIR/example.mts" "$EVIDENCE/example.mts"
echo "--   example.mts, copied from 10.3:"
sed 's/^/       /' "$EXAMPLE_DIR/example.mts"
same "the example has its 7 lines" "$(wc -l <"$EXAMPLE_DIR/example.mts" | tr -d ' ')" 7
has "it is the example" "$EXAMPLE_DIR/example.mts" 'if (run.waits[0]?.kind === "approval") await sous.runs.approve(id, { note: "Go." });'

# The packed SDK, installed in the example's folder with no link to the repository.
(cd "$REPO/packages/sdk" && pnpm pack --pack-destination "$WORLD/pack" >/dev/null)
TARBALL=$(ls "$WORLD"/pack/sous-run-sdk-*.tgz)
note "packed: $(basename "$TARBALL")"
echo '{ "name": "example", "private": true, "type": "module" }' >"$EXAMPLE_DIR/package.json"
(cd "$EXAMPLE_DIR" && npm install --no-audit --no-fund --silent "$TARBALL")
same "npm install exits 0" "$?" 0
check "the SDK in node_modules is a copy, not a link" test ! -L "$EXAMPLE_DIR/node_modules/@sous-run/sdk"
same "the installed SDK's version" "$(jq -r .version "$EXAMPLE_DIR/node_modules/@sous-run/sdk/package.json")" 0.2.0

# sous2 on the PATH, as an installed one would be.
BIN=$WORLD/bin
mkdir -p "$BIN"
printf '#!/bin/sh\nexec %s "$@"\n' "$SOUS" >"$BIN/sous2"
chmod +x "$BIN/sous2"
export PATH="$BIN:$PATH"
same "sous2 on the PATH" "$(command -v sous2)" "$BIN/sous2"

sous init >"$WORLD/init.txt"
same "sous2 init exits 0" "$?" 0
sed -i '' 's/^  model: sonnet$/  model: haiku\n  effort: low/' "$PROJECT/.sous/workflows/ticket.yaml"
sed -i '' 's/^effort: high$/effort: low/' "$PROJECT/.sous/agents/implementer.md"
same "ticket.yaml now says haiku at low effort" "$(grep -A2 '^defaults:' "$PROJECT/.sous/workflows/ticket.yaml" | tr -d ' ' | tr '\n' ' ')" "defaults: model:haiku effort:low "
lacks "no agent says high effort" "$PROJECT/.sous/agents/implementer.md" "effort: high"
cat >"$PROJECT/count.js" <<'EOF'
// Counts the items of a list. An empty list should count 0.
export function count(items) {
  return items.length || undefined;
}
EOF
commit_project init
# sous2 init went through the server, so it is stopped here, by its pid, for connect() to start one.
INIT_SERVER=$(server_pid)
kill "$INIT_SERVER"
for _ in $(seq 1 50); do alive "$INIT_SERVER" || break; sleep 0.1; done
rm -f "$SOUS_HOME/server.json"
note "stopped the server $INIT_SERVER that sous2 init started"
same "no server runs before the example" "$([ -e "$SOUS_HOME/server.json" ] && echo yes || echo no)" no

echo
echo "node example.mts, in the project folder:"
started=$(date +%s)
(cd "$PROJECT" && node "$EXAMPLE_DIR/example.mts") >"$WORLD/example.out" 2>&1
code=$?
cat "$WORLD/example.out"
same "node example.mts exits 0" "$code" 0
note "it took $(($(date +%s) - started)) seconds"
cp "$WORLD/example.out" "$EVIDENCE/example.out"

RUN=$(ls "$SOUS_HOME/runs" | head -1)
RUNS+=("$RUN")
RUN_DIR=$SOUS_HOME/runs/$RUN
server_pid >/dev/null
note "the run: $RUN"
same "one run in the home" "$(ls "$SOUS_HOME/runs" | wc -l | tr -d ' ')" 1
NEW_SERVER=$(server_pid)
if [ "$NEW_SERVER" != "$INIT_SERVER" ] && alive "$NEW_SERVER"; then ok "connect() started a server, $NEW_SERVER"; else bad "no new server: '$NEW_SERVER'"; fi
same "the run's project is the folder the example ran in" "$(jq -r .projectDir "$RUN_DIR/run.json")" "$PROJECT"
same "its workflow and ticket" "$(jq -r '"\(.workflow.name) | \(.inputs.ticket)"' "$RUN_DIR/run.json")" "ticket | Fix the empty count"
same "plan.1 ran, then the approval" "$(jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | head -2 | tr '\n' ' ')" "plan.1 approve-plan.1 "
same "the approval took the note Go. on its first exit" "$(jq -r 'select(.kind=="approved") | "\(.entry) \(.exit) \(.note)"' "$RUN_DIR/events.jsonl")" "approve-plan.1 approve Go."
for _ in $(seq 1 30); do grep -q '"entry":"implement.1"' "$RUN_DIR/events.jsonl" && break; sleep 1; done
same "the run went on to implement" "$(jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | sed -n 3p)" implement.1
same "plan.1 saved plan.md, which artifacts.list gives" "$(sous artifacts "$RUN" --json | jq -r '.[] | "\(.entry) \(.file)"')" "plan.1 plan.md"
same "plan.1 ran on haiku" "$(jq -r .model "$RUN_DIR/steps/plan/1/entry.json" | grep -c haiku)" 1

echo
echo "The example against the packed SDK's types:"
cat >"$EXAMPLE_DIR/tsconfig.json" <<'EOF'
{ "compilerOptions": { "module": "nodenext", "moduleResolution": "nodenext", "target": "es2022", "strict": true, "noEmit": true, "types": [] }, "files": ["example.mts"] }
EOF
mkdir -p "$EXAMPLE_DIR/node_modules/@types"
ln -s "$REPO/node_modules/@types/node" "$EXAMPLE_DIR/node_modules/@types/node" 2>/dev/null
sed -i '' 's/"types": \[\]/"types": ["node"]/' "$EXAMPLE_DIR/tsconfig.json"
(cd "$EXAMPLE_DIR" && "$REPO/node_modules/.bin/tsc" -p tsconfig.json) >"$WORLD/tsc.out" 2>&1
code=$?
cat "$WORLD/tsc.out"
same "tsc finds no error in the example" "$code" 0

sous stop "$RUN" >/dev/null
keep_run run
finish
