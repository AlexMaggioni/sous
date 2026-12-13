// A begin called twice for a run that was queued: the second finds the run no longer queued and does
// nothing, so the run keeps its one worker, its place and its events.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startRun } from "../src/dispatch.js";
import { shownStatus } from "../src/runs.js";
import { write } from "./helpers/files.js";
import { plan, script } from "./helpers/plan.js";
import { projectGroup, queueIds, statuses, writeQueue } from "./helpers/queue.js";
import { release, waitFor, world } from "./helpers/world.js";

test("a queued run that began is not begun again when its entry comes back to the queue", async (t) => {
  const w = world(t);
  write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency: 1 }) });
  const busy = startRun(w.home, plan("busy", [script("work", { run: waitFor(w, "go-busy") })]), { project: w.projectDir }).id;
  const queued = startRun(w.home, plan("held", [script("work", { run: waitFor(w, "go-queued") })]), { project: w.projectDir }).id;
  assert.equal(w.record(queued).status, "queued");
  release(w, "go-busy");
  await w.until("the queued run to begin", () => shownStatus(w.record(queued)) === "running");
  const begun = w.record(queued);

  // Another process put the run in the queue again, with a slot free for it: the look begins it a second time.
  write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency: 2 }) });
  writeQueue(w, [{ id: queued, groups: [{ name: projectGroup(w), cap: 2 }], at: new Date().toISOString() }]);
  await w.until("the entry to leave the queue", () => queueIds(w).length === 0, 10_000);
  await new Promise((resolve) => setTimeout(resolve, 500));
  const now = w.record(queued);
  assert.deepEqual([now.status, now.pid, now.folder, now.branch, now.startCommit], [begun.status, begun.pid, begun.folder, begun.branch, begun.startCommit]);
  assert.deepEqual(statuses(w, queued), ["queued", "running"]);

  release(w, "go-queued");
  await w.until("the run to end", () => w.record(queued).status === "done");
  assert.equal(shownStatus(w.record(busy)), "done");
});
