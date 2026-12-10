// The unread message in a helper's note, section 5.4 of docs/features/dynamic-workflows/DESIGN.md:
// "When the helper ended with a message from this starter unread, the note adds ...". It holds for
// a helper that failed as for one that stopped, and only a message the member's own sous tell
// wrote counts. The person's tell to the helper is not the member's message.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, recordOf, release, runOf, sousAs, start, startCall, startedHelper, turnOn, waitFor, world } from "./helpers/world.js";

test("a helper that failed with a message of the member's unread names the message", async (t) => {
  const w = world(t);
  w.rules([
    // The agent's first turn waits in a command until the test lets it go, so the tell lands before its next turn.
    {
      system: "You are agent,",
      match: "^Migrate the database\\.$",
      calls: [startCall({ name: "migrator", prompt: "Move the tables." })],
      run: waitFor(w, "go-agent"),
      answer: "Started a migrator.",
    },
    { system: "You are agent,", match: "^The helper migrator failed: ", calls: [handoff("Gave up on the migration.")], answer: "Done." },
    { system: "You are migrator,", fail: "The disk is full." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the migrator to fail", () => recordOf(w, helper.id).status === "failed");

  const told = await sousAs(w, "agent", id, "tell", helper.id, "Use Postgres 17.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  release(w, "go-agent");
  const failure = `The helper migrator failed: ${recordOf(w, helper.id).reason}`;
  const turn = await turnOn(w, failure);
  assert.deepEqual(turn.texts, [
    `The helper migrator, run ${helper.id}, failed. It ended before it read your message: "Use Postgres 17." No helper of yours still works. The message below is from migrator.\n\n`,
    failure,
  ]);
});

test("a helper stopped with only the person's message unread names no message", async (t) => {
  const stopped = "The helper migrator was stopped before it sent a result.";
  const w = world(t);
  w.rules([
    {
      system: "You are agent,",
      match: "^Migrate the database\\.$",
      calls: [startCall({ name: "migrator", prompt: "Move the tables." })],
      run: waitFor(w, "go-agent"),
      answer: "Started a migrator.",
    },
    { system: "You are agent,", match: `^${stopped}$`, calls: [handoff("Stopped the migration.")], answer: "Done." },
    { system: "You are migrator,", hold: "never-made", answer: "Moving." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the migrator to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
  await w.until("the agent's first turn", () => readMembers(runOf(w, id)).agent?.running === true);

  const stop = await w.sous("stop", helper.id);
  assert.equal(stop.code, 0, stop.stdout + stop.stderr);
  const told = await w.sous("tell", helper.id, "The person's own words.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  assert.equal(readMessages(runOf(w, helper.id)).at(-1)?.read, false, "the helper never read the person's message");
  release(w, "go-agent");
  const turn = await turnOn(w, stopped);
  assert.deepEqual(turn.texts, [`The helper migrator, run ${helper.id}, is stopped. sous resume ${helper.id} lets it go on. No helper of yours still works. The message below is from migrator.\n\n`, stopped]);
});
