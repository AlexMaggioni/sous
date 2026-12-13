// What the home's dispatcher repairs when it is made, after a process died at a bad moment: the
// attached files of a start that never reached its run, a run put at the front whose entry was
// never written, and a queue.json that is not JSON.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { startRun, stopDispatch } from "../src/dispatch.js";
import type { RunRecord } from "../src/record.js";
import { createRun, runPaths } from "../src/store.js";
import { write } from "./helpers/files.js";
import { plan, record, script } from "./helpers/plan.js";
import { queueFile, queueIds, projectGroup, writeQueue } from "./helpers/queue.js";
import { world, type World } from "./helpers/world.js";

/** Writes a run's record by hand, made `minutes` ago, as a process that died could have left it. */
function crafted(w: World, id: string, status: RunRecord["status"], minutes: number, more: Partial<RunRecord> = {}): void {
  mkdirSync(w.home.runs, { recursive: true });
  createRun(runPaths(w.home, id), { ...record(id, plan("crafted", [script("work", { run: "true" })]), w.projectDir), status, createdAt: new Date(Date.now() - minutes * 60_000).toISOString(), ...more });
}

/** A project of cap 1 whose slot a run on this test's own process takes, so every start queues. */
function full(w: World): void {
  write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency: 1 }) });
  crafted(w, "r-busy", "running", 30, { pid: process.pid });
}

const later = plan("later", [script("work", { run: "true" })]);

test("the dispatcher removes attached files staged over an hour ago, and keeps newer ones", (t) => {
  const w = world(t);
  t.after(() => stopDispatch(w.home));
  full(w);
  const stale = join(w.home.home, "attaching-stale");
  const fresh = join(w.home.home, "attaching-fresh");
  for (const folder of [stale, fresh]) {
    mkdirSync(folder);
    writeFileSync(join(folder, "notes.md"), "notes\n");
  }
  const twoHours = new Date(Date.now() - 2 * 3_600_000);
  utimesSync(stale, twoHours, twoHours);

  startRun(w.home, later, { project: w.projectDir });
  assert.equal(existsSync(stale), false);
  assert.equal(existsSync(fresh), true, "a start may be writing it now");
});

test("a queued run put at the front keeps its front place when its entry was never written", (t) => {
  const w = world(t);
  t.after(() => stopDispatch(w.home));
  full(w);
  crafted(w, "r-back", "queued", 20);
  // An answer queued this run at the front, and the process died before it wrote the entry.
  crafted(w, "r-front", "queued", 10, { front: true });
  writeQueue(w, [{ id: "r-back", groups: [{ name: projectGroup(w), cap: 1 }], at: new Date(Date.now() - 20 * 60_000).toISOString() }]);

  const started = startRun(w.home, later, { project: w.projectDir });
  assert.deepEqual(queueIds(w), ["r-front", "r-back", started.id]);
});

test("a queue.json that is not JSON is kept as queue.json.bad, and the queue is made again from the queued runs, the oldest first", (t) => {
  const w = world(t);
  t.after(() => stopDispatch(w.home));
  full(w);
  crafted(w, "r-new", "queued", 5);
  crafted(w, "r-old", "queued", 15);
  writeFileSync(queueFile(w), "[{ not json");

  const started = startRun(w.home, later, { project: w.projectDir });
  assert.equal(started.status, "queued");
  assert.deepEqual(queueIds(w), ["r-old", "r-new", started.id]);
  assert.equal(readFileSync(`${queueFile(w)}.bad`, "utf8"), "[{ not json");
});
