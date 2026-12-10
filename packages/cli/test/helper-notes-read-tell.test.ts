// A message the helper read is not quoted in its note. Section 5.4 of
// docs/features/dynamic-workflows/DESIGN.md has the note add "It ended before it read your message"
// only when the helper ended with the starter's message unread. A Claude Code helper takes the
// member's message into the turn that runs, so it ends done with the message read.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, recordOf, release, runOf, sousAs, start, startCall, startedHelper, steers, turnOn, world } from "./helpers/world.js";

test("a helper that read the member's message before it ended done gets a note with no quote", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^The tables moved\\.$", calls: [handoff("Migrated.")], answer: "Done." },
    // Claude Code reads a message sent into its turn after its tool call.
    { system: "You are migrator,", match: "^Move the tables\\.$", tool: "true", hold: "go-migrator", calls: [handoff("The tables moved.")], answer: "Done." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the migrator to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);

  const told = await sousAs(w, "agent", id, "tell", helper.id, "Use Postgres 17.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  await w.until("the agent's message to reach the migrator's turn", () => steers(w, "queued").length === 1);
  release(w, "go-migrator");
  await w.until("the migrator to end done", () => recordOf(w, helper.id).status === "done");
  assert.deepEqual(steers(w, "read"), ["The message below is from agent, which started this run.\n\nUse Postgres 17."], "the migrator's turn read the message");
  const tells = readMessages(runOf(w, helper.id)).filter((m) => m.text === "Use Postgres 17.");
  assert.deepEqual(tells.map((m) => [m.read, m.by]), [[true, { run: id, member: "agent" }]], "the migrator read the agent's message");

  const turn = await turnOn(w, "The tables moved.");
  assert.deepEqual(turn.texts, [`The helper migrator, run ${helper.id}, is done. No helper of yours still works. The message below is from migrator.\n\n`, "The tables moved."]);
});
