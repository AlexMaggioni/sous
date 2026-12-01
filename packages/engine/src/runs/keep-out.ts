// What a step's program may not write in the sous home, and what it must still write. The
// program's sandbox takes both lists (DESIGN.md "What a grant does not stop"). The test in
// test/runs/keep-out.test.ts compares the list with every folder and file sous writes in its home,
// so a new one fails it until the list names it.

import { execFileSync } from "node:child_process";
import { readdirSync, readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { homePaths, type HomePaths } from "./home.js";
import { runFolders } from "./store.js";
import { homeSources } from "./triggers/source.js";
import { triggerFolders } from "./triggers/store.js";

/** The paths a step's program must not write, and the paths it must write beyond its own roots. */
export interface KeepOut {
  denyWrite: string[];
  allowWrite: string[];
}

/** The files at the top of the home: the JSON files, the logs of lines, the secrets, the service's
 *  pid, the temporary files a JSON write renames into place, and the write probe. */
const FILES = ["*.json", "*.jsonl", "*.env", "*.pid", "*.tmp", ".write-check-*"];

/**
 * The kept-out list for a step working in `cwd`, all absolute and real: a program's sandbox
 * compares a path after it follows the links in it. denyWrite holds sous's data folders, the
 * home's sources, and patterns for the files at the top of its home. A data folder or a top-level
 * file that is a link keeps its name on the list and adds its target, unless the target is a path
 * of allowWrite or a folder above one. allowWrite holds the step's folder, the home's requests
 * folder (and its target when it is a link), and the git common dir of `cwd` when `cwd` is in a
 * repository, so a step's commits work. A worktree also has its own git dir, inside the common
 * dir: Codex keeps it read-only unless its profile names it. A scratch step gets none: its folder
 * is no checkout of its own, even when the home sits inside a repository or the scratch folder is
 * a link into one.
 * `env` is the environment git runs in, which the caller passes (the worker's own); git's
 * repository variables in it are dropped, so a worker started from a git hook finds `cwd`'s
 * repository and not the hook's. Without it, git runs in the process's environment as it is.
 * `git: false` runs no git and leaves the git dirs out, for a dry run, which starts no program.
 */
export function keepOut(paths: HomePaths, cwd: string, env?: NodeJS.ProcessEnv, { git = true }: { git?: boolean } = {}): KeepOut {
  const home = homePaths(realPath(paths.home));
  const step = realPath(cwd);
  // The requests folder the worker reads (runs/requests.ts), named under the real home and followed.
  const requests = [home.requests, realPath(paths.requests)];
  const repository = !git || under(realPath(home.scratch), step) ? [] : gitDirs(cwd, step, env);
  const allowWrite = unique([step, ...requests, ...repository.map((dir) => realPath(dir))]);
  const folders = [home.runs, ...Object.values(runFolders(home.home)), home.workflows, home.approved, home.trash, ...triggerFolders(home), homeSources(home)];
  const files = FILES.map((pattern) => join(home.home, pattern));
  const targets = [...folders, ...linkedFiles(home.home)].map((path) => realPath(path));
  const followed = targets.filter((target) => !allowWrite.some((path) => under(target, path)));
  return { denyWrite: unique([...folders, ...files, ...followed]), allowWrite };
}

/** The variables that point git at a repository other than the one around its folder. */
const GIT_REPOSITORY = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"];

/** True when `path` is `folder` or a path inside it. */
const under = (folder: string, path: string) => path === folder || path.startsWith(`${folder}${sep}`);

const unique = (paths: string[]) => [...new Set(paths)];

/** The entries at the top of the home that are links and match a pattern of FILES. */
function linkedFiles(home: string): string[] {
  const patterns = FILES.map((pattern) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`));
  try {
    return readdirSync(home, { withFileTypes: true })
      .filter((entry) => entry.isSymbolicLink() && patterns.some((pattern) => pattern.test(entry.name)))
      .map((entry) => join(home, entry.name));
  } catch {
    return [];
  }
}

/** The path with every link in it followed. A link whose target is not there yet gives that
 *  target, and a part that is not there keeps its name under the real path of the folder above it. */
function realPath(path: string, links = 0): string {
  const full = resolve(path);
  try {
    return realpathSync(full);
  } catch {
    // Not there, or a link to what is not there.
  }
  if (links < 40) {
    try {
      return realPath(resolve(dirname(full), readlinkSync(full)), links + 1);
    } catch {
      // Not a link.
    }
  }
  const parent = dirname(full);
  return parent === full ? full : join(realPath(parent, links), basename(full));
}

/** The repository folder that every worktree of `cwd`'s repository shares, then `cwd`'s own git
 *  dir when it is another (a worktree's), or none when `cwd` is in no repository or git is
 *  missing. git names them from a subfolder by a path relative to the real folder, `real`, so a
 *  link in `cwd` does not move them. */
function gitDirs(cwd: string, real: string, env: NodeJS.ProcessEnv | undefined): string[] {
  const own = env && Object.fromEntries(Object.entries(env).filter(([name]) => !GIT_REPOSITORY.includes(name)));
  try {
    const out = execFileSync("git", ["rev-parse", "--git-common-dir", "--git-dir"], { cwd, env: own, encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    return unique(out.split("\n").filter(Boolean).map((line) => resolve(real, line)));
  } catch {
    return [];
  }
}
