// A stop of one helper ends its starter's wait for it. Section 5.8 of
// docs/features/dynamic-workflows/DESIGN.md has pendingHelpers skip a helper whose run is stopped
// with delivered equal to its endedAt, so the member that started it no longer waits for it. When
// that member then asks the person, the run waits, as a run with no helper does.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, messagesFrom, recordOf, runOf, start, startCall, startedHelper, world } from "./helpers/world.js";

const STOPPED = "The helper migrator was stopped before it sent a result.";

test("after a stop of its only helper, the member's question to the person makes the run wait", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: `^${STOPPED}$`, calls: [handoff("Should I move the tables myself?", "person")], answer: "Asked." },
    { system: "You are migrator,", match: "^Move the tables\\.$", hold: "never-made", answer: "Moving." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the helper to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
  await w.until("the agent to wait for its helper", () => readMembers(runOf(w, id)).agent?.waits === true);

  const stopped = await w.sous("stop", helper.id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);

  const waited = await w.sous("wait", id, "--json");
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  assert.deepEqual(JSON.parse(waited.stdout), { id, status: "waiting", question: "Should I move the tables myself?" }, "the run waits for the person, not for the stopped helper");
  assert.equal(recordOf(w, helper.id).status, "stopped", "the helper stays stopped");

  const again = await w.sous("stop", helper.id);
  assert.equal(again.code, 0, again.stdout + again.stderr);
  assert.equal(again.stdout, `Run ${helper.id} is stopped.\n`, "a second stop tells nobody, since its starter knows");
  assert.deepEqual(
    messagesFrom(w, id, "migrator").map(([, text]) => text),
    [STOPPED],
    "one stop message",
  );
});
