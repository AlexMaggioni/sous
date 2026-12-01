import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { gcWorktrees, runPlaces, type Worktree } from "../src/places/places.js";
import { ensureHome, homePaths, type HomePaths } from "../src/runs/home.js";
import { git, initGitRepo } from "./helpers/git.js";

// A worktree's close moves its folder aside to <folder>.closing-<pid> and deletes it there, so a
// kill leaves the folder whole or gone. A worktree the person locked stays as it is, and the close
// says why. gc deletes a folder set aside whose close was cut off, and keeps one a live close is
// still deleting.

function world(t: TestContext): { home: HomePaths; repo: string } {
  const home = ensureHome(homePaths(mkdtempSync(join(tmpdir(), "sous-close-aside-home-"))));
  const repo = initGitRepo(mkdtempSync(join(tmpdir(), "sous-close-aside-repo-")));
  t.after(() => {
    rmSync(repo, { recursive: true, force: true });
    rmSync(home.home, { recursive: true, force: true });
  });
  return { home, repo };
}

const places = (home: HomePaths) => runPlaces(home, { nested: () => {}, stepWorktree: () => {} });

describe("the close of a worktree the person locked", () => {
  it("keeps the folder, its ignored files and the branch, and says the worktree is locked", (t) => {
    const { home, repo } = world(t);
    writeFileSync(join(repo, ".git", "info", "exclude"), ".env\n");
    const made = places(home).sessionPlace(repo, { runId: "run-9", label: "implementer" });
    assert.ok("tree" in made, JSON.stringify(made));
    const tree: Worktree = made.tree;
    writeFileSync(join(tree.dir, ".env"), "TOKEN=kept\n");
    git(repo, "worktree", "lock", "--reason", "mine", tree.dir);

    const closed = places(home).closePlace(repo, tree, "implementer");
    assert.ok("reason" in closed, `the close says why the worktree stays: ${JSON.stringify(closed)}`);
    assert.match(closed.reason, /locked/);
    assert.ok(existsSync(join(tree.dir, "file.txt")), "the folder stays");
    assert.ok(existsSync(join(tree.dir, ".env")), "its ignored file stays");
    assert.notEqual(git(repo, "branch", "--list", tree.branch), "", "the branch stays");
    assert.match(git(repo, "worktree", "list", "--porcelain"), /locked mine/);
  });
});

describe("gc of a folder a close set aside", () => {
  /** A pid that ran and ended. */
  const deadPid = () => spawnSync("true").pid!;

  function aside(home: HomePaths, name: string): string {
    const dir = join(home.worktrees, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "file.txt"), "half deleted\n");
    return dir;
  }

  it("deletes one whose close was cut off, and keeps one a live close is deleting", (t) => {
    const { home } = world(t);
    const cut = aside(home, `run-9-nested1.closing-${deadPid()}`);
    const live = aside(home, `run-9-nested2.closing-${process.pid}`);

    const result = gcWorktrees(home, [], { busy: new Set() });
    assert.deepEqual(result.removed, [{ dir: cut, branch: "", reason: "set aside by a close that was cut off" }]);
    assert.deepEqual(result.kept, [{ dir: live, branch: "", reason: "a close is deleting it" }]);
    assert.equal(existsSync(cut), false, "the folder a cut-off close left is gone");
    assert.ok(existsSync(live), "the folder a live close is deleting stays for it");
  });

  it("deletes nothing in a dry run", (t) => {
    const { home } = world(t);
    const cut = aside(home, `run-9-nested1.closing-${deadPid()}`);
    const result = gcWorktrees(home, [], { dryRun: true, busy: new Set() });
    assert.deepEqual(result.removed, [{ dir: cut, branch: "", reason: "set aside by a close that was cut off" }]);
    assert.ok(existsSync(cut));
  });
});
