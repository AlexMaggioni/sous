// Where a run's members work. In a git repository, a new worktree on the branch sous2/<run>, in
// <home>/worktrees/<run>, made from HEAD. It stays when the run ends. Outside a repository, or with
// `place: folder`, the project folder itself.

import { execFileSync } from "node:child_process";
import { join, relative } from "node:path";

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
 * Makes the run's place. A worktree keeps the project's subfolder: a run started in <repo>/app works
 * in <worktree>/app. A repository with no commit has no HEAD to branch from, which throws.
 */
export function makePlace(id: string, projectDir: string, worktrees: string, wanted: "worktree" | "folder"): Place {
  const top = wanted === "worktree" ? topOf(projectDir) : undefined;
  if (top === undefined) return { folder: projectDir, place: "folder" };
  const branch = `sous2/${id}`;
  const dir = join(worktrees, id);
  try {
    git(top, "worktree", "add", "--quiet", "-b", branch, dir, "HEAD");
  } catch (error) {
    const said = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    throw new Error(`Could not make the run's worktree in ${dir}: ${said}`);
  }
  return { folder: join(dir, relative(top, projectDir)), place: "worktree", branch };
}
