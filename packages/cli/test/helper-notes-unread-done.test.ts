// The unread message in a helper's note, for a helper that ended done, section 5.4 of
// docs/features/dynamic-workflows/DESIGN.md: "When the helper ended with a message from this
// starter unread, the note adds ...". A Codex helper whose turn cannot take a message while it
// runs hands off to done with the member's message still unread.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, recordOf, release, runOf, sousAs, start, startCall, startedHelper, turnOn, waitFor, world } from "./helpers/world.js";

test("the note of a helper that ended done before it read the member's message quotes the message", async (t) => {
  const w = world(t);
  w.rules([
    // The agent's first turn waits in a command until the test lets it go, so the helper's result comes in its next turn.
    {
      system: "You are agent,",
      match: "^Migrate the database\\.$",
      calls: [startCall({ name: "migrator", prompt: "Move the tables.", set: ["harness=codex"] })],
      run: waitFor(w, "go-agent"),
      answer: "Started a migrator.",
    },
    { system: "You are agent,", match: "^The tables moved\\.$", calls: [handoff("Migrated.")], answer: "Done." },
    // A Codex before 0.169.0 takes no message into a turn that runs, so the migrator never reads the agent's.
    { system: "You are migrator,", match: "^Move the tables\\.$", noSteer: true, hold: "go-migrator", calls: [handoff("The tables moved.")], answer: "Done." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the migrator to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);

  const told = await sousAs(w, "agent", id, "tell", helper.id, "Use Postgres 17.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  release(w, "go-migrator");
  await w.until("the migrator to end done", () => recordOf(w, helper.id).status === "done");
  const tells = readMessages(runOf(w, helper.id)).filter((m) => m.text === "Use Postgres 17.");
  assert.deepEqual(tells.map((m) => [m.read, m.by]), [[false, { run: id, member: "agent" }]], "the migrator ended before it read the agent's message");
  release(w, "go-agent");
  const turn = await turnOn(w, "The tables moved.");
  assert.deepEqual(turn.texts, [
    `The helper migrator, run ${helper.id}, is done. It ended before it read your message: "Use Postgres 17." No helper of yours still works. The message below is from migrator.\n\n`,
    "The tables moved.",
  ]);
});
