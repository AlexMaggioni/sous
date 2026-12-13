// The commit a run `from` a remote starts at (triggers design 8.1). Before sous makes the run, it
// asks the remote for its default branch when the start names none, with git ls-remote --symref,
// and fetches the branch into refs/sous/start/<run> of the project's repository. The run's worktree
// is made from that commit, and its scripts are read from it. Once the worktree exists the ref has
// no use, and dropStart deletes it.
//
// git runs as a child process that the server awaits, so a slow remote holds only its own call.
// GIT_TERMINAL_PROMPT=0 makes a remote that asks for a password fail at once, since nobody would
// answer the prompt.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Problem, Usage } from "./errors.js";
import { personEnv } from "./home.js";

const run = promisify(execFile);

/** Where a run `from` a remote starts: the branch sous fetched, and its commit. */
export interface Fetched {
  branch: string;
  commit: string;
}

/** Runs git in `cwd` with no prompt, and gives its output, trimmed. A failure throws an error whose `stderr` holds git's words. */
async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", args, { cwd, encoding: "utf8", env: { ...personEnv(), GIT_TERMINAL_PROMPT: "0" }, maxBuffer: 16 * 1024 * 1024 });
  return stdout.trim();
}

/** The last line git wrote on stderr, or the error's message. */
function said(error: unknown): string {
  const stderr = (error as { stderr?: string }).stderr?.trim();
  const last = stderr?.split("\n").filter((line) => line.trim()).at(-1);
  return last?.trim() || (error as Error).message;
}

/** The ref a run's fetch lands in. */
const startRef = (id: string): string => `refs/sous/start/${id}`;

/** Refuses a remote or a branch that git would read as an option, and a branch name git refuses. */
async function checkNames(project: string, remote: string, branch: string | undefined): Promise<void> {
  if (remote.startsWith("-")) throw new Usage(`The remote ${remote} starts with -, which git would read as an option.`);
  if (branch === undefined) return;
  if (branch.startsWith("-")) throw new Usage(`The branch ${branch} starts with -, which git would read as an option.`);
  try {
    await git(project, "check-ref-format", `refs/heads/${branch}`);
  } catch {
    throw new Usage(`${branch} is not a branch name.`);
  }
}

/** The default branch of `remote`, from the symbolic HEAD that git ls-remote --symref shows. */
async function defaultBranch(project: string, remote: string): Promise<string> {
  let listed: string;
  try {
    listed = await git(project, "ls-remote", "--symref", remote, "HEAD");
  } catch (error) {
    throw new Problem(`sous could not read the default branch of the remote ${remote}: ${said(error)}`);
  }
  const head = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(listed);
  if (!head) throw new Problem(`The remote ${remote} names no default branch. Name the branch, as ${remote}/<branch>.`);
  return head[1]!;
}

/**
 * Fetches the branch of `remote`, or its default branch when `branch` is left out, into
 * refs/sous/start/<id> of the project's repository, and gives the branch and its commit. A remote
 * that does not answer, or that lacks the branch, is a Problem with a plain sentence.
 */
export async function fetchStart(project: string, remote: string, branch: string | undefined, id: string): Promise<Fetched> {
  await checkNames(project, remote, branch);
  try {
    await git(project, "rev-parse", "--show-toplevel");
  } catch {
    throw new Problem(`A run from a remote works in a worktree of the project's repository, and ${project} is in no git repository.`);
  }
  const named = branch ?? (await defaultBranch(project, remote));
  try {
    await git(project, "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", remote, `+refs/heads/${named}:${startRef(id)}`);
  } catch (error) {
    const words = said(error);
    if (/couldn't find remote ref/i.test(words)) throw new Problem(`The remote ${remote} has no branch ${named}.`);
    throw new Problem(`sous could not fetch the branch ${named} of the remote ${remote}: ${words}`);
  }
  return { branch: named, commit: await git(project, "rev-parse", "--verify", `${startRef(id)}^{commit}`) };
}

/** Deletes the ref of run `id`'s fetch, when it is there. */
export async function dropStart(project: string, id: string): Promise<void> {
  try {
    await git(project, "update-ref", "-d", startRef(id));
  } catch {
    // The fetch never made the ref, or the project is in no repository.
  }
}
