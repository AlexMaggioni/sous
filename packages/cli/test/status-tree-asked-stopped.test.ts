// The tree of sous status, section 5.8 of docs/features/dynamic-workflows/DESIGN.md: a helper's
// line names whom its question went to. A helper that works asks its starter, and one stopped
// with the question open asked it, since it waits for nothing until it is resumed.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, recordOf, release, runOf, start, startCall, startedHelper, waitFor, world } from "./helpers/world.js";

test("the tree says a stopped helper asked its starter, and a waiting one asks it", async (t) => {
  const w = world(t);
  w.rules([
    {
      system: "You are agent,",
      match: "^Migrate the database\\.$",
      calls: [startCall({ name: "migrator", prompt: "Move the tables." })],
      run: waitFor(w, "go-agent"),
      answer: "Started a migrator.",
    },
    { system: "You are agent,", answer: "Noted." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Which database?", "person")], answer: "Asked." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the question to reach the agent", () => readMessages(runOf(w, id)).some((m) => m.from === "migrator" && m.text === "Which database?"));
  await w.until("the migrator to wait", () => recordOf(w, helper.id).status === "waiting");

  const line = async () => {
    const tree = await w.sous("status", "--tree", id);
    assert.equal(tree.code, 0, tree.stdout + tree.stderr);
    return tree.stdout.split("\n")[1];
  };
  assert.equal(await line(), `  ${helper.id}  waiting      migrator (claude) asks agent: Which database?`);

  const stop = await w.sous("stop", helper.id);
  assert.equal(stop.code, 0, stop.stdout + stop.stderr);
  assert.equal(await line(), `  ${helper.id}  stopped      migrator (claude) asked agent: Which database?`);
  release(w, "go-agent");
});
