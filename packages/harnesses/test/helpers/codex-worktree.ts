// What the tests of a Codex step in a linked git worktree share: git, a project with a linked
// worktree as sous makes one, and what the adapter sent the fake codex in test/fakes, which logs
// each app-server's argv and each message it reads to FAKE_DEBUG.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";

export const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/**
 * Makes `project` a repository with one commit on main, and `folder` a linked worktree of it on the
 * branch sous/w, as sous makes one. It gives the worktree's git dir and the common dir, real.
 */
export function linkedWorktree(project: string, folder: string): { gitDir: string; common: string } {
  mkdirSync(project, { recursive: true });
  git(project, "init", "--quiet", "--initial-branch=main");
  git(project, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "--allow-empty", "-m", "first");
  git(project, "worktree", "add", "--quiet", "-b", "sous/w", folder);
  const [gitDir, common] = git(folder, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir").split("\n").map((path) => realpathSync(path));
  return { gitDir: gitDir!, common: common! };
}

/** One thing the adapter sent the fake: an app-server's argv, or a request or notice with its params. */
export type SentToCodex = { argv: string[] } | { method: string; params: Record<string, unknown> };

/** What the fake read in this FAKE_DEBUG file, in order, with the thread's id left out of each params. */
export function sentToCodex(debug: string): SentToCodex[] {
  return (existsSync(debug) ? readFileSync(debug, "utf8") : "").split("\n").flatMap((line): SentToCodex[] => {
    const match = /^codex \d+ (argv|in) (.*)$/.exec(line);
    if (!match) return [];
    if (match[1] === "argv") return [{ argv: JSON.parse(match[2]!) as string[] }];
    const { method, params } = JSON.parse(match[2]!) as { method?: string; params?: Record<string, unknown> };
    if (!method) return [];
    const { threadId: _thread, ...rest } = params ?? {};
    return [{ method, params: rest }];
  });
}
