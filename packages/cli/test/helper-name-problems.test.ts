// Stage 1 of docs/features/dynamic-workflows/DESIGN.md: a workflow file whose `name` key breaks the
// rule of a helper's name, and that also lacks required inputs, is refused with the name's problem
// first. The sentence that tells the member to give the missing inputs in `inputs` then follows the
// inputs' problems, so it never reads as if the name went in `inputs`.

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { firstStarts, handoff, recordOf, repliesOf, runOf, start, startCall, workflowText, world } from "./helpers/world.js";

const NAME_RULE = "A helper's name takes letters, digits, dashes and underscores. Set the file's `name` key to such a name.";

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

  const id = await start(w, "Fix the parser.");
  assert.deepEqual(repliesOf(await firstStarts(w, "agent")), [
    [true, `The helper fix loop did not start: ${one}: ${NAME_RULE} The input ticket is required. Give it as --ticket <value>. In start, give it in inputs.`],
    [
      true,
      `The helper fix loop did not start: ${two}: ${NAME_RULE} The input left is required. Give it as --left <value>. The input right is required. Give it as --right <value>. In start, give them in inputs.`,
    ],
  ]);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Nothing started.", ended.stderr);
  assert.deepEqual(
    readMessages(runOf(w, id)).map((message) => [message.from, message.to]),
    [
      ["person", "agent"],
      ["agent", "done"],
    ],
    "the brief and the agent's handoff only",
  );
  assert.equal(recordOf(w, id).helpers, undefined, "no helper entry");
});
