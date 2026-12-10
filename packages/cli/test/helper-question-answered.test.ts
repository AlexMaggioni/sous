// A helper's question in its starter's note, section 5.4 of docs/features/dynamic-workflows/DESIGN.md.
// sous derives the note when the turn starts, so a question the person answered in the helper's
// thread before the starter's turn says it needs no answer, and the count names no helper that
// waits for one.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, release, runOf, start, startCall, startedHelper, turnWith, waitFor, world } from "./helpers/world.js";

test("a question the person answered before the starter's turn says it needs no answer", async (t) => {
  const w = world(t);
  w.rules([
    // The agent's first turn waits in a command until the test lets it go, so the person answers first.
    {
      system: "You are agent,",
      match: "^Migrate the database\\.$",
      calls: [startCall({ name: "migrator", prompt: "Move the tables." })],
      run: waitFor(w, "go-agent"),
      answer: "Started a migrator.",
    },
    { system: "You are agent,", match: "^Which database\\?$", answer: "Noted." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Which database?", "person")], answer: "Asked." },
    { system: "You are migrator,", match: "^Use Postgres\\.$", hold: "never-made", answer: "Moving." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the question to reach the agent", () => readMessages(runOf(w, id)).some((m) => m.from === "migrator" && m.text === "Which database?"));

  const told = await w.sous("tell", helper.id, "Use Postgres.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  release(w, "go-agent");
  const turn = await turnWith(w, "Which database?");
  assert.deepEqual(turn.texts, [
    `The helper migrator, run ${helper.id}, asked the question below and got its answer before this turn, so it needs none from you. Your one helper still works: migrator. The message below is from migrator.\n\n`,
    "Which database?",
  ]);
});
