// A stop of a helper whose starter's run is done tells nobody, section 5.8 of
// docs/features/dynamic-workflows/DESIGN.md. The starter's handoff to done already stopped the
// helper, and a finished run takes no more messages, so a later sous stop of the helper only says
// how the helper is.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, recordOf, runOf, start, startCall, startedHelper, world } from "./helpers/world.js";

test("sous stop of a helper whose starter's run is done sends no message to that run", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Finish now\\.$", calls: [handoff("Finished without the migrator.")], answer: "Done." },
    { system: "You are migrator,", match: "^Move the tables\\.$", hold: "never-made", answer: "Moving." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the helper to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
  await w.until("the agent to wait for its helper", () => readMembers(runOf(w, id)).agent?.waits === true);

  const told = await w.sous("tell", id, "Finish now.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Finished without the migrator.");
  await w.until("the run's end to stop its helper", () => recordOf(w, helper.id).status === "stopped");
  const before = readMessages(runOf(w, id));

  const stopped = await w.sous("stop", helper.id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  assert.equal(stopped.stdout, `Run ${helper.id} is stopped.\n`, "no line about the starter");
  assert.deepEqual(readMessages(runOf(w, id)), before, "the finished run gets no message");
  assert.equal(recordOf(w, id).helpers![0]!.delivered, undefined);
  assert.equal(recordOf(w, id).status, "done");
});
