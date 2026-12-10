// The unread message in a helper's note comes only from the member of the run that started the
// helper, section 5.4 of docs/features/dynamic-workflows/DESIGN.md: "When the helper ended with a
// message from this starter unread". A member of another run is not the starter, also when it has
// the starter's name, so the starter's note quotes nothing.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, release, runOf, sousAs, start, startCall, startedHelper, turnOn, waitFor, world } from "./helpers/world.js";

test("the note of a stopped helper quotes no message when its unread message came from a same-named member of another run", async (t) => {
  const stopped = "The helper migrator was stopped before it sent a result.";
  const w = world(t);
  w.rules([
    { system: "You are agent,", match: "^Say hello\\.$", calls: [handoff("Hello.")], answer: "Done." },
    // The agent's first turn waits in a command until the test lets it go, so the stop's message comes in its next turn.
    {
      system: "You are agent,",
      match: "^Migrate the database\\.$",
      calls: [startCall({ name: "migrator", prompt: "Move the tables." })],
      run: waitFor(w, "go-agent"),
      answer: "Started a migrator.",
    },
    { system: "You are agent,", match: `^${stopped}$`, calls: [handoff("Went on without the migrator.")], answer: "Done." },
    { system: "You are migrator,", hold: "never-made", answer: "Moving." },
  ]);
  const other = await start(w, "Say hello.");
  const hello = await w.sous("wait", other);
  assert.equal(hello.code, 0, hello.stdout + hello.stderr);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the migrator to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
  await w.until("the agent's first turn", () => readMembers(runOf(w, id)).agent?.running === true);

  const told = await sousAs(w, "agent", other, "tell", helper.id, "Use MySQL.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  const stop = await w.sous("stop", helper.id);
  assert.equal(stop.code, 0, stop.stdout + stop.stderr);
  const last = readMessages(runOf(w, helper.id)).at(-1)!;
  assert.equal(last.text, "Use MySQL.");
  assert.deepEqual(last.by, { run: other, member: "agent" }, "the message came from the agent of another run");
  assert.equal(last.read, false, "the helper never read it");
  release(w, "go-agent");
  const turn = await turnOn(w, stopped);
  assert.deepEqual(turn.texts, [`The helper migrator, run ${helper.id}, is stopped. sous resume ${helper.id} lets it go on. No helper of yours still works. The message below is from migrator.\n\n`, stopped]);
});
