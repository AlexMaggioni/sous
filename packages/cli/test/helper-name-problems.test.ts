// Stage 1 of docs/features/dynamic-workflows/DESIGN.md: a workflow file whose `name` key breaks the
// rule of a helper's name, and that also lacks required inputs, is refused with the name's problem
// first. The sentence that tells the member to give the missing inputs in `inputs` then follows the
// inputs' problems, so it never reads as if the name went in `inputs`.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseWorkflow } from "../src/workflow.js";
import { firstStarts, handoff, NAME_RULE, repliesOf, start, startCall, startedNothing, workflowText, world } from "./helpers/world.js";

test("a workflow file with a bad name and missing inputs names the name's problem first, then the inputs and where to give them", async (t) => {
  const w = world(t);
  const scratch = mkdtempSync(join(w.dir, "scratch-"));
  const one = join(scratch, "one.md");
  writeFileSync(one, workflowText(["name: fix loop", "inputs:", "  ticket: { required: true }", "team:", "  fixer:", "    to: [done]"], "Fix {{ticket}}."));
  const two = join(scratch, "two.md");
  writeFileSync(two, workflowText(["name: fix loop", "inputs:", "  left: { required: true }", "  right: { required: true }", "team:", "  fixer:", "    to: [done]"], "Compare {{left}} with {{right}}."));
  w.rules([
    {
      system: "You are agent,",
      match: "^Fix the parser\\.$",
      calls: [startCall({ name: one }), startCall({ name: two }), handoff("Nothing started.")],
      answer: "Done.",
    },
  ]);

  assert.deepEqual(
    [one, two].map((file) => parseWorkflow(readFileSync(file, "utf8"), file).problems),
    [[], []],
    "each file is a sound workflow, so only the name and the inputs left out refuse it",
  );

  const id = await start(w, "Fix the parser.");
  assert.deepEqual(repliesOf(await firstStarts(w, "agent")), [
    [true, `The helper fix loop did not start: ${one}: ${NAME_RULE} The input ticket is required. Give it as --ticket <value>. In start, give it in inputs.`],
    [
      true,
      `The helper fix loop did not start: ${two}: ${NAME_RULE} The input left is required. Give it as --left <value>. The input right is required. Give it as --right <value>. In start, give them in inputs.`,
    ],
  ]);
  await startedNothing(w, id);
});
