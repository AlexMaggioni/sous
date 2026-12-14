// The guards of a run's start that the review of ticket 2 asked for. Two attached files whose names
// differ only by case or by Unicode form would be one file on a file system that ignores case, so
// the start refuses them. A name longer than 255 bytes is more than a file system takes. A remote's
// default branch is checked as a named branch is, and git gets a time limit, so a remote that never
// answers ends in a sentence and leaves no git behind.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SousError } from "@sous-run/sdk";
import { Problem } from "../src/errors.js";
import { fetchStart } from "../src/remote.js";
import { write } from "./helpers/files.js";
import { server } from "./helpers/server.js";
import { git, world, type World } from "./helpers/world.js";

/** Asserts that `call` fails with this status and this sentence. */
async function refused(call: Promise<unknown>, status: number, error: string): Promise<void> {
  await assert.rejects(call, (thrown: unknown) => {
    assert.ok(thrown instanceof SousError, String(thrown));
    assert.equal(thrown.status, status);
    assert.equal(thrown.message, error);
    return true;
  });
}

/** The run folders of the home. */
const runFolders = (w: World) => (existsSync(w.home.runs) ? readdirSync(w.home.runs) : []);

/** The worktrees of the project's repository, the project folder included. */
const worktrees = (w: World) => git(w.projectDir, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length;

/** True once process `pid` is gone, polling for up to 30 seconds while the system reaps it. */
async function gone(pid: number): Promise<boolean> {
  for (let tries = 0; tries < 600; tries++) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((done) => setTimeout(done, 50));
  }
  return false;
}

test("two attached files whose names differ only by case or by Unicode form are refused, and start no run", async (t) => {
  const w = world(t);
  const { client } = await server(t, w);
  const start = (names: string[]) => client.runs.start({ project: w.projectDir, prompt: "Fix the bug.", files: names.map((name, i) => ({ name, text: `file ${i}` })) });
  const clash = (a: string, b: string) => `The attached files ${JSON.stringify(a)} and ${JSON.stringify(b)} differ only by case or by Unicode form, and a file system that ignores case keeps one of them.`;
  await refused(start(["Notes.md", "notes.md"]), 400, clash("Notes.md", "notes.md"));
  const composed = "café.md";
  const decomposed = "café.md";
  await refused(start([composed, decomposed]), 400, clash(composed, decomposed));
  assert.deepEqual(runFolders(w), []);
  assert.equal(worktrees(w), 1, "no worktree was made");
});

test("an attached file name over 255 bytes is refused and starts no run, and a name of 255 bytes is kept", async (t) => {
  const w = world(t);
  const { client } = await server(t, w);
  const start = (name: string) => client.runs.start({ project: w.projectDir, prompt: "Fix the bug.", files: [{ name, text: "x" }] });
  // 128 letters of two bytes each.
  const long = "é".repeat(128);
  assert.equal(Buffer.byteLength(long), 256);
  await refused(start(long), 400, `The attached file name ${JSON.stringify(long)} is longer than 255 bytes, which a file system does not take.`);
  await refused(start("a".repeat(300)), 400, `The attached file name ${JSON.stringify("a".repeat(300))} is longer than 255 bytes, which a file system does not take.`);
  assert.deepEqual(runFolders(w), []);
  assert.equal(worktrees(w), 1, "no worktree was made");

  const most = "b".repeat(255);
  const { id } = await start(most);
  assert.equal(readFileSync(join(w.run(id).dir, "attached", most), "utf8"), "x");
});

test("a remote whose default branch git would read as an option refuses the start, and leaves no run and no ref", async (t) => {
  const w = world(t);
  write(w.projectDir, { ".sous/workflows/one.yaml": "steps:\n  - id: one\n    run: echo one\n" });
  const bare = join(w.dir, "remote.git");
  git(w.dir, "init", "--quiet", "--bare", bare);
  git(w.projectDir, "push", "--quiet", bare, "main:main");
  git(bare, "update-ref", "refs/heads/-x", "refs/heads/main");
  git(bare, "symbolic-ref", "HEAD", "refs/heads/-x");
  const { client } = await server(t, w);
  await refused(
    client.runs.start({ project: w.projectDir, workflow: "one", from: { remote: bare } }),
    409,
    `The remote ${bare} names the default branch -x, which is not a branch name sous takes. Name the branch, as ${bare}/<branch>.`,
  );
  assert.deepEqual(runFolders(w), []);
  assert.equal(git(w.projectDir, "for-each-ref", "--format=%(refname)", "refs/sous/"), "");
  assert.equal(worktrees(w), 1, "no worktree was made");
});

test("a remote that does not answer in time is a Problem with a sentence, and its git and the command git started are killed", async (t) => {
  const w = world(t);
  // A remote whose transport writes its process id, then sleeps far past the limit. ext:: runs a
  // command as the remote, and the project's own config allows it, never the person's. The limit
  // of 5 seconds leaves a loaded machine time to start the command before git is killed, and the
  // sleep of 300 seconds is far past the bound that shows the limit, not the sleep, ended a call.
  const LIMIT = 5_000;
  const pids = join(w.dir, "pids");
  write(w.dir, { "hang.sh": `echo $$ >> ${pids}\nexec sleep 300\n` });
  git(w.projectDir, "config", "protocol.ext.allow", "always");
  const remote = `ext::sh ${join(w.dir, "hang.sh").replaceAll(" ", "% ")}`;
  const late = (call: Promise<unknown>) =>
    assert.rejects(call, (thrown: unknown) => {
      assert.ok(thrown instanceof Problem, String(thrown));
      assert.equal(thrown.message, `The remote ${remote} did not answer within 5 seconds.`);
      return true;
    });

  const began = Date.now();
  await late(fetchStart(w.projectDir, remote, undefined, "r-late1", LIMIT));
  await late(fetchStart(w.projectDir, remote, "main", "r-late2", LIMIT));
  const took = Date.now() - began;
  assert.ok(took >= 2 * LIMIT - 100, `each call waited for its limit, and both took ${took} ms`);
  assert.ok(took < 120_000, `the limit ended both calls, long before the remote's sleep, in ${took} ms`);

  const started = readFileSync(pids, "utf8").trim().split("\n").map(Number);
  assert.equal(started.length, 2, "each call started the remote's command");
  for (const pid of started) assert.ok(await gone(pid), `the remote's command ${pid} was killed`);
  assert.equal(git(w.projectDir, "for-each-ref", "--format=%(refname)", "refs/sous/"), "");
});
