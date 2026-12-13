#!/usr/bin/env bash
# Ticket 11b's evidence for its change of three question tests in
# packages/engine/test/helpers.test.ts. It copies the three tests as they were at 92b9b0c7 and
# changes one thing: the starter's first turn makes a shell call that lasts until the helper has
# asked, so the question reaches the starter while that turn runs. It runs the copy on the fakes,
# with the harnesses as they are built now, and prints the turns that carry the question: "new" for
# a turn sous started with the question as its prompt, "tell" for the turn Claude Code started for
# a message sent into a running turn, each with its tell call's reply.
#
#   docs/proof/steps/slice-4/ticket-11b/question-timing.sh <name>
#
# writes question-timing-<name>.log beside this script.

set -uo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=$(cd "$HERE/../../../../.." && pwd)
NAME=${1:?name the log}
LOG=$HERE/question-timing-$NAME.log
COPY=$ROOT/packages/engine/test/zz-question-timing.test.ts
trap 'rm -f "$COPY"' EXIT

git -C "$ROOT" show 92b9b0c7:packages/engine/test/helpers.test.ts | node -e '
const src = require("fs").readFileSync(0, "utf8");
const names = [
  "a helper'"'"'s question goes to its starter, which answers with tell",
  "in a hands-off run, the starter reads that it decides the answer",
  "the person may answer a helper'"'"'s question first, and the starter'"'"'s later tell finds the helper ended",
];
const head = src.slice(0, src.indexOf("test(\"an agent starts two helpers")).replace("withEnv, world,", "waitFor, withEnv, world,");
const shown = "  console.log(\"QUESTION TURNS\", JSON.stringify(w.turns().filter((l) => l.prompt.includes(\"Which parser\")).map((l) => [l.texts ? \"new\" : \"tell\", (l.calls ?? []).map((c) => c.reply?.text ?? null)])));\n";
const bodies = names.map((name) => {
  const i = src.indexOf(`test("${name}"`);
  let body = src.slice(i, src.indexOf("\ntest(\"", i + 1));
  body = body.replace("const w = world(t, [", "const w = world(t);\n  w.rules([");
  body = body.replace("calls: [start(\"scout\", \"Find the parser.\")] },", "calls: [start(\"scout\", \"Find the parser.\"), { tool: \"Bash\", args: { command: waitFor(w, \"asked\") } }] },");
  body = body.replace(/(\{ match: "Find the parser\\\\\.\$", )(calls: \[ask\()/, "$1mark: \"asked\", $2");
  body = body.replace(/(  assert\.equal\(await w\.settled\(id\), "done"\);\n)/, `$1${shown}`);
  if (!body.includes("mark: \"asked\"") || !body.includes("waitFor(w, \"asked\")") || !body.includes("QUESTION TURNS")) throw new Error(`could not change ${name}`);
  return body;
});
process.stdout.write(head + bodies.join(""));
' > "$COPY" || exit 1

cd "$ROOT/packages/engine" || exit 1
{
  echo "question-timing $NAME, $(date '+%Y-%m-%d %H:%M:%S %Z'), at $(git -C "$ROOT" rev-parse --short HEAD) with $(git -C "$ROOT" status --short packages/harnesses/src | wc -l | tr -d ' ') changed harnesses files"
  node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/zz-question-timing.test.ts 2>&1 | grep -E "^QUESTION TURNS|^✔|^✖|^ℹ (pass|fail)|AssertionError|!=="
} > "$LOG"
cat "$LOG"
