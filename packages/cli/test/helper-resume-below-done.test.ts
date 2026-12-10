// A resume of a run's tree brings back no helper whose starter's run is done or failed
// (resumedHelpers in helpers.ts). Section 5.8 of docs/features/dynamic-workflows/DESIGN.md says a
// handoff to done stops every helper that still works. A resume of the tree leaves such a helper
// stopped, since its result would go to a run that ended.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers } from "../src/store.js";
import { handoff, recordOf, runOf, start, startCall, startedHelper, taskRead, world } from "./helpers/world.js";

test("a resume of the top run leaves stopped a helper whose starter handed to done", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "mid", prompt: "Plan the migration." })], answer: "Started mid." },
    { system: "You are agent,", hold: "never-made", answer: "Thinking." },
    { system: "You are mid,", match: "^Plan the migration\\.$", calls: [startCall({ name: "deep", prompt: "Read the schema." })], answer: "Started deep." },
    { system: "You are mid,", match: "^Go on\\.$", calls: [handoff("Planned.")], answer: "Done." },
    { system: "You are deep,", hold: "never-made", answer: "Reading." },
  ]);
  const id = await start(w, "Migrate the database.");
  const mid = (await startedHelper(w, id)).id;
  const deep = (await startedHelper(w, mid)).id;
  await taskRead(w, deep, "deep");
  await w.until("mid to wait for deep", () => readMembers(runOf(w, mid)).mid?.waits === true);

  const told = await w.sous("tell", mid, "Go on.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  await w.until("mid's handoff to done to stop deep", () => recordOf(w, mid).status === "done" && recordOf(w, deep).status === "stopped");
  const stopped = await w.sous("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);

  const resumed = await w.sous("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  assert.equal(resumed.stdout, `Run ${id} goes on.\n`, "deep stays stopped, since mid is done");
  assert.deepEqual([recordOf(w, mid).status, recordOf(w, deep).status], ["done", "stopped"]);
});
