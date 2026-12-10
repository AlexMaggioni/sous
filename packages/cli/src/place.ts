// Where a run's members work. In a git repository, a new worktree on the branch sous/<run>, in
// <home>/worktrees/<run>, made from HEAD. It stays when the run ends, until sous discard. Outside a
// repository, or with `place: folder`, the project folder itself.
//
// A new worktree lacks the files git ignores. `copy:` in the workflow and in the project's
// .sous/config.json lists those to copy from the project into it.
//
// A member with `place: worktree` gets a worktree of its own on the branch sous/<run>-<member>,
// made from the HEAD of the run's folder at its first turn.
//
// The notes file, .sous/notes.md in the run's folder, is where the members write their decisions
// and assumptions. A .sous/.gitignore next to it keeps it out of the agents' commits.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { readCopy } from "./workflow.js";

export interface Place {
  folder: string;
  place: "worktree" | "folder";
  branch?: string;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** The repository's top folder, or undefined when the folder is in none. */
export function topOf(dir: string): string | undefined {
  try {
    return git(dir, "rev-parse", "--show-toplevel");
  } catch {
    return undefined;
  }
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
 * Where the folder is in git: whether in a linked worktree, which keeps its git data in the main
 * checkout's .git, so git gives it a git dir apart from the common dir, or in a main checkout, and
 * the branch HEAD names, none on a detached HEAD. Undefined for a folder in no repository.
 */
export function gitPlace(dir: string): { linked: boolean; branch?: string } | undefined {
  let dirs: string[];
  try {
    dirs = git(dir, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir").split("\n");
  } catch {
    return undefined;
  }
  const linked = dirs[0] !== dirs[1];
  try {
    // symbolic-ref fails on a detached HEAD, which names no branch.
    const branch = git(dir, "symbolic-ref", "--quiet", "--short", "HEAD");
    return branch ? { linked, branch } : { linked };
  } catch {
    return { linked };
  }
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
 * in <worktree>/app. A repository with no commit has no HEAD to branch from, which throws.
 */
export function makePlace(id: string, projectDir: string, worktrees: string, wanted: "worktree" | "folder"): Place {
  const top = wanted === "worktree" ? topOf(projectDir) : undefined;
  if (top === undefined) return { folder: projectDir, place: "folder" };
  const branch = `sous/${id}`;
  const dir = join(worktrees, id);
  try {
    git(top, "worktree", "add", "--quiet", "-b", branch, dir, "HEAD");
  } catch (error) {
    const said = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    throw new Error(`Could not make the run's worktree in ${dir}: ${said}`);
  }
  return { folder: join(dir, relative(top, projectDir)), place: "worktree", branch };
}

/** The name of a member's own worktree and of its branch after sous/: the run's id and the member's name. */
export const memberPlaceId = (runId: string, member: string): string => `${runId}-${member.replace(/[^A-Za-z0-9_-]/g, "-")}`;

/** The notes file of a run that works in `folder`. */
export const notesPath = (folder: string): string => join(folder, ".sous", "notes.md");

/**
 * Makes the notes file empty, when the folder has none. A .sous/.gitignore that names the notes
 * file and itself keeps both out of a `git add -A`, and changes no setting of the repository. A
 * .sous/.gitignore the project has already stays as it is.
 */
export function createNotes(folder: string): void {
  const file = notesPath(folder);
  mkdirSync(dirname(file), { recursive: true });
  const ignore = join(dirname(file), ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "notes.md\n.gitignore\n");
  if (!existsSync(file)) writeFileSync(file, "");
}

/** The `copy` list of the project's .sous/config.json, or none. A file that is wrong throws, naming it. */
export function projectCopy(projectDir: string): string[] {
  const file = join(projectDir, ".sous", "config.json");
  if (!existsSync(file)) return [];
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} is not JSON: ${(error as Error).message}`);
  }
  const problems: string[] = [];
  const copy = readCopy(`\`copy\` in ${file}`, (data as { copy?: unknown } | null)?.copy, problems);
  if (problems.length) throw new Error(problems.join("\n"));
  return copy;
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

/** What the notes file says, or "" when it is gone. */
export function readNotes(folder: string): string {
  const file = notesPath(folder);
  return existsSync(file) ? readFileSync(file, "utf8") : "";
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
