// A helper whose run is gone counts for none. Section 5.6 of
// docs/features/dynamic-workflows/DESIGN.md says "A helper whose run is gone, such as a discarded
// one, counts for none", so a done helper discarded while its starter's run runs leaves that run
// going. Section 16 says "The count line ... leaves out a helper whose run is gone", so the note of
// its starter's next turn counts only the helpers that are still there.

import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { readMembers, readMessages } from "../src/store.js";
import { alive, handoff, helpersBy, recordOf, release, runOf, start, startCall, turnWith, world } from "./helpers/world.js";

test("a discarded helper counts for none, so its starter's run goes on and the next note counts only the helpers left", async (t) => {
  const w = world(t, [
    {
      system: "You are agent,",
      match: "^Migrate the database\\.$",
      calls: [startCall({ name: "quick", prompt: "Check the schema." }), startCall({ name: "migrator", prompt: "Move the tables." }), startCall({ name: "indexer", prompt: "Build the indexes." })],
      answer: "Started three helpers.",
    },
    { system: "You are agent,", match: "^The schema is fine\\.$", calls: [], answer: "Noted." },
    { system: "You are agent,", match: "^Migrated\\.$", calls: [handoff("The database moved.")], answer: "Done." },
    { system: "You are quick,", hold: "go-quick", calls: [handoff("The schema is fine.")], answer: "Done." },
    { system: "You are migrator,", hold: "go-migrator", calls: [handoff("Migrated.")], answer: "Done." },
    { system: "You are indexer,", hold: "never-made", answer: "Indexing." },
  ]);
  const id = await start(w, "Migrate the database.");
  const { quick, migrator, indexer } = await helpersBy(w, id, 3);
  await w.until("the helpers to read their tasks", () => [quick, migrator, indexer].every((one) => readMessages(runOf(w, one))[0]?.read === true));
  await w.until("the agent to wait for its helpers", () => readMembers(runOf(w, id)).agent?.waits === true);

  release(w, "go-quick");
  const told = await turnWith(w, "The schema is fine.");
  assert.deepEqual(told.texts, [`The helper quick, run ${quick}, is done. 2 of your 3 helpers still work: migrator, indexer. The message below is from quick.\n\n`, "The schema is fine."]);
  await w.until("quick's worker to end", () => recordOf(w, quick).status === "done" && !alive(recordOf(w, quick).pid!));
  await w.until("the agent to wait for its other helpers", () => readMembers(runOf(w, id)).agent?.waits === true);

  const discarded = await w.sous("discard", quick);
  assert.equal(discarded.code, 0, discarded.stdout + discarded.stderr);
  assert.equal(discarded.stdout, `Run ${quick} is gone.\n`);
  assert.deepEqual(
    recordOf(w, id).helpers!.map((one) => one.id),
    [quick, migrator, indexer],
    "the starter's record still lists the discarded helper",
  );
  // The starter's loop looks at its helpers every 200 ms. Give it several looks with quick gone.
  await pause(1000);
  assert.equal(recordOf(w, id).status, "running", "the starter's run goes on");

  release(w, "go-migrator");
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout, "The database moved.\n");
  const turn = await turnWith(w, "Migrated.");
  assert.deepEqual(turn.texts, [`The helper migrator, run ${migrator}, is done. 1 of your 2 helpers still works: indexer. The message below is from migrator.\n\n`, "Migrated."]);
});
