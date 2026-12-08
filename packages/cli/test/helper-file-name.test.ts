// Stage 1 of docs/features/dynamic-workflows/DESIGN.md: a helper started from a workflow file is
// named after the file's `name` key, or the file's name without .md. That name follows the rule of
// every helper's name (teams DESIGN.md step 3 #13), so a file that gives another one is refused. A
// file with problems is refused under the name its `name` key gives, and its problems name the
// workflow, not the path.

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { firstStarts, handoff, recordOf, repliesOf, runOf, start, startCall, workflowText, world, type World } from "./helpers/world.js";

/** Checks that the run ended with the agent's handoff, and that no helper started or sent a message. */
async function startedNothing(w: World, id: string): Promise<void> {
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
  assert.equal((await w.sous("status")).stdout.trim().split("\n").length, 1, "no helper run");
}

const NAME_RULE = "A helper's name takes letters, digits, dashes and underscores. Set the file's `name` key to such a name.";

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
