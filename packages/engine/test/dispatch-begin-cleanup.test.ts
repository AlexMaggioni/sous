// A begin that fails after it made the run's worktree removes the worktree and its branch, so the
// failed run holds nothing discard would miss, and a resume begins it again from the start.

import assert from "node:assert/strict";
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { resumeRun } from "../src/control.js";
import { startRun } from "../src/dispatch.js";
import { shownStatus } from "../src/runs.js";
import { write } from "./helpers/files.js";
import { plan, script } from "./helpers/plan.js";
import { sousBranches } from "./helpers/queue.js";
import { release, waitFor, world } from "./helpers/world.js";

test("a begin that fails after making the worktree removes it and its branch, and a resume begins the run again", async (t) => {
  const w = world(t);
  write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency: 1 }) });
  // A file to copy that sous cannot read, so the copy into the new worktree throws.
  const secret = join(w.projectDir, "secret.txt");
  writeFileSync(secret, "hidden\n");
  chmodSync(secret, 0o000);
  t.after(() => chmodSync(secret, 0o600));
  const busy = startRun(w.home, plan("busy", [script("work", { run: waitFor(w, "go-busy") })]), { project: w.projectDir }).id;
  const queued = startRun(w.home, plan("quick", [script("work", { run: "true" })]), { project: w.projectDir, copy: ["secret.txt"] }).id;
  assert.equal(shownStatus(w.record(busy)), "running");
  assert.equal(w.record(queued).status, "queued");

  release(w, "go-busy");
  await w.until("the queued run to fail", () => w.record(queued).status === "failed");
  assert.equal(existsSync(join(w.home.worktrees, queued)), false, "the worktree is gone");
  assert.deepEqual(sousBranches(w), [`sous/${busy}`]);
  assert.deepEqual(w.record(queued).worktrees, []);

  // Once the file can be read, a resume begins the run again and makes its worktree anew.
  chmodSync(secret, 0o600);
  await resumeRun(w.home, queued);
  await w.until("the resumed run to end", () => w.record(queued).status === "done");
  assert.equal(w.record(queued).branch, `sous/${queued}`);
});
