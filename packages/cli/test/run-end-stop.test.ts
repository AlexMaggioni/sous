// A stop that comes after a run's steps end does no harm. The run is over by then, so the worker
// goes on, closes the worktree and its branch, and logs it.
//
// The record still says the worker listens in two windows after the steps end, so a stop sends
// SIGTERM in each. One is the close of the requests folder: the worker waits there for each request
// in flight. Here the run's one step leaves a `sous run child` going through the requests folder,
// and git holds that command's `git worktree add` until the stop has its answer. The other is the
// close of the run's worktrees: sous moves the worktree's folder aside, and git holds its prune of
// the folder that is gone until the stop has its answer.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { loadRecord } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { cliFile } from "../src/cli.js";
import { fakeWorld } from "./helpers/fake-world.js";

/** A folder with a `git` that, before `git worktree <command>`, writes the file `mark` and waits
 *  until the file `go` exists, for 60 seconds at most, then runs the real git. With `armed` it holds
 *  the command only once the file `armed` exists. */
function slowGit(dir: string, command: "add" | "prune", mark: string, go: string, armed?: string): string {
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const bin = join(dir, "slow-git");
  mkdirSync(bin);
  const held = `n=0; while [ ! -e ${JSON.stringify(go)} ] && [ $n -lt 1200 ]; do sleep 0.05; n=$((n+1)); done`;
  const when = `${armed ? `[ -e ${JSON.stringify(armed)} ] && ` : ""}[ "$1" = worktree ] && [ "$2" = ${command} ]`;
  const wait = `if ${when}; then : > ${JSON.stringify(mark)}; ${held}; fi`;
  writeFileSync(join(bin, "git"), `#!/bin/sh\n${wait}\nexec ${JSON.stringify(real)} "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  return bin;
}

/** Wait until `ok()`, for 60 seconds at most. */
async function until(what: string, ok: () => boolean): Promise<void> {
  for (const end = Date.now() + 60_000; !ok(); ) {
    if (Date.now() > end) assert.fail(`${what} never happened`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const quote = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

it("a sous stop while the worker waits for a request in flight at the run's end leaves the worker to remove the worktree and its unchanged branch", async (t) => {
  const world = fakeWorld(t);
  const [armed, mark, go] = [join(world.dir, "armed"), join(world.dir, "held"), join(world.dir, "go")];
  t.after(() => writeFileSync(go, ""));
  const env = { PATH: `${slowGit(world.dir, "add", mark, go, armed)}:${process.env.PATH ?? ""}` };
  // The step starts the command in the background, and answers once git holds it, so the request
  // is in flight when the step ends.
  const child = [process.execPath, cliFile(), "run", "child", "--json", "--project", world.projectDir].map(quote).join(" ");
  const out = quote(join(world.dir, "child.out"));
  const held = `n=0; while [ ! -e ${quote(mark)} ] && [ $n -lt 1200 ]; do sleep 0.05; n=$((n+1)); done`;
  world.rules([{ match: "^Start the child", run: `: > ${quote(armed)}; (${child} > ${out} 2>&1) < /dev/null > /dev/null 2>&1 & ${held}`, answer: "Started." }]);
  world.workflow("job", "export const meta = { name: 'job', description: 'Changes no file' }\nreturn await agent('Start the child run.', { label: 'starter' })");
  world.workflow("child", "export const meta = { name: 'child', description: 'Does nothing' }\nreturn 'done'");
  const approved = await world.sousWith({ env }, "workflows", "approve", "child", "--by", "person", "--json");
  assert.equal(approved.code, 0, `${approved.stdout}\n${approved.stderr}`);

  const started = await world.sousWith({ env }, "run", "job", "--json");
  assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
  const { runId } = JSON.parse(started.stdout) as { runId: string };
  const worktree = loadRecord(world.paths, runId)?.worktree;
  assert.ok(worktree, "the run works in a worktree");
  await until("the step's sous run to be held in git", () => existsSync(mark));
  await until("the run's steps to end", () => readState(world.paths, runId)?.status === "completed");
  const stopped = await world.sousWith({ env }, "stop", runId, "--json");
  assert.equal((JSON.parse(stopped.stdout) as { outcome?: string }).outcome, "stopping", `the stop reached the worker:\n${stopped.stdout}`);
  // A signal reaches a process on a later turn of its loop. The request is still in flight.
  await new Promise((r) => setTimeout(r, 300));
  writeFileSync(go, "");
  await world.sousWith({ env }, "wait", runId, "--json");

  assert.equal(existsSync(worktree), false, "the run's worktree is gone");
  assert.equal(world.git("branch", "--list", `sous/${runId}`, "--format=%(refname:short)"), "", "the run's unchanged branch is gone");
  const log = await world.sousWith({ env }, "log", runId);
  assert.ok(log.stdout.includes(`removed    ${worktree} and sous/${runId}, which changed no file`), log.stdout);
  // The worker took no stop, so the signal came once its steps' stop handler had let go.
  assert.doesNotMatch(log.stdout, /^\d\d:\d\d:\d\d stopping$/m, log.stdout);
});

it("a sous stop while the run's worktree closes leaves the worker to remove the worktree and its unchanged branch", async (t) => {
  const world = fakeWorld(t);
  world.workflow("job", "export const meta = { name: 'job', description: 'Changes no file' }\nreturn 'done'");
  const [mark, go] = [join(world.dir, "pruning"), join(world.dir, "go")];
  t.after(() => writeFileSync(go, ""));
  const env = { PATH: `${slowGit(world.dir, "prune", mark, go)}:${process.env.PATH ?? ""}` };

  const started = await world.sousWith({ env }, "run", "job", "--json");
  assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
  const { runId } = JSON.parse(started.stdout) as { runId: string };
  const worktree = loadRecord(world.paths, runId)?.worktree;
  assert.ok(worktree, "the run works in a worktree");
  await until("git's prune of the run's worktree to be held", () => existsSync(mark));
  assert.equal(existsSync(worktree), false, "the worktree's folder moved aside before the prune, so the stop arrived inside the close");
  const stopped = await world.sousWith({ env }, "stop", runId, "--json");
  assert.equal((JSON.parse(stopped.stdout) as { outcome?: string }).outcome, "stopping", `the stop reached the worker while it closed the worktree:\n${stopped.stdout}`);
  writeFileSync(go, "");
  await world.sousWith({ env }, "wait", runId, "--json");

  assert.equal(existsSync(worktree), false, "the run's worktree is gone");
  assert.equal(world.git("branch", "--list", "sous/*", "--format=%(refname:short)"), "", "the run's unchanged branch is gone");
  const log = await world.sousWith({ env }, "log", runId);
  assert.ok(log.stdout.includes(`removed    ${worktree} and sous/${runId}, which changed no file`), log.stdout);
});
