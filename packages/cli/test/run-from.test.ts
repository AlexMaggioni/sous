// sous run --from (triggers design 8.1): `--from <remote>` starts the run's worktree from the
// remote's default branch, `--from <remote>/<branch>` from that branch, and a remote given by its
// path keeps its slashes. The remote is a bare repository on disk whose default branch is trunk.

import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createClient } from "@sous-run/sdk/node";
import { git, idOf, world, type World } from "./helpers/world.js";

/** The commits of the remote's branches. */
interface Remote {
  bare: string;
  trunk: string;
  release: string;
}

/** A bare remote `origin` whose default branch trunk is one commit past the project, and whose branch release adds one more. */
function remoteAhead(w: World): Remote {
  const bare = join(w.dir, "remote.git");
  git(w.dir, "init", "--quiet", "--bare", "--initial-branch=trunk", bare);
  git(w.projectDir, "remote", "add", "origin", bare);
  git(w.projectDir, "push", "--quiet", "origin", "main:trunk");
  const clone = join(w.dir, "clone");
  git(w.dir, "clone", "--quiet", bare, clone);
  git(clone, "config", "user.name", "Test");
  git(clone, "config", "user.email", "test@example.com");
  git(clone, "commit", "--quiet", "--allow-empty", "-m", "Ahead of the project");
  git(clone, "push", "--quiet", "origin", "trunk");
  git(clone, "checkout", "--quiet", "-b", "release");
  git(clone, "commit", "--quiet", "--allow-empty", "-m", "The release");
  git(clone, "push", "--quiet", "origin", "release");
  return { bare, trunk: git(bare, "rev-parse", "trunk"), release: git(bare, "rev-parse", "release") };
}

/** A workflow of one script step, so no run needs an agent. */
const STEP = "steps:\n  - id: a\n    run: echo a\n";

test("run --from <remote> starts at the remote's default branch, --from <remote>/<branch> at that branch, and a remote's path keeps its slashes", async (t) => {
  const w = await world(t);
  const remote = remoteAhead(w);
  w.write(".sous/workflows/one.yaml", STEP);

  const started = async (from: string) => {
    const ran = await w.sous("run", "one", "--from", from);
    assert.equal(ran.code, 0, ran.err);
    const id = idOf(ran);
    const waited = await w.sous("wait", id);
    assert.equal(waited.code, 0, waited.err);
    const record = w.record(id);
    const server = w.server()!;
    const view = await createClient({ url: server.url, token: server.token }).runs.get(id);
    assert.deepEqual(view.from, record.from, "the run's view shows where it started");
    return [record.from, record.startCommit];
  };
  assert.deepEqual(await started("origin"), [{ remote: "origin", branch: "trunk" }, remote.trunk]);
  assert.deepEqual(await started("origin/release"), [{ remote: "origin", branch: "release" }, remote.release]);
  assert.deepEqual(await started(remote.bare), [{ remote: remote.bare, branch: "trunk" }, remote.trunk]);
});

test("run --from a remote that does not answer exits 1 with the server's sentence, and starts no run", async (t) => {
  const w = await world(t);
  w.write(".sous/workflows/one.yaml", STEP);
  const nowhere = join(w.dir, "nowhere.git");
  const ran = await w.sous("run", "one", "--from", nowhere);
  assert.equal(ran.code, 1, ran.err);
  assert.match(ran.err, new RegExp(`^sous: sous could not read the default branch of the remote ${nowhere}: `));
  assert.deepEqual(existsSync(join(w.home, "runs")) ? readdirSync(join(w.home, "runs")) : [], []);
});
