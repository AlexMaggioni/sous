// A stop of a helper that ended done tells nobody. Section 5.8 of
// docs/features/dynamic-workflows/DESIGN.md has the stop of a helper append "The helper <name> was
// stopped before it sent a result." to its starter, and set the helper's delivered to its endedAt.
// A helper that ended done sent its result, so that message would be false, and the delivered
// mark would keep the result from its starter. So the stop tells nobody and leaves delivered
// unset. Here the result waits for the starter's run, which was stopped while the helper went on
// alone, and reaches the starter once that run is resumed.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers } from "../src/store.js";
import { handoff, messagesFrom, recordOf, runOf, start, startCall, startedHelper, taskRead, world } from "./helpers/world.js";

test("sous stop of a done helper whose result has not reached its starter tells nobody, and the result still reaches the starter", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Migrated\\.$", calls: [handoff("The database moved.")], answer: "Done." },
    { system: "You are migrator,", match: "^Move the tables\\.$", hold: "never-made", answer: "Moving." },
    { system: "You are migrator,", match: "^Continue the task\\.$", calls: [handoff("Migrated.")], answer: "Done." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await taskRead(w, helper.id);
  await w.until("the agent to wait for its helper", () => readMembers(runOf(w, id)).agent?.waits === true);

  // The run stops with its helper. The helper alone goes on, and ends done while its starter's run is stopped.
  const stopped = await w.sous("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  const back = await w.sous("resume", helper.id);
  assert.equal(back.code, 0, back.stdout + back.stderr);
  await w.until("the helper to end done", () => recordOf(w, helper.id).status === "done");
  assert.equal(recordOf(w, id).status, "stopped");
  assert.equal(recordOf(w, id).helpers![0]!.delivered, undefined, "the stopped run has not got the result yet");

  const again = await w.sous("stop", helper.id);
  assert.equal(again.code, 0, again.stdout + again.stderr);
  assert.equal(again.stdout, `Run ${helper.id} is done.\n`, "no line about the starter");
  assert.deepEqual(messagesFrom(w, id, "migrator"), [], "no stop message");
  assert.equal(recordOf(w, id).helpers![0]!.delivered, undefined);

  const resumed = await w.sous("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "The database moved.");
  assert.deepEqual(messagesFrom(w, id, "migrator"), [["agent", "Migrated.", undefined]], "the helper's result reached the agent");
});
