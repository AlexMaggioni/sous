// sous wait <run> ends with "Run <id> is gone." when sous discard deletes the run while sous wait
// reads it: a running run that is gone at follow's next look, and a waiting run that is gone before
// sous wait read its question. The hook in helpers/discard.ts deletes the run's folder right after
// the command's first read of its record, the one that finds the run.

import assert from "node:assert/strict";
import { test } from "node:test";
import { shownStatus } from "../src/show.js";
import { discardAfterRead } from "./helpers/discard.js";
import { handoff, recordOf, start, taskRead, turnWith, world } from "./helpers/world.js";

test("a running run discarded while sous wait follows it ends sous wait with the run gone", async (t) => {
  const w = world(t, [{ system: "You are agent,", match: "^Migrate the (database|cache)\\.$", hold: "never-made", answer: "Working." }]);
  for (const [task, json] of [
    ["Migrate the database.", []],
    ["Migrate the cache.", ["--json"]],
  ] as const) {
    const id = await start(w, task);
    await turnWith(w, task);
    // Once the agent has read its task, the worker writes nothing more while the fake's turn holds.
    await taskRead(w, id, "the agent");
    assert.equal(shownStatus(recordOf(w, id)), "running", "the agent's turn holds");
    const ran = await w.sousWith({ env: discardAfterRead(id, 1) }, "wait", id, ...json);
    assert.deepEqual([ran.code, ran.stdout, ran.stderr], [1, "", `sous: Run ${id} is gone.\n`], `sous wait ${[id, ...json].join(" ")}`);
  }
});

test("a waiting run discarded right after sous wait read its record ends sous wait with the run gone", async (t) => {
  const w = world(t, [{ system: "You are agent,", match: "^Migrate the (database|cache)\\.$", calls: [handoff("Which database?", "person")], answer: "Asked." }]);
  for (const [task, json] of [
    ["Migrate the database.", []],
    ["Migrate the cache.", ["--json"]],
  ] as const) {
    const id = await start(w, task);
    const asked = await w.sous("wait", id);
    assert.deepEqual([asked.code, asked.stdout], [3, "Which database?\n"], "the run waits for the person's answer");
    const ran = await w.sousWith({ env: discardAfterRead(id, 1) }, "wait", id, ...json);
    assert.deepEqual([ran.code, ran.stdout, ran.stderr], [1, "", `sous: Run ${id} is gone.\n`], `sous wait ${[id, ...json].join(" ")}`);
  }
});
