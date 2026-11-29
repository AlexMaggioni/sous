// The git common dir the kept-out list leaves writable: the one of the step's own checkout, found
// whatever repository the worker's environment points git at.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { ensureHome, homePaths } from "../../src/runs/home.js";
import { keepOut } from "../../src/runs/keep-out.js";
import { git, initGitRepo } from "../helpers/git.js";

const repo = (name: string) => initGitRepo(realpathSync(mkdtempSync(join(tmpdir(), `sous-keepout-${name}-`))));

it("a scratch step of a home inside a repository gets no git common dir", () => {
  const dotfiles = repo("dotfiles");
  const paths = ensureHome(homePaths(join(dotfiles, "home")));
  const cwd = join(paths.scratch, "step");
  mkdirSync(cwd);
  const { allowWrite } = keepOut(paths, cwd);
  assert.deepEqual(allowWrite, [cwd, join(paths.home, "requests")], "a scratch folder is no checkout of the step's");
});

it("a worker started with git's repository variables set, that passes its environment, still gets the step's own git common dir", () => {
  const mine = repo("mine");
  const hook = repo("hook");
  const paths = ensureHome(homePaths(join(realpathSync(mkdtempSync(join(tmpdir(), "sous-keepout-home-"))), "home")));
  const saved = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE, GIT_COMMON_DIR: process.env.GIT_COMMON_DIR };
  // A git hook runs its commands with these set to the hook's repository.
  process.env.GIT_DIR = join(hook, ".git");
  process.env.GIT_WORK_TREE = hook;
  process.env.GIT_COMMON_DIR = join(hook, ".git");
  try {
    assert.equal(git(mine, "rev-parse", "--show-toplevel"), hook, "git follows the variables");
    assert.deepEqual(keepOut(paths, mine, process.env).allowWrite.slice(2), [join(mine, ".git")]);
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

it("a worktree step gets its own git dir with the common dir, which Codex keeps read-only unless its profile names it", () => {
  const project = repo("project");
  const paths = ensureHome(homePaths(join(realpathSync(mkdtempSync(join(tmpdir(), "sous-keepout-home-"))), "home")));
  const worktree = join(paths.worktrees, "run-step");
  git(project, "worktree", "add", "-q", "-b", "sous/run-step", worktree);
  const own = git(worktree, "rev-parse", "--absolute-git-dir");
  assert.equal(own, join(project, ".git", "worktrees", "run-step"), "git keeps the worktree's own files in a folder of the common dir");
  assert.deepEqual(keepOut(paths, worktree).allowWrite.slice(2), [join(project, ".git"), own]);
  mkdirSync(join(worktree, "sub"));
  assert.deepEqual(keepOut(paths, join(worktree, "sub")).allowWrite.slice(2), [join(project, ".git"), own], "the same from a folder in the worktree");
  assert.deepEqual(keepOut(paths, project).allowWrite.slice(2), [join(project, ".git")], "a checkout that is no worktree has one git dir");
});
