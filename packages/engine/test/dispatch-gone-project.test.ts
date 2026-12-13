// A begin checks the project again (triggers design 9.3): a queued run whose project folder is gone
// when its slot frees fails with the start's sentence, makes no place and leaves the folder gone,
// whether it asked for a worktree or for the project folder. A folder that left its repository
// works in place, as a start at once does, and a repository with no commit fails a worktree run.

import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { test } from "node:test";
import { startRun } from "../src/dispatch.js";
import { shownStatus } from "../src/runs.js";
import { write } from "./helpers/files.js";
import { plan, script } from "./helpers/plan.js";
import { reasonOf, statuses } from "./helpers/queue.js";
import { git, release, waitFor, world } from "./helpers/world.js";

for (const place of ["worktree", "folder"] as const) {
  test(`a queued run with place ${place} whose project folder is gone when its slot frees fails, and the folder stays gone`, async (t) => {
    const w = world(t);
    write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency: 1 }) });
    const busy = startRun(w.home, plan("busy", [script("work", { run: waitFor(w, "go-busy") })]), { project: w.projectDir }).id;
    const queued = startRun(w.home, plan("quick", [script("work", { run: "true" })]), { project: w.projectDir, place }).id;
    assert.equal(shownStatus(w.record(busy)), "running");
    assert.equal(w.record(queued).status, "queued");

    rmSync(w.projectDir, { recursive: true, force: true });
    release(w, "go-busy");
    await w.until("the queued run to end", () => !["queued", "running"].includes(w.record(queued).status));

    const reason = `The project folder ${w.projectDir} is not a folder.`;
    const ended = w.record(queued);
    assert.equal(ended.status, "failed");
    assert.equal(ended.reason, reason);
    assert.deepEqual(statuses(w, queued), ["queued", "failed"]);
    assert.equal(reasonOf(w, queued, "failed"), reason);
    assert.deepEqual(ended.worktrees, []);
    assert.equal(existsSync(w.projectDir), false, "the begin made no folder");
  });
}

test("a queued run that wants a worktree works in the project folder when the folder left its repository, as a start at once does", async (t) => {
  const w = world(t);
  write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency: 1 }) });
  const busy = startRun(w.home, plan("busy", [script("work", { run: waitFor(w, "go-busy") })]), { project: w.projectDir }).id;
  const queued = startRun(w.home, plan("quick", [script("work", { run: "true" })]), { project: w.projectDir }).id;
  assert.equal(shownStatus(w.record(busy)), "running");
  assert.equal(w.record(queued).status, "queued");
  assert.equal(w.record(queued).place, "worktree");

  rmSync(`${w.projectDir}/.git`, { recursive: true, force: true });
  release(w, "go-busy");
  await w.until("the queued run to end", () => !["queued", "running"].includes(w.record(queued).status));

  const ended = w.record(queued);
  assert.equal(ended.status, "done", ended.reason);
  assert.equal(ended.place, "folder", "a folder in no repository works in place");
  assert.equal(ended.folder, w.projectDir);
  assert.deepEqual(ended.worktrees, []);
  assert.deepEqual(statuses(w, queued), ["queued", "running", "done"]);
});

test("a queued run that wants a worktree fails when its project is a repository with no commit at the begin", async (t) => {
  const w = world(t);
  write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency: 1 }) });
  const busy = startRun(w.home, plan("busy", [script("work", { run: waitFor(w, "go-busy") })]), { project: w.projectDir }).id;
  const queued = startRun(w.home, plan("quick", [script("work", { run: "true" })]), { project: w.projectDir }).id;
  assert.equal(shownStatus(w.record(busy)), "running");
  assert.equal(w.record(queued).status, "queued");
  assert.equal(w.record(queued).place, "worktree");

  rmSync(`${w.projectDir}/.git`, { recursive: true, force: true });
  git(w.projectDir, "init", "--quiet");
  release(w, "go-busy");
  await w.until("the queued run to end", () => !["queued", "running"].includes(w.record(queued).status));

  const ended = w.record(queued);
  assert.equal(ended.status, "failed");
  assert.equal(ended.reason, `The project folder ${w.projectDir} has no git commit, so sous cannot make the run's worktree.`);
  assert.equal(ended.place, "worktree", "it did not fall back to the project folder");
  assert.deepEqual(ended.worktrees, []);
  assert.deepEqual(statuses(w, queued), ["queued", "failed"]);
});
