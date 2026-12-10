// A resume of a run's tree brings back each helper that was stopped or interrupted, but none
// stopped alone, nor any helper below one (resumedHelpers in helpers.ts). Section 5.8 of
// docs/features/dynamic-workflows/DESIGN.md says a helper stopped alone stays stopped until
// "sous resume <helper> brings it back", and the helpers it started stopped with it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers } from "../src/store.js";
import { recordOf, runOf, start, startCall, startedHelper, taskRead, turnWith, world } from "./helpers/world.js";

const STOPPED = "The helper mid was stopped before it sent a result.";

test("a resume of the starter's run leaves a helper stopped alone stopped, and the helper it started", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "mid", prompt: "Plan the migration." })], answer: "Started mid." },
    { system: "You are agent,", match: `^${STOPPED}$`, calls: [], answer: "Thinking it over." },
    { system: "You are mid,", match: "^Plan the migration\\.$", calls: [startCall({ name: "deep", prompt: "Read the schema." })], answer: "Started deep." },
    { system: "You are deep,", hold: "never-made", answer: "Reading." },
  ]);
  const id = await start(w, "Migrate the database.");
  const mid = (await startedHelper(w, id)).id;
  const deep = (await startedHelper(w, mid)).id;
  await taskRead(w, deep, "deep");
  await w.until("mid to wait for deep", () => readMembers(runOf(w, mid)).mid?.waits === true);

  const alone = await w.sous("stop", mid);
  assert.equal(alone.code, 0, alone.stdout + alone.stderr);
  assert.deepEqual([recordOf(w, mid).status, recordOf(w, deep).status], ["stopped", "stopped"]);
  await turnWith(w, STOPPED);
  const stopped = await w.sous("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);

  const resumed = await w.sous("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  assert.equal(resumed.stdout, `Run ${id} goes on.\n`, "neither mid nor deep goes on");
  assert.deepEqual([recordOf(w, mid).status, recordOf(w, deep).status], ["stopped", "stopped"]);
});
