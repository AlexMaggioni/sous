// The queue and the caps, on the fakes with real workers (triggers design 8.6 and 9): a start past
// the project's cap is queued with no worktree and begins by itself from the latest commit, starts
// begin in order, a full group holds back only its own entries, an answer and recovery go to the
// front while `sous resume` goes to the back, stop and discard take a run out of the queue, and an
// entry of a run that began already does nothing.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { resumeRun, stopRun, tellRun } from "../src/control.js";
import { startRun } from "../src/dispatch.js";
import { alive } from "../src/lock.js";
import { shownStatus } from "../src/runs.js";
import { write } from "./helpers/files.js";
import { agent, plan, script } from "./helpers/plan.js";
import { holding, projectGroup, queueIds, sousBranches, statuses, worktreesOf, writeQueue } from "./helpers/queue.js";
import { server } from "./helpers/server.js";
import { ask, git, handoff, release, waitFor, world, type World } from "./helpers/world.js";

/** Sets the project's cap. */
const cap = (w: World, concurrency: number) => write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency }) });

/** A plan of one script step that waits for the world's file `name`. */
const held = (w: World, name: string) => plan(`held ${name}`, [script("work", { run: waitFor(w, name) })]);

/** Waits until run `id` has this status. */
const until = (w: World, id: string, status: string, ms?: number) => w.until(`run ${id} to be ${status}`, () => shownStatus(w.record(id)) === status, ms);

test("past the project's cap a start is queued with no worktree, then begins by itself from the latest commit", async (t) => {
  const w = world(t);
  cap(w, 1);
  write(w.projectDir, { ".sous/workflows/first.yaml": holding(w, "go-first"), ".sous/workflows/second.yaml": "steps:\n  - id: work\n    run: cat later.txt\n" });
  const { client } = await server(t, w);

  const first = await client.runs.start({ project: w.projectDir, workflow: "first" });
  assert.equal(first.queued, undefined);
  await until(w, first.id, "running");
  const second = await client.runs.start({ project: w.projectDir, workflow: "second" });
  assert.deepEqual(second.queued, { ahead: 0 });
  const queued = w.record(second.id);
  assert.equal(queued.status, "queued");
  assert.equal(queued.folder, w.projectDir, "a queued run's folder is the project's");
  assert.deepEqual(queued.worktrees, []);
  assert.equal(queued.branch, undefined);
  assert.equal(queued.startCommit, undefined);
  assert.equal(worktreesOf(w).length, 2, "the project's own folder and the first run's worktree");
  assert.deepEqual(statuses(w, second.id), ["queued"]);
  assert.equal((await client.runs.get(second.id)).status, "queued");

  // A commit lands while the run waits. It begins from it.
  write(w.projectDir, { "later.txt": "after the queue\n" });
  git(w.projectDir, "add", "later.txt");
  git(w.projectDir, "commit", "--quiet", "-m", "Later");
  const latest = git(w.projectDir, "rev-parse", "HEAD");

  release(w, "go-first");
  const run = await client.runs.wait(second.id, { every: 50, timeout: 30_000 });
  assert.equal(run.status, "done", run.reason);
  const begun = w.record(second.id);
  assert.equal(begun.startCommit, latest);
  assert.deepEqual([begun.place, begun.branch, begun.folder], ["worktree", `sous/${second.id}`, join(w.home.worktrees, second.id)]);
  assert.ok(existsSync(join(begun.folder, "later.txt")));
  assert.deepEqual(statuses(w, second.id), ["queued", "running", "done"]);
  assert.deepEqual(queueIds(w), []);
});

test("five starts at the default cap of 3 begin in the order they were asked for", async (t) => {
  const w = world(t);
  const ids = [1, 2, 3, 4, 5].map((n) => startRun(w.home, held(w, `go-${n}`), { project: w.projectDir }).id);
  const [one, two, three, four, five] = ids as [string, string, string, string, string];
  for (const id of [one, two, three]) assert.equal(shownStatus(w.record(id)), "running");
  for (const id of [four, five]) assert.equal(w.record(id).status, "queued");
  assert.deepEqual(queueIds(w), [four, five]);

  release(w, "go-1");
  await until(w, four, "running");
  assert.equal(w.record(five).status, "queued", "the fifth waits for the next slot");
  release(w, "go-2");
  await until(w, five, "running");
  for (const n of [3, 4, 5]) release(w, `go-${n}`);
  for (const id of ids) await until(w, id, "done");
  assert.deepEqual(queueIds(w), []);
});

test("a caller's group with a full cap holds back only its own entries, not another group's entry behind it", async (t) => {
  const w = world(t);
  const g1 = { name: "g1", cap: 1 };
  const g2 = { name: "g2", cap: 1 };
  const a1 = startRun(w.home, held(w, "go-a1"), { project: w.projectDir, group: g1 }).id;
  const b1 = startRun(w.home, held(w, "go-b1"), { project: w.projectDir, group: g2 }).id;
  const a2 = startRun(w.home, held(w, "go-a2"), { project: w.projectDir, group: g1 }).id;
  const b2 = startRun(w.home, held(w, "go-b2"), { project: w.projectDir, group: g2 }).id;
  for (const id of [a1, b1]) assert.equal(shownStatus(w.record(id)), "running");
  assert.deepEqual(queueIds(w), [a2, b2]);
  assert.deepEqual(w.record(a2).group, g1, "the record keeps its group");

  release(w, "go-b1");
  await until(w, b2, "running");
  assert.equal(w.record(a2).status, "queued", "g1 is still full");
  release(w, "go-a1");
  await until(w, a2, "running");
  for (const name of ["go-a2", "go-b2"]) release(w, name);
  for (const id of [a1, b1, a2, b2]) await until(w, id, "done");
});

test("an answer to a waiting run while the project is full queues it with its worktree, at the front", async (t) => {
  const w = world(t, [
    { match: "^The person answered", calls: [handoff("Answered.")] },
    { match: "Ask the person\\.$", calls: [ask("Which colour?")] },
  ]);
  cap(w, 1);
  const asking = startRun(w.home, plan("asking", [agent("ask", "Ask the person.")]), { project: w.projectDir }).id;
  await until(w, asking, "waiting");
  const busy = startRun(w.home, held(w, "go-busy"), { project: w.projectDir }).id;
  const later = startRun(w.home, held(w, "go-later"), { project: w.projectDir }).id;
  assert.equal(shownStatus(w.record(busy)), "running");
  assert.deepEqual(queueIds(w), [later]);

  assert.equal(tellRun(w.home, asking, { text: "Green." }), "Sent to ask.1.");
  const answered = w.record(asking);
  assert.equal(answered.status, "queued");
  assert.equal(answered.worktrees.length, 1, "it keeps its worktree");
  assert.ok(existsSync(answered.folder));
  assert.deepEqual(queueIds(w), [asking, later]);
  assert.deepEqual(statuses(w, asking).slice(-1), ["queued"]);
  // A second answer while it waits is kept, and queues no second entry.
  assert.equal(tellRun(w.home, asking, { text: "Dark green." }), "Sent to ask.1.");
  assert.deepEqual(queueIds(w), [asking, later]);

  release(w, "go-busy");
  await w.until("the answered run to begin", () => w.record(asking).status !== "queued");
  assert.equal(w.record(later).status, "queued", "the answered run went first");
  await until(w, asking, "done");
  release(w, "go-later");
  await until(w, later, "done");
  assert.deepEqual(statuses(w, asking).slice(-3), ["queued", "running", "done"]);
});

test("recovery's resume goes to the front of the queue, and `sous resume` to the back", async (t) => {
  const w = world(t);
  cap(w, 1);
  const cut = startRun(w.home, held(w, "go-cut"), { project: w.projectDir }).id;
  const stopped = startRun(w.home, held(w, "go-stopped"), { project: w.projectDir }).id;
  assert.equal(w.record(stopped).status, "queued");
  await stopRun(w.home, stopped);
  // The worker dies, so the run shows interrupted and holds no slot.
  const worker = w.record(cut).pid!;
  process.kill(-worker, "SIGKILL");
  await w.until("the worker to die", () => !alive(worker));
  assert.equal(shownStatus(w.record(cut)), "interrupted");
  const busy = startRun(w.home, held(w, "go-busy"), { project: w.projectDir }).id;
  const later = startRun(w.home, held(w, "go-later"), { project: w.projectDir }).id;
  assert.equal(shownStatus(w.record(busy)), "running");
  assert.deepEqual(queueIds(w), [later]);

  await resumeRun(w.home, cut, {}, undefined, true);
  assert.equal(w.record(cut).status, "queued");
  await resumeRun(w.home, stopped);
  assert.deepEqual(queueIds(w), [cut, later, stopped]);

  release(w, "go-cut");
  release(w, "go-busy");
  await w.until("the recovered run to begin", () => w.record(cut).status !== "queued");
  assert.equal(w.record(later).status, "queued");
  await until(w, cut, "done");
  assert.deepEqual(statuses(w, cut).slice(-3), ["queued", "running", "done"]);
  release(w, "go-later");
  release(w, "go-stopped");
  await until(w, later, "done");
  await until(w, stopped, "done");
});

test("stop and discard take a queued run out of the queue, and a queued run that never began leaves no worktree", async (t) => {
  const w = world(t);
  cap(w, 1);
  write(w.projectDir, { ".sous/workflows/busy.yaml": holding(w, "go-busy"), ".sous/workflows/quick.yaml": "steps:\n  - id: work\n    run: 'true'\n" });
  const { client } = await server(t, w);
  const busy = (await client.runs.start({ project: w.projectDir, workflow: "busy" })).id;
  const stopped = (await client.runs.start({ project: w.projectDir, workflow: "quick" })).id;
  const dropped = (await client.runs.start({ project: w.projectDir, workflow: "quick" })).id;
  assert.deepEqual(queueIds(w), [stopped, dropped]);

  await client.runs.stop(stopped);
  assert.equal(w.record(stopped).status, "stopped");
  assert.deepEqual(statuses(w, stopped), ["queued", "stopped"]);
  assert.deepEqual(queueIds(w), [dropped]);
  assert.deepEqual(await client.runs.discard(dropped), { notes: [] });
  assert.equal(existsSync(w.run(dropped).dir), false);
  assert.deepEqual(queueIds(w), []);
  assert.deepEqual(sousBranches(w), [`sous/${busy}`]);
  assert.equal(worktreesOf(w).length, 2);

  release(w, "go-busy");
  await until(w, busy, "done");
  // The look every two seconds finds nothing to begin.
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.equal(w.record(stopped).status, "stopped");
  assert.deepEqual(statuses(w, stopped), ["queued", "stopped"]);
});

test("an entry of a run that began already does nothing when a look reaches it, and leaves the queue", async (t) => {
  const w = world(t);
  const id = startRun(w.home, plan("quick", [script("work", { run: "true" })]), { project: w.projectDir }).id;
  await until(w, id, "done");
  assert.deepEqual(statuses(w, id), ["done"]);
  // Another process put the run in the queue again. The look every two seconds begins it a second time.
  writeQueue(w, [{ id, groups: [{ name: projectGroup(w), cap: 3 }], at: new Date().toISOString() }]);
  await w.until("the entry to leave the queue", () => queueIds(w).length === 0, 10_000);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(w.record(id).status, "done");
  assert.deepEqual(statuses(w, id), ["done"]);
});
