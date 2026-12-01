// A run's worktree closes before its worker counts as gone. The worker closes the run's worktrees
// at the run's end, and `sous run --wait`, `sous log` and `sous discard` each take a gone worker as
// a run that is over. Here git takes a second to remove a worktree, as it can on a busy machine,
// so a wait that ends before the close finds the folder and the branch still there.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { fakeWorld } from "./helpers/fake-world.js";

/** A folder with a `git` that waits a second before `git worktree remove`, then runs the real git. */
function slowGit(dir: string): string {
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const bin = join(dir, "slow-git");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), `#!/bin/sh\nif [ "$1" = worktree ] && [ "$2" = remove ]; then sleep 1; fi\nexec ${JSON.stringify(real)} "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  return bin;
}

it("sous run --wait returns once the run's worktree and its unchanged branch are gone, and the log says so", async (t) => {
  const world = fakeWorld(t);
  world.workflow("job", "export const meta = { name: 'job', description: 'Changes no file' }\nreturn 'done'");
  const env = { PATH: `${slowGit(world.dir)}:${process.env.PATH ?? ""}` };

  const run = await world.sousWith({ env }, "run", "job", "--wait", "--json");

  assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
  const [record] = listRecords(world.paths);
  assert.ok(record?.worktree, "the run worked in a worktree");
  assert.equal(existsSync(record.worktree), false, "the run's worktree is gone");
  assert.equal(world.git("branch", "--list", "sous/*", "--format=%(refname:short)"), "", "the run's unchanged branch is gone");
  const log = await world.sousWith({ env }, "log", record.runId);
  assert.match(log.stdout, new RegExp(`removed +${record.worktree.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} and sous/${record.runId}`));
});
