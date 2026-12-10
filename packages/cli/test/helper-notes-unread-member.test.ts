// The unread message in a helper's note comes only from the member that started the helper,
// section 5.4 of docs/features/dynamic-workflows/DESIGN.md: "When the helper ended with a message
// from this starter unread". Another member of the same run that told the helper is not its
// starter, so the starter's note quotes nothing.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { release, runOf, sousAs, start, startCall, startedHelper, turnOn, waitFor, workflowText, world } from "./helpers/world.js";

test("a helper stopped with only another member's message unread names no message in its starter's note", async (t) => {
  const stopped = "The helper migrator was stopped before it sent a result.";
  const w = world(t);
  w.rules([
    // The lead's first turn waits in a command until the test lets it go, so the stop's message comes in its next turn.
    {
      system: "You are lead,",
      match: "^Split the work\\.$",
      calls: [startCall({ name: "migrator", prompt: "Move the tables." })],
      run: waitFor(w, "go-lead"),
      answer: "Started a migrator.",
    },
    { system: "You are lead,", match: `^${stopped}$`, calls: [], answer: "Noted." },
    { system: "You are migrator,", hold: "never-made", answer: "Moving." },
  ]);
  w.workflow("pair", workflowText(["start: lead", "team:", "  lead:", "    to: [reviewer]", "  reviewer:", "    to: [done]"], "Split the work."));
  const id = await start(w, "pair");
  const helper = await startedHelper(w, id);
  await w.until("the migrator to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
  await w.until("the lead's first turn", () => readMembers(runOf(w, id)).lead?.running === true);

  const told = await sousAs(w, "reviewer", id, "tell", helper.id, "The reviewer's own words.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  const stop = await w.sous("stop", helper.id);
  assert.equal(stop.code, 0, stop.stdout + stop.stderr);
  const last = readMessages(runOf(w, helper.id)).at(-1)!;
  assert.equal(last.text, "The reviewer's own words.");
  assert.deepEqual(last.by, { run: id, member: "reviewer" }, "the message came from the starter's run, by another member");
  assert.equal(last.read, false, "the helper never read the reviewer's message");
  release(w, "go-lead");
  const turn = await turnOn(w, stopped, "lead");
  assert.deepEqual(turn.texts, [`The helper migrator, run ${helper.id}, is stopped. sous resume ${helper.id} lets it go on. No helper of yours still works. The message below is from migrator.\n\n`, stopped]);
});
