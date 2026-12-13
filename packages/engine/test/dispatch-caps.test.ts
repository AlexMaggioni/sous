// The parts of the dispatcher's door that need no worker (triggers design 9.1 and 9.5): a project's
// cap is `concurrency` in its .sous/config.json, else in ~/.sous/config.json, else 3, and a bad
// value is a problem in either file. The queue keeps ~/.sous/queue.json: when the home's dispatcher
// is made, it drops the entries whose run is gone or no longer queued, keeps the others as they
// were written, and adds each queued run the file lacks, the oldest first.

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { startRun, stopDispatch } from "../src/dispatch.js";
import { readConfig } from "../src/home.js";
import { projectCap, readProjectConfig } from "../src/project.js";
import type { RunRecord } from "../src/record.js";
import { createRun, runPaths } from "../src/store.js";
import { plan, record, script } from "./helpers/plan.js";
import { projectGroup, queueEntries, queueIds, writeQueue, type QueueEntry } from "./helpers/queue.js";
import { world, type World } from "./helpers/world.js";

/** Writes the project's .sous/config.json. */
function projectConfig(w: World, data: unknown): string {
  mkdirSync(join(w.projectDir, ".sous"), { recursive: true });
  const file = join(w.projectDir, ".sous", "config.json");
  writeFileSync(file, JSON.stringify(data));
  return file;
}

/** Writes the home's config.json with the fakes' paths the world gave it, and `data`. It reads the file as text, since a bad value before would make readConfig throw. */
function homeConfig(w: World, data: Record<string, unknown>): void {
  const base = JSON.parse(readFileSync(w.home.config, "utf8")) as { claudePath?: string; codexPath?: string };
  writeFileSync(w.home.config, JSON.stringify({ claudePath: base.claudePath, codexPath: base.codexPath, ...data }));
}

const BAD = [0, -1, 1.5, "3", null, true];

test("`concurrency` in the project's .sous/config.json is a whole number of at least 1, and anything else is a problem", (t) => {
  const w = world(t);
  const file = projectConfig(w, { concurrency: 2 });
  const problems: string[] = [];
  assert.equal(readProjectConfig(w.projectDir, problems)?.concurrency, 2);
  assert.deepEqual(problems, []);
  for (const concurrency of BAD) {
    projectConfig(w, { concurrency });
    const found: string[] = [];
    readProjectConfig(w.projectDir, found);
    assert.deepEqual(found, [`\`concurrency\` in ${file} must be a whole number of at least 1.`], JSON.stringify(concurrency));
  }
});

test("`concurrency` in ~/.sous/config.json is a whole number of at least 1, and anything else is an error", (t) => {
  const w = world(t);
  homeConfig(w, { concurrency: 5 });
  assert.equal(readConfig(w.home).concurrency, 5);
  for (const concurrency of BAD) {
    homeConfig(w, { concurrency });
    assert.throws(() => readConfig(w.home), { message: `concurrency in ${w.home.config} must be a whole number of at least 1.` }, JSON.stringify(concurrency));
  }
});

test("a project's cap is its own `concurrency`, else the person's, else 3", (t) => {
  const w = world(t);
  assert.equal(projectCap(w.home, w.projectDir), 3);
  homeConfig(w, { concurrency: 5 });
  assert.equal(projectCap(w.home, w.projectDir), 5);
  projectConfig(w, { concurrency: 2 });
  assert.equal(projectCap(w.home, w.projectDir), 2);
  homeConfig(w, {});
  assert.equal(projectCap(w.home, w.projectDir), 2);
});

/** Writes a run of the project with this status, made `minutes` minutes ago. */
function crafted(w: World, id: string, status: RunRecord["status"], minutes: number, pid?: number): RunRecord {
  const made: RunRecord = { ...record(id, plan("crafted", [script("work", { run: "true" })]), w.projectDir), status, createdAt: new Date(Date.now() - minutes * 60_000).toISOString(), ...(pid !== undefined ? { pid } : {}) };
  mkdirSync(w.home.runs, { recursive: true });
  createRun(runPaths(w.home, id), made);
  return made;
}

test("the queue file drops the entries of runs gone or no longer queued, keeps the others as written, and adds the queued runs it lacks, the oldest first", (t) => {
  const w = world(t);
  t.after(() => stopDispatch(w.home));
  projectConfig(w, { concurrency: 1 });
  // A run that works, on this test's own process, keeps the project's one slot taken.
  crafted(w, "r-busy", "running", 10, process.pid);
  crafted(w, "r-done", "done", 9);
  crafted(w, "r-kept", "queued", 8);
  crafted(w, "r-new2", "queued", 2);
  crafted(w, "r-new1", "queued", 5);
  const kept: QueueEntry = { id: "r-kept", groups: [{ name: projectGroup(w), cap: 1 }, { name: "nightly", cap: 4 }], at: "2026-12-01T10:00:00.000Z" };
  writeQueue(w, [
    { id: "r-gone", groups: [{ name: projectGroup(w), cap: 1 }], at: "2026-12-01T09:00:00.000Z" },
    { id: "r-done", groups: [{ name: projectGroup(w), cap: 1 }], at: "2026-12-01T09:30:00.000Z" },
    kept,
  ]);

  // The first start of the home makes its dispatcher. The project is full, so the run queues at the back.
  const started = startRun(w.home, plan("later", [script("work", { run: "true" })]), { project: w.projectDir });
  assert.equal(started.status, "queued");
  assert.deepEqual(queueIds(w), ["r-kept", "r-new1", "r-new2", started.id]);
  assert.deepEqual(queueEntries(w)[0], kept);
});
