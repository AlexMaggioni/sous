// The test world kills every run worker it started when the test ends, and the fakes in the
// worker's process group. That holds for a worker whose run's folder a test deleted while the run
// still ran, as wait-run-gone.test.ts does: the world kills the worker it saw in the run's record
// before the folder went.

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { shownStatus } from "../src/show.js";
import { alive, recordOf, runOf, start, taskRead, turnWith, world } from "./helpers/world.js";

test("the world's close kills the worker of a running run whose folder is gone, with its fakes", async (t) => {
  const w = world(t, [{ system: "You are agent,", match: "^Migrate the database\\.$", hold: "never-made", answer: "Working." }]);
  const id = await start(w, "Migrate the database.");
  const turn = await turnWith(w, "Migrate the database.");
  // Once the agent has read its task, the worker writes nothing more while the fake's turn holds.
  await taskRead(w, id, "the agent");
  const record = recordOf(w, id);
  assert.equal(shownStatus(record), "running", "the agent's turn holds");
  const worker = record.pid!;
  assert.equal(alive(turn.pid!), true, "the fake claude runs");
  // The test leaves nothing running, even when close misses the worker.
  t.after(() => {
    try {
      process.kill(-worker, "SIGKILL");
    } catch {
      // close killed the group.
    }
  });

  rmSync(runOf(w, id).dir, { recursive: true, force: true });
  w.close();
  await w.until("the worker and its fakes to end", () => !alive(-worker) && !alive(turn.pid!), 10_000);
});
