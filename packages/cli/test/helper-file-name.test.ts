// Stage 1 of docs/features/dynamic-workflows/DESIGN.md: a helper started from a workflow file is
// named after the file's `name` key, or the file's name without .md. That name follows the rule of
// every helper's name (teams DESIGN.md step 3 #13), so a file that gives another one is refused. A
// file with problems is refused under the name its `name` key gives, and its problems name the
// workflow, not the path.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseWorkflow } from "../src/workflow.js";
import { firstStarts, handoff, NAME_RULE, repliesOf, start, startCall, startedNothing, workflowText, world } from "./helpers/world.js";

test("a workflow file that gives its helper a name with other characters is refused, and starts nothing", async (t) => {
  const w = world(t);
  const scratch = mkdtempSync(join(w.dir, "scratch-"));
  const spaced = join(scratch, "fix-loop.md");
  writeFileSync(spaced, workflowText(["name: fix loop", "team:", "  fixer:", "    to: [done]"], "Fix the loop."));
  const dotted = join(scratch, "a.b.md");
  writeFileSync(dotted, workflowText(["team:", "  fixer:", "    to: [done]"], "Fix the loop."));
  w.rules([
    {
      system: "You are agent,",
      match: "^Fix the parser\\.$",
      calls: [startCall({ name: spaced }), startCall({ name: dotted }), handoff("Nothing started.")],
      answer: "Done.",
    },
  ]);

  assert.deepEqual(
    [spaced, dotted].map((file) => parseWorkflow(readFileSync(file, "utf8"), file).problems),
    [[], []],
    "each file is a sound workflow, so only the rule of a helper's name refuses it",
  );

  const id = await start(w, "Fix the parser.");
  assert.deepEqual(repliesOf(await firstStarts(w, "agent")), [
    [true, `The helper fix loop did not start: ${spaced}: ${NAME_RULE}`],
    [true, `The helper a.b did not start: ${dotted}: ${NAME_RULE}`],
  ]);
  await startedNothing(w, id);
});

test("a workflow file with problems is refused under its name key, and its problems name the workflow", async (t) => {
  const w = world(t);
  const file = join(mkdtempSync(join(w.dir, "scratch-")), "loop.md");
  writeFileSync(file, workflowText(["name: fix-loop", "start: builder", "team:", "  builder:", "    to: [reviewer]", "  reviewer:", "    to: [bulider, done]"], "Fix the loop."));
  w.rules([
    {
      system: "You are agent,",
      match: "^Fix the parser\\.$",
      calls: [startCall({ name: file }), startCall({ name: file, inputs: { ticket: "TK-142" } }), handoff("Nothing started.")],
      answer: "Done.",
    },
  ]);

  const id = await start(w, "Fix the parser.");
  const problem = "reviewer hands to bulider, which is not a member. Members: builder, reviewer. Every member may also hand to person and done.";
  assert.deepEqual(repliesOf(await firstStarts(w, "agent")), [
    [true, `The helper fix-loop did not start: ${file}: ${problem}`],
    [true, `The helper fix-loop did not start: ${file}: ${problem} fix-loop has no input ticket. Its inputs: none.`],
  ]);
  await startedNothing(w, id);
});
