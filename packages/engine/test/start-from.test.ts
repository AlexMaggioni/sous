// A run started from a remote (triggers design 8.1), through the SDK's client against a real
// server. The remote is a bare repository on disk whose default branch is trunk, one commit ahead
// of the project folder. The run's worktree is made from the fetched commit, its scripts come from
// that commit, and the ref sous fetched into is gone once the worktree exists. A remote that does
// not answer, a branch the remote lacks, and `place: folder` with `from` start nothing. The steps
// are script steps and fake agents, so no test needs a token.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SousError } from "@sous-run/sdk";
import { write } from "./helpers/files.js";
import { server } from "./helpers/server.js";
import { git, handoff, repliesOf, promptOf, world, type FakeLine, type World } from "./helpers/world.js";

const WAIT = { every: 50, timeout: 30_000 };

/** The remote's text of the scripts, apart from the project's own. */
const REMOTE_STAMP = 'echo remote > stamped.txt\n';
const REMOTE_CHECK = 'echo checked > checked.txt\n';
const REMOTE_LINT = 'echo linted > linted.txt\n';

/** Asserts that `call` fails with this status and a sentence that matches. */
async function refused(call: Promise<unknown>, status: number, error: string | RegExp): Promise<void> {
  await assert.rejects(call, (thrown: unknown) => {
    assert.ok(thrown instanceof SousError, String(thrown));
    assert.equal(thrown.status, status);
    if (typeof error === "string") assert.equal(thrown.message, error);
    else assert.match(thrown.message, error);
    return true;
  });
}

/** The commits of the remote's branches. */
interface Remote {
  trunk: string;
  release: string;
}

/**
 * Makes the project's own scripts, then a bare remote `origin` whose default branch is trunk. trunk
 * is the project's commit and one more, which adds remote.txt and changes the scripts. The branch
 * release is one commit past trunk and adds release.txt. The project folder stays at its commit.
 */
function remoteAhead(w: World): Remote {
  // The project's own scripts fail, or write other words, so a run that ran them would show it.
  write(w.projectDir, { "tools/stamp.sh": "echo local > stamped.txt\n", "tools/check.sh": "exit 1\n", "tools/lint.sh": "echo local > linted.txt\n" });
  git(w.projectDir, "add", "tools");
  git(w.projectDir, "commit", "--quiet", "-m", "The project's scripts");
  const bare = join(w.dir, "remote.git");
  git(w.dir, "init", "--quiet", "--bare", "--initial-branch=trunk", bare);
  git(w.projectDir, "remote", "add", "origin", bare);
  git(w.projectDir, "push", "--quiet", "origin", "main:trunk");
  const clone = join(w.dir, "clone");
  git(w.dir, "clone", "--quiet", bare, clone);
  git(clone, "config", "user.name", "Test");
  git(clone, "config", "user.email", "test@example.com");
  write(clone, { "remote.txt": "from the remote\n", "tools/stamp.sh": REMOTE_STAMP, "tools/check.sh": REMOTE_CHECK, "tools/lint.sh": REMOTE_LINT });
  git(clone, "add", ".");
  git(clone, "commit", "--quiet", "-m", "Ahead of the project");
  git(clone, "push", "--quiet", "origin", "trunk");
  git(clone, "checkout", "--quiet", "-b", "release");
  write(clone, { "release.txt": "from the release branch\n" });
  git(clone, "add", ".");
  git(clone, "commit", "--quiet", "-m", "The release");
  git(clone, "push", "--quiet", "origin", "release");
  return { trunk: git(bare, "rev-parse", "trunk"), release: git(bare, "rev-parse", "release") };
}

/** A workflow of a script step, then an agent step whose handoff runs a script. */
const STAMP = "steps:\n  - id: stamp\n    script: tools/stamp.sh\n  - id: close\n    prompt: Close the work.\n    handoff:\n      - tools/check.sh\n";

/** The refs under refs/sous/ of the project's repository. */
const sousRefs = (w: World) => git(w.projectDir, "for-each-ref", "--format=%(refname)", "refs/sous/");

/** The run folders of the home. */
const runFolders = (w: World) => (existsSync(w.home.runs) ? readdirSync(w.home.runs) : []);

/** The turn whose step prompt is `prompt`. */
const turnOf = (w: World, prompt: string): FakeLine => {
  const found = w.turns().filter((line) => promptOf(line) === prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  return found[0]!;
};

test("a run from a remote whose default branch is trunk starts at the remote's commit, with the remote's files and scripts, and the fetched ref is gone", async (t) => {
  const w = world(t, [{ match: "Close the work\\.$", calls: [handoff("Closed.")] }]);
  const remote = remoteAhead(w);
  write(w.projectDir, { ".sous/workflows/stamp.yaml": STAMP });
  const own = git(w.projectDir, "rev-parse", "HEAD");
  assert.notEqual(own, remote.trunk);
  const { client } = await server(t, w);

  const { id } = await client.runs.start({ project: w.projectDir, workflow: "stamp", from: { remote: "origin" } });
  const run = await client.runs.wait(id, WAIT);
  assert.equal(run.status, "done", run.reason);
  const record = w.record(id);
  assert.equal(record.startCommit, remote.trunk);
  assert.deepEqual(record.from, { remote: "origin", branch: "trunk" });
  assert.deepEqual(run.from, { remote: "origin", branch: "trunk" });
  assert.deepEqual([record.place, record.branch], ["worktree", `sous/${id}`]);
  assert.equal(git(record.folder, "rev-parse", "HEAD"), remote.trunk, "the worktree is made from the fetched commit");
  assert.equal(readFileSync(join(record.folder, "remote.txt"), "utf8"), "from the remote\n");
  // The copies, and so the scripts that ran, are the remote's, not the project folder's.
  assert.equal(readFileSync(join(w.run(id).scripts, "tools/stamp.sh"), "utf8"), REMOTE_STAMP);
  assert.equal(readFileSync(join(w.run(id).scripts, "tools/check.sh"), "utf8"), REMOTE_CHECK);
  assert.equal(readFileSync(join(record.folder, "stamped.txt"), "utf8"), "remote\n");
  assert.equal(readFileSync(join(record.folder, "checked.txt"), "utf8"), "checked\n");
  assert.equal(sousRefs(w), "", "the ref sous fetched into is gone");
  assert.equal(git(w.projectDir, "rev-parse", "HEAD"), own, "the project folder stays where it was");
});

test("a run from a named branch of a remote starts at that branch's commit", async (t) => {
  const w = world(t, [{ match: "Close the work\\.$", calls: [handoff("Closed.")] }]);
  const remote = remoteAhead(w);
  write(w.projectDir, { ".sous/workflows/stamp.yaml": STAMP });
  const { client } = await server(t, w);

  const { id } = await client.runs.start({ project: w.projectDir, workflow: "stamp", from: { remote: "origin", branch: "release" } });
  const run = await client.runs.wait(id, WAIT);
  assert.equal(run.status, "done", run.reason);
  const record = w.record(id);
  assert.equal(record.startCommit, remote.release);
  assert.deepEqual(record.from, { remote: "origin", branch: "release" });
  assert.equal(git(record.folder, "rev-parse", "HEAD"), remote.release);
  assert.equal(readFileSync(join(record.folder, "release.txt"), "utf8"), "from the release branch\n");
  assert.equal(sousRefs(w), "");
});

test("a helper's scripts in a run from a remote come from the fetched commit, not from the project's", async (t) => {
  const w = world(t, [
    { match: "Start the lint\\.$", calls: [{ tool: "start", args: { name: "lint" } }] },
    { match: "No helper of yours still works", calls: [handoff("Linted.")] },
  ]);
  remoteAhead(w);
  write(w.projectDir, {
    ".sous/workflows/outer.yaml": "steps:\n  - id: work\n    prompt: Start the lint.\n",
    ".sous/workflows/lint.yaml": "name: lint\nsteps:\n  - id: lint\n    script: tools/lint.sh\n",
  });
  // sous checks that a helper's script is in the project folder before it starts the helper, so the project has its own lint.sh.
  assert.notEqual(readFileSync(join(w.projectDir, "tools/lint.sh"), "utf8"), REMOTE_LINT);
  const { client } = await server(t, w);

  const { id } = await client.runs.start({ project: w.projectDir, workflow: "outer", from: { remote: "origin" } });
  const run = await client.runs.wait(id, WAIT);
  assert.equal(run.status, "done", run.reason);
  assert.equal(repliesOf(turnOf(w, "Start the lint.").calls)[0]![0], true, JSON.stringify(turnOf(w, "Start the lint.").calls));
  assert.equal(readFileSync(join(w.run(id).scripts, "tools/lint.sh"), "utf8"), REMOTE_LINT);
  assert.equal(readFileSync(join(w.record(id).folder, "linted.txt"), "utf8"), "linted\n");
});

test("a remote that does not answer, or a branch the remote lacks, refuses the start and leaves no run", async (t) => {
  const w = world(t);
  remoteAhead(w);
  write(w.projectDir, { ".sous/workflows/stamp.yaml": STAMP });
  const { client } = await server(t, w);
  const nowhere = join(w.dir, "nowhere.git");

  await refused(client.runs.start({ project: w.projectDir, workflow: "stamp", from: { remote: nowhere } }), 409, new RegExp(`^sous could not read the default branch of the remote ${nowhere}: .+`));
  await refused(client.runs.start({ project: w.projectDir, workflow: "stamp", from: { remote: nowhere, branch: "trunk" } }), 409, new RegExp(`^sous could not fetch the branch trunk of the remote ${nowhere}: .+`));
  await refused(client.runs.start({ project: w.projectDir, workflow: "stamp", from: { remote: "origin", branch: "gone" } }), 409, "The remote origin has no branch gone.");
  assert.deepEqual(runFolders(w), []);
  assert.deepEqual(await client.runs.list(), []);
  assert.equal(sousRefs(w), "");
  assert.equal(git(w.projectDir, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length, 1, "no worktree was made");
});

test("`from` works in a worktree: `place: folder` with `from` is refused, from the body or from the workflow, and so is a `from` of the wrong shape", async (t) => {
  const w = world(t);
  remoteAhead(w);
  write(w.projectDir, { ".sous/workflows/stamp.yaml": STAMP, ".sous/workflows/here.yaml": "place: folder\nsteps:\n  - id: a\n    run: echo a\n" });
  const { client } = await server(t, w);
  const folder = "A run `from` a remote works in a worktree of its own, so it does not take `place: folder`.";

  await refused(client.runs.start({ project: w.projectDir, workflow: "stamp", place: "folder", from: { remote: "origin" } }), 400, folder);
  await refused(client.runs.start({ project: w.projectDir, workflow: "here", from: { remote: "origin" } }), 400, folder);
  const shape = "`from` must be an object with the text `remote`, and the text `branch` when it names one.";
  for (const from of ["origin", { branch: "trunk" }, { remote: "" }, { remote: "origin", branch: 7 }, { remote: "origin", branch: "" }]) {
    await refused(client.runs.start({ project: w.projectDir, workflow: "stamp", from } as never), 400, shape);
  }
  await refused(client.runs.start({ project: w.projectDir, workflow: "stamp", from: { remote: "--upload-pack=touch x" } }), 400, "The remote --upload-pack=touch x starts with -, which git would read as an option.");
  await refused(client.runs.start({ project: w.projectDir, workflow: "stamp", from: { remote: "origin", branch: "a..b" } }), 400, "a..b is not a branch name.");
  assert.deepEqual(runFolders(w), []);
  assert.equal(existsSync(join(w.projectDir, "x")), false);
});
