// A stop of a helper that ended done tells nobody. Section 5.8 of
// docs/features/dynamic-workflows/DESIGN.md says what the stop command does "When the stopped run
// has a parent", and tellStopped in helpers.ts says "a run that is no helper or did not stop ...
// tell nobody". A helper that ended done did not stop, and the stop message would say it "was
// stopped before it sent a result", which is false for a helper that sent one. The stop leaves the
// helper's delivered unset, so its result still reaches its starter. Here the result waits for the
// starter's run, which was stopped while the helper went on alone.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, messagesFrom, recordOf, runOf, start, startCall, startedHelper, world } from "./helpers/world.js";

test("sous stop of a done helper whose result has not reached its starter tells nobody, and the result still reaches the starter", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Migrated\\.$", calls: [handoff("The database moved.")], answer: "Done." },
    { system: "You are migrator,", match: "^Move the tables\\.$", hold: "never-made", answer: "Moving." },
    { system: "You are migrator,", match: "^Continue the task\\.$", calls: [handoff("Migrated.")], answer: "Done." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the helper to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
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
