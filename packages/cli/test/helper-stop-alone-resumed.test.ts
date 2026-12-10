// A helper stopped alone, then resumed, belongs to its tree again. Section 5.8 of
// docs/features/dynamic-workflows/DESIGN.md says "sous resume <helper> brings it back. The resume
// deletes endedAt ... so the helper is pending again". A later stop of the starter's run stops it
// with the rest of the tree. Section 6 says that after a stop, "a resume starts each helper's
// worker from its own record, so the tree comes back", this helper too.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { messagesFrom, recordOf, runOf, start, startCall, turnWith, world } from "./helpers/world.js";

const STOPPED = "The helper migrator was stopped before it sent a result.";

test("a helper stopped alone and resumed comes back with its tree after a stop of the starter's run", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." }), startCall({ name: "indexer", prompt: "Build the indexes." })], answer: "Started two." },
    { system: "You are agent,", match: `^${STOPPED}$`, calls: [], answer: "Waiting for the indexer." },
    { system: "You are migrator,", hold: "never-made", answer: "Moving." },
    { system: "You are indexer,", hold: "never-made", answer: "Indexing." },
  ]);
  const id = await start(w, "Migrate the database.");
  await w.until("the agent to start two helpers", () => (recordOf(w, id).helpers ?? []).length === 2);
  const [migrator, indexer] = recordOf(w, id).helpers!.map((one) => one.id) as [string, string];
  await w.until("both helpers to read their tasks", () => [migrator, indexer].every((one) => readMessages(runOf(w, one))[0]?.read === true));
  await w.until("the agent to wait for its helpers", () => readMembers(runOf(w, id)).agent?.waits === true);

  const alone = await w.sous("stop", migrator);
  assert.equal(alone.code, 0, alone.stdout + alone.stderr);
  await turnWith(w, STOPPED);
  await w.until("the agent to wait for the indexer", () => readMembers(runOf(w, id)).agent?.waits === true);
  const back = await w.sous("resume", migrator);
  assert.equal(back.code, 0, back.stdout + back.stderr);
  await w.until("the migrator to work again", () => recordOf(w, migrator).status === "running" && readMembers(runOf(w, migrator)).migrator?.running === true);

  const stopped = await w.sous("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  assert.deepEqual([recordOf(w, migrator).status, recordOf(w, indexer).status], ["stopped", "stopped"]);
  const resumed = await w.sous("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  assert.equal(resumed.stdout, `Run ${id} goes on.\nIts helper migrator, run ${migrator}, goes on.\nIts helper indexer, run ${indexer}, goes on.\n`, "the resumed helper is one of the tree again");
  assert.equal(recordOf(w, migrator).status, "running");
  assert.deepEqual(
    messagesFrom(w, id, "migrator").map(([, text]) => text),
    [STOPPED],
    "the stop of the tree sent no second stop message",
  );
});
