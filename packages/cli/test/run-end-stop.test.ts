// A stop that comes while a run's worker closes its worktrees does no harm. The run is over by
// then, so the worker goes on and closes the worktree and its branch, and logs it. Here git holds
// its removal of the worktree until the stop has its answer.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { loadRecord } from "@sous-run/engine";
import { fakeWorld } from "./helpers/fake-world.js";

/** A folder with a `git` that, before `git worktree remove`, writes the file `mark` and waits until
 *  the file `go` exists, for 60 seconds at most, then runs the real git. */
function slowGit(dir: string, mark: string, go: string): string {
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const bin = join(dir, "slow-git");
  mkdirSync(bin);
  const held = `n=0; while [ ! -e ${JSON.stringify(go)} ] && [ $n -lt 1200 ]; do sleep 0.05; n=$((n+1)); done`;
  const wait = `if [ "$1" = worktree ] && [ "$2" = remove ]; then : > ${JSON.stringify(mark)}; ${held}; fi`;
  writeFileSync(join(bin, "git"), `#!/bin/sh\n${wait}\nexec ${JSON.stringify(real)} "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  return bin;
}

/** Wait until `file` exists, for 60 seconds at most. */
async function waitFor(file: string): Promise<void> {
  for (const end = Date.now() + 60_000; !existsSync(file); ) {
    if (Date.now() > end) assert.fail(`${file} never appeared`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

it("a sous stop while the run's worktree closes leaves the worker to remove the worktree and its unchanged branch", async (t) => {
  const world = fakeWorld(t);
  world.workflow("job", "export const meta = { name: 'job', description: 'Changes no file' }\nreturn 'done'");
  const [mark, go] = [join(world.dir, "removing"), join(world.dir, "go")];
  const env = { PATH: `${slowGit(world.dir, mark, go)}:${process.env.PATH ?? ""}` };

  const started = await world.sousWith({ env }, "run", "job", "--json");
  assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
  const { runId } = JSON.parse(started.stdout) as { runId: string };
  const worktree = loadRecord(world.paths, runId)?.worktree;
  assert.ok(worktree, "the run works in a worktree");
  await waitFor(mark);
  const stopped = await world.sousWith({ env }, "stop", runId, "--json");
  assert.equal((JSON.parse(stopped.stdout) as { outcome?: string }).outcome, "stopping", "the stop reached the worker while it closed the worktree");
  writeFileSync(go, "");
  await world.sousWith({ env }, "wait", runId, "--json");

  assert.equal(existsSync(worktree), false, "the run's worktree is gone");
  assert.equal(world.git("branch", "--list", "sous/*", "--format=%(refname:short)"), "", "the run's unchanged branch is gone");
  const log = await world.sousWith({ env }, "log", runId);
  assert.ok(log.stdout.includes(`removed    ${worktree} and sous/${runId}, which changed no file`), log.stdout);
});
