// Where a run's steps work (design 6.9). In a git repository, a new worktree on the branch
// sous/<run>, in <home>/worktrees/<run>, made from HEAD, or from the commit sous fetched for a run
// `from` a remote. It stays when the run ends, until sous discard. Outside a repository, or with
// `place: folder`, the project folder itself. sous never commits, merges or pushes.
//
// A new worktree lacks the files git ignores. The run's `copy` list names those to copy from the
// project into it.
//
// The notes file, .sous/notes.md in the run's folder, is where the agents write their decisions
// and assumptions. A .sous/.gitignore next to it keeps it, the saved files in out/ and itself out
// of the agents' commits.
//
// Carried from sous 0.2.0's packages/cli/src/place.ts, without the member worktrees and the project's copy
// list, which the files ticket reads.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

/** Where a run works. */
export interface Place {
  folder: string;
  place: "worktree" | "folder";
  branch?: string;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** The repository's top folder, or undefined when the folder is in none. */
function topOf(dir: string): string | undefined {
  try {
    return git(dir, "rev-parse", "--show-toplevel");
  } catch {
    return undefined;
  }
}

/**
 * The path of the folder `dir` from the repository's top folder `top`, as topOf gives it. git prints
 * the top folder as its real path, in the disk's case, so both are compared by their real paths in
 * the disk's case: a home or a project reached through a symlink, or typed in another case on a
 * disk that ignores case, still gives the subfolder, or none (decision 124).
 */
const fromTop = (top: string, dir: string): string => relative(realpathSync.native(top), realpathSync.native(dir));

/** True when the folder is in a git repository, with a commit or not. */
export function inRepository(dir: string): boolean {
  return topOf(dir) !== undefined;
}

/** True when the folder is in a git repository with a commit, so a worktree can branch from its HEAD. */
export function hasCommit(dir: string): boolean {
  try {
    git(dir, "rev-parse", "--verify", "--quiet", "HEAD");
    return true;
  } catch {
    return false;
  }
}

/**
 * True when the folder's repository has changes that are not committed, untracked files too, other
 * than the paths `leaveOut` names from the folder. git reads each path literally, as copyInto does,
 * so a name like conf[dev].json leaves out no other file (decision 123). False outside a repository.
 */
export function hasChanges(dir: string, leaveOut: string[] = []): boolean {
  // ":/" keeps the whole repository in view once the paths to leave out narrow it.
  const paths = leaveOut.length ? ["--", ":/", ...leaveOut.map((path) => `:(exclude,literal)${path}`)] : [];
  try {
    return git(dir, "status", "--porcelain", ...paths) !== "";
  } catch {
    return false;
  }
}

/**
 * Where the folder is in git: whether in a linked worktree, which keeps its git data in the main
 * checkout's .git, so git gives it a git dir apart from the common dir, or in a main checkout, and
 * the branch HEAD names, none on a detached HEAD. Undefined for a folder in no repository.
 */
function gitPlace(dir: string): { linked: boolean; branch?: string } | undefined {
  let dirs: string[];
  try {
    dirs = git(dir, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir").split("\n");
  } catch {
    return undefined;
  }
  const linked = dirs[0] !== dirs[1];
  // It prints nothing on a detached HEAD, which names no branch.
  const branch = git(dir, "branch", "--show-current");
  return branch ? { linked, branch } : { linked };
}

/** The folder exists, as a folder. */
export function isFolder(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Makes the run's place. A worktree keeps the project's subfolder: a run started in <repo>/app works
 * in <worktree>/app. A folder in no repository works in place. A repository with no commit has no
 * HEAD to branch from, which throws. A run `from` a remote gives the commit sous fetched as
 * `commit`, and its worktree branches from that commit, not from HEAD.
 */
export function makePlace(id: string, projectDir: string, worktrees: string, wanted: "worktree" | "folder", commit = "HEAD"): Place {
  const top = wanted === "worktree" ? topOf(projectDir) : undefined;
  if (top === undefined) return { folder: projectDir, place: "folder" };
  const branch = `sous/${id}`;
  const dir = join(worktrees, id);
  try {
    git(top, "worktree", "add", "--quiet", "-b", branch, dir, commit);
  } catch (error) {
    const said = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    throw new Error(`Could not make the run's worktree in ${dir}: ${said}`);
  }
  return { folder: join(dir, fromTop(top, projectDir)), place: "worktree", branch };
}

/** True when the repository of the folder `dir` has the branch `branch`. */
export function hasBranch(dir: string, branch: string): boolean {
  try {
    git(dir, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`);
    return true;
  } catch {
    return false;
  }
}

/** The folders of the worktrees of the repository at `top` that have `branch` checked out and still exist. */
function checkouts(top: string, branch: string): string[] {
  const found: string[] = [];
  let folder: string | undefined;
  for (const line of git(top, "worktree", "list", "--porcelain").split("\n")) {
    if (line.startsWith("worktree ")) folder = line.slice("worktree ".length);
    else if (line === `branch refs/heads/${branch}` && folder !== undefined && isFolder(folder)) found.push(folder);
  }
  return found;
}

/**
 * Makes the worktree `id` on the new branch sous/<id>, from the last commit of `from`, as makePlace
 * does. git makes the branch first, and refuses a branch that exists, so a branch made a moment
 * before, which the run did not make, stops the make. It then gives undefined and makes nothing,
 * since that branch holds its name (decision 124). Outside a repository it gives the folder `from`.
 */
export function newWorktree(id: string, from: string, worktrees: string): Place | undefined {
  const top = topOf(from);
  if (top === undefined) return { folder: from, place: "folder" };
  const branch = `sous/${id}`;
  const dir = join(worktrees, id);
  try {
    git(top, "branch", branch, "HEAD");
  } catch (error) {
    if (hasBranch(top, branch)) return undefined;
    const said = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    throw new Error(`Could not make the run's worktree in ${dir}: ${said}`);
  }
  try {
    git(top, "worktree", "add", "--quiet", dir, branch);
  } catch (error) {
    const said = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    throw new Error(`Could not make the run's worktree in ${dir}: ${said}`);
  }
  return { folder: join(dir, fromTop(top, from)), place: "worktree", branch };
}

/**
 * Takes up what a worker killed while it made the worktree `id` left (decision 122): the folder,
 * already a worktree on the branch sous/<id>, or that branch with no folder, which gets its folder
 * again. With no such branch, it makes the worktree as newWorktree does, and gives undefined as it
 * does. A branch that another worktree has checked out, such as the person's own, fails as a plain
 * `git worktree add` does.
 */
export function takeWorktree(id: string, from: string, worktrees: string): Place | undefined {
  const top = topOf(from);
  const branch = `sous/${id}`;
  const dir = join(worktrees, id);
  if (top === undefined || !hasBranch(top, branch)) return newWorktree(id, from, worktrees);
  const place: Place = { folder: join(dir, fromTop(top, from)), place: "worktree", branch };
  if (gitPlace(dir)?.branch === branch) return place;
  const [other] = checkouts(top, branch);
  if (other !== undefined) throw new Error(`Could not make the run's worktree in ${dir}: the branch ${branch} is checked out in ${other}.`);
  try {
    // git still lists the worktree whose folder is gone, which --force allows.
    git(top, "worktree", "add", "--quiet", "--force", dir, branch);
  } catch (error) {
    const said = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    throw new Error(`Could not make the run's worktree in ${dir}: ${said}`);
  }
  return place;
}

/** The notes file of a run that works in `folder`. */
export const notesPath = (folder: string): string => join(folder, ".sous", "notes.md");

/**
 * Makes the notes file empty, when the folder has none. A .sous/.gitignore that names the notes
 * file, the saved files and itself keeps them out of a `git add -A`, and changes no setting of the
 * repository. A .sous/.gitignore the project has already stays as it is.
 */
export function createNotes(folder: string): void {
  const file = notesPath(folder);
  mkdirSync(dirname(file), { recursive: true });
  const ignore = join(dirname(file), ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "notes.md\nout/\n.gitignore\n");
  if (!existsSync(file)) writeFileSync(file, "");
}

/** Copies each path, a file or a folder, from the project into the run's folder. Gives the paths the project lacks. */
export function copyInto(projectDir: string, folder: string, paths: string[]): string[] {
  const missing: string[] = [];
  for (const path of new Set(paths)) {
    const from = join(projectDir, path);
    if (!existsSync(from)) {
      missing.push(path);
      continue;
    }
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    cpSync(from, join(folder, path), { recursive: true });
  }
  return missing;
}

/** Deletes the run's worktree and its branch. A worktree or a branch that is gone already is fine. */
export function removePlace(projectDir: string, worktrees: string, id: string, branch: string | undefined): void {
  const top = topOf(projectDir);
  if (top === undefined) return;
  try {
    if (existsSync(join(worktrees, id))) git(top, "worktree", "remove", "--force", join(worktrees, id));
    git(top, "worktree", "prune");
    if (branch && git(top, "branch", "--list", branch)) git(top, "branch", "-D", branch);
  } catch (error) {
    const said = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    throw new Error(`Could not delete the run's worktree ${join(worktrees, id)} or its branch: ${said}`);
  }
}
