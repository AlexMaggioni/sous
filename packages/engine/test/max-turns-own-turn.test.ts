// A step's maxTurns counts the turns sous sends its program. A turn the program starts by itself,
// when a background subagent finishes, is not one of them (DESIGN.md, "The programs' own
// subagents"). Claude Code folds that own turn into the result of the turn sous sent, so the turn
// loop counts one turn for both. Codex starts no turn of its own, so this runs on the fake Claude
// Code alone.

import assert from "node:assert/strict";
import { it } from "node:test";
import { WORDS } from "../src/protocol/words.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

/**
 * The work turn reports working and starts a background subagent. The subagent's end starts the
 * program's own turn, which reports working again. sous then sends the continuation, the step's
 * second turn, which reports done.
 */
const RULES = [
  {
    match: "Fix add",
    calls: [{ tool: "report", args: { status: "working", message: "A helper reads calc.js." } }],
    answer: "Started a helper.",
    subagent: {
      type: "general-purpose",
      description: "Read calc.js",
      text: "Sub done.",
      background: true,
      delayMs: 50,
      ownTurn: { calls: [{ tool: "report", args: { status: "working", message: "The helper read calc.js." } }], answer: "The subagent finished." },
    },
  },
  { match: WORDS.continuation, calls: [{ tool: "report", args: { status: "done", result: "Fixed." } }], answer: "Reported." },
];

/** The script's value as a plain object of this realm, since the script makes it in its own. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

it("does not count the program's own turn toward maxTurns", async () => {
  const script = scriptOf("try { return { value: await agent('Fix add.', { label: 'fix', model: 'claude/haiku', maxTurns: 2 }) } } catch (error) { return { code: error.code, message: error.message } }");

  const { run, lines } = await runOnEndpoint(RULES, script);

  assert.deepEqual(plain(run.result), { value: "Fixed." }, run.logs.join("\n"));
  const own = lines.filter((line) => (line as { own?: boolean }).own === true);
  assert.equal(own.length, 1, "the program ran one turn by itself");
  assert.equal(lines.length - own.length, 2, "sous sent two turns");
});
