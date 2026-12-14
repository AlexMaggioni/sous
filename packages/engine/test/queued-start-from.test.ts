// A queued run `from` a remote (triggers design 9.3), through the SDK's client against a real
// server. The run fetches when it begins, not when it is queued, so it starts at the commit the
// remote has then. A remote that lacks the branch makes the run failed when it begins, with the
// reason in its status event, and leaves no worktree and no fetched ref.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { shownStatus } from "../src/runs.js";
import { write } from "./helpers/files.js";
import { holding, reasonOf, sousBranches, statuses, worktreesOf } from "./helpers/queue.js";
import { server } from "./helpers/server.js";
import { git, release, world, type World } from "./helpers/world.js";

/** Makes a bare remote `origin` whose default branch is trunk, at the project's commit, and a clone of it to push from. Gives the clone. */
function remote(w: World): string {
  const bare = join(w.dir, "remote.git");
  git(w.dir, "init", "--quiet", "--bare", "--initial-branch=trunk", bare);
  git(w.projectDir, "remote", "add", "origin", bare);
  git(w.projectDir, "push", "--quiet", "origin", "main:trunk");
  const clone = join(w.dir, "clone");
  git(w.dir, "clone", "--quiet", bare, clone);
  git(clone, "config", "user.name", "Test");
  git(clone, "config", "user.email", "test@example.com");
  return clone;
}

/** The refs under refs/sous/ of the project's repository. */
const sousRefs = (w: World) => git(w.projectDir, "for-each-ref", "--format=%(refname)", "refs/sous/");

test("a queued run from a remote fetches when it begins, so it starts at the commit the remote has then", async (t) => {
  const w = world(t);
  const clone = remote(w);
  write(w.projectDir, {
    ".sous/config.json": JSON.stringify({ concurrency: 1 }),
    ".sous/workflows/busy.yaml": holding(w, "go-busy"),
    ".sous/workflows/read.yaml": "steps:\n  - id: work\n    run: cat pushed.txt\n",
  });
  const { client } = await server(t, w);
  const busy = (await client.runs.start({ project: w.projectDir, workflow: "busy" })).id;
  const started = await client.runs.start({ project: w.projectDir, workflow: "read", from: { remote: "origin" } });
  assert.deepEqual(started.queued, { ahead: 0 });
  assert.equal(w.record(started.id).status, "queued");
  assert.equal(sousRefs(w), "", "nothing is fetched while the run waits");

  write(clone, { "pushed.txt": "pushed while the run waited\n" });
  git(clone, "add", ".");
  git(clone, "commit", "--quiet", "-m", "Pushed later");
  git(clone, "push", "--quiet", "origin", "trunk");
  const pushed = git(clone, "rev-parse", "HEAD");

  release(w, "go-busy");
  const run = await client.runs.wait(started.id, { every: 50, timeout: 30_000 });
  assert.equal(run.status, "done", run.reason);
  const record = w.record(started.id);
  assert.equal(record.startCommit, pushed);
  assert.deepEqual(record.from, { remote: "origin", branch: "trunk" });
  assert.equal(readFileSync(join(record.folder, "pushed.txt"), "utf8"), "pushed while the run waited\n");
  assert.equal(sousRefs(w), "");
  assert.equal(shownStatus(w.record(busy)), "done");
});

test("a queued run from a branch the remote lacks fails when it begins, with the reason in its status event", async (t) => {
  const w = world(t);
  remote(w);
  write(w.projectDir, {
    ".sous/config.json": JSON.stringify({ concurrency: 1 }),
    ".sous/workflows/busy.yaml": holding(w, "go-busy"),
    ".sous/workflows/quick.yaml": "steps:\n  - id: work\n    run: 'true'\n",
  });
  const { client } = await server(t, w);
  const busy = (await client.runs.start({ project: w.projectDir, workflow: "busy" })).id;
  const started = await client.runs.start({ project: w.projectDir, workflow: "quick", from: { remote: "origin", branch: "nope" } });
  assert.deepEqual(started.queued, { ahead: 0 });

  release(w, "go-busy");
  await w.until("the queued run to fail", () => w.record(started.id).status === "failed");
  const reason = "The remote origin has no branch nope.";
  assert.equal(w.record(started.id).reason, reason);
  assert.deepEqual(statuses(w, started.id), ["queued", "failed"]);
  assert.equal(reasonOf(w, started.id, "failed"), reason);
  assert.equal((await client.runs.get(started.id)).status, "failed");
  assert.equal(sousRefs(w), "");
  assert.deepEqual(sousBranches(w), [`sous/${busy}`]);
  assert.equal(worktreesOf(w).length, 2);
  assert.equal(existsSync(join(w.home.worktrees, started.id)), false);
});
