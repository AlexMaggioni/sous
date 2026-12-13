// goOn writes a run's front place into its record when it queues the run at the front, clears it
// when it queues the run at the back, and the worker's start removes it.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { test } from "node:test";
import { goOn, startRun, stopDispatch } from "../src/dispatch.js";
import type { RunRecord } from "../src/record.js";
import { createRun, runPaths } from "../src/store.js";
import { write } from "./helpers/files.js";
import { plan, record, script } from "./helpers/plan.js";
import { queueIds } from "./helpers/queue.js";
import { release, waitFor, world, type World } from "./helpers/world.js";

/** Writes a run's record by hand, made `minutes` ago, as one that ended earlier left it. */
function crafted(w: World, id: string, status: RunRecord["status"], minutes: number): void {
  mkdirSync(w.home.runs, { recursive: true });
  createRun(runPaths(w.home, id), { ...record(id, plan("crafted", [script("work", { run: "true" })]), w.projectDir), status, createdAt: new Date(Date.now() - minutes * 60_000).toISOString() });
}

test("goOn records the front place of a run it queues at the front, clears it for the back, and the start removes it", async (t) => {
  const w = world(t);
  t.after(() => stopDispatch(w.home));
  write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency: 1 }) });
  startRun(w.home, plan("busy", [script("work", { run: waitFor(w, "go-busy") })]), { project: w.projectDir });
  const behind = startRun(w.home, plan("behind", [script("work", { run: "true" })]), { project: w.projectDir }).id;
  crafted(w, "r-ended", "failed", 10);

  assert.equal(goOn(w.home, "r-ended", true, false).status, "queued");
  assert.equal(w.record("r-ended").front, true);
  assert.deepEqual(queueIds(w), ["r-ended", behind]);

  goOn(w.home, "r-ended", false, false);
  assert.equal(w.record("r-ended").front, undefined, "a run queued at the back has no front place");

  goOn(w.home, "r-ended", true, false);
  assert.equal(w.record("r-ended").front, true);
  release(w, "go-busy");
  // The worker's pid is in the record once it started, so the world sees the worker and ends it.
  await w.until("the run to begin", () => w.record("r-ended").status !== "queued" && w.record("r-ended").pid !== undefined);
  assert.equal(w.record("r-ended").front, undefined, "the worker's start removes it");
});
