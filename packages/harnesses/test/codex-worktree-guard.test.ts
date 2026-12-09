// A Codex step whose folder is a linked git worktree runs under the same permissions as a step in a
// plain folder (dynamic workflows DESIGN.md section 10). The worktree's git dir and the repository's
// common dir lie outside the folder, so Codex's sandbox keeps them read-only, and a member commits
// there through an escalated request that its reviewer judges. Three QA rounds gave such a step
// write entries in those dirs, and each time a reviewer found a way out of the sandbox: a commondir
// or hook that git outside it follows, a HEAD that names any branch, then a symlink in place of a
// file that git outside it writes. So no flag and no sandbox field may differ for a worktree. Each
// case runs one step in a folder outside git, then makes that same path a linked worktree and runs
// the step again, on the fake codex in test/fakes. live/codex-worktree-sandbox.test.ts runs what
// sous sends on the real codex.

import assert from "node:assert/strict";
import { mkdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import type { Step } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";
import { git, linkedWorktree, sentToCodex } from "./helpers/codex-worktree.js";

const ROOT = caseRoot("codex-worktree-guard");

/**
 * Runs the step at <sous home>/worktrees/w twice: first in a folder there outside git, then in a
 * linked worktree of a project at that same path. It gives what each run sent the fake, and the
 * project's path as given and real, which holds the git dir and the common dir.
 */
async function bothFolders(fields: (folder: string, home: string) => Partial<Step>) {
  const c = fakeCase(ROOT, "codex", [{ answer: "Done." }]);
  const home = join(c.dir, "sous-home");
  const folder = join(home, "worktrees", "w");
  const project = join(c.dir, "repo");
  mkdirSync(join(home, "requests"), { recursive: true });
  const run = async (name: string) => {
    const debug = join(c.dir, `${name}.log`);
    process.env.FAKE_DEBUG = debug;
    const result = await createHarness("codex", c.options).run(c.step({ prompt: "Fix the sign and commit it.", cwd: folder, ...fields(folder, home) }));
    assert.equal(result.text, "Done.", name);
    return sentToCodex(debug);
  };
  mkdirSync(folder, { recursive: true });
  assert.throws(() => git(folder, "rev-parse", "--git-dir"), "the plain folder is outside git");
  const plain = await run("plain");
  rmSync(folder, { recursive: true });
  const { gitDir, common } = linkedWorktree(project, folder);
  assert.notEqual(gitDir, common, "the folder is a linked worktree");
  const worktree = await run("worktree");
  return { plain, worktree, project: [project, realpathSync(project)] };
}

/** Asserts that the worktree's run sent what the plain folder's run sent, and named nothing in the project. */
function assertSame({ plain, worktree, project }: Awaited<ReturnType<typeof bothFolders>>) {
  assert.ok(plain.some((sent) => "method" in sent && sent.method === "turn/start"), "the plain run sent a turn");
  assert.deepEqual(worktree, plain);
  for (const path of project) assert.ok(!JSON.stringify(worktree).includes(path), `the worktree's run names ${path}`);
}

describe("a Codex step in a linked git worktree gets the permissions of a step in a plain folder", () => {
  for (const mode of [undefined, "workspace-write", "agent"]) {
    test(`${mode ?? "no mode"}, with no sandbox: the same argv, thread and turn`, async () => {
      assertSame(await bothFolders(() => (mode ? { mode } : {})));
    });

    test(`${mode ?? "no mode"}, with a sandbox: the same profile flags, thread and turn`, async () => {
      const sandbox = (folder: string, home: string) => ({ denyWrite: [join(home, "runs"), join(home, "records"), join(home, "*.json")], allowWrite: [folder, join(home, "requests")] });
      assertSame(await bothFolders((folder, home) => ({ ...(mode ? { mode } : {}), sandbox: sandbox(folder, home) })));
    });
  }
});
