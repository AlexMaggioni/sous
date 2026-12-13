// The commit a run `from` a remote starts at (triggers design 8.1). Before sous makes the run, it
// asks the remote for its default branch when the start names none, with git ls-remote --symref,
// and fetches the branch into refs/sous/start/<run> of the project's repository. The run's worktree
// is made from that commit, and its scripts are read from it. Once the worktree exists the ref has
// no use, and dropStart deletes it.
//
// git runs as a child process that the server awaits, so a slow remote holds only its own call.
// GIT_TERMINAL_PROMPT=0 makes a remote that asks for a password fail at once, since nobody would
// answer the prompt. Each git call has a time limit. git runs in a process group of its own, and
// when the limit passes sous kills the group, so the transport git started dies with it.

import { spawn } from "node:child_process";
import { Problem, Usage } from "./errors.js";
import { personEnv } from "./home.js";

/** The most milliseconds one git call may take, by default. */
const LIMIT = 60_000;

/** The error of a git call that passed its time limit. */
class Late extends Error {}

/** Where a run `from` a remote starts: the branch sous fetched, and its commit. */
export interface Fetched {
  branch: string;
  commit: string;
}

/**
 * Runs git in `cwd` with no prompt, and gives its output, trimmed. A failure throws an error whose
 * `stderr` holds git's words. A call that passes `limit` milliseconds has its process group killed,
 * and throws Late.
 */
function git(cwd: string, limit: number, ...args: string[]): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn("git", args, { cwd, env: { ...personEnv(), GIT_TERMINAL_PROMPT: "0" }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // The group ended as the limit passed.
      }
    }, limit);
    child.on("error", (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (late) fail(new Late());
      else if (code === 0) done(stdout.trim());
      else fail(Object.assign(new Error(`git ${args[0]} exited with ${code}.`), { stderr }));
    });
  });
}

/** The Problem of a remote that did not answer within `limit` milliseconds, or undefined for another error. */
function lateProblem(error: unknown, remote: string, limit: number): Problem | undefined {
  return error instanceof Late ? new Problem(`The remote ${remote} did not answer within ${limit / 1000} seconds.`) : undefined;
}

/** The last line git wrote on stderr, or the error's message. */
function said(error: unknown): string {
  const stderr = (error as { stderr?: string }).stderr?.trim();
  const last = stderr?.split("\n").filter((line) => line.trim()).at(-1);
  return last?.trim() || (error as Error).message;
}

/** The ref a run's fetch lands in. */
const startRef = (id: string): string => `refs/sous/start/${id}`;

/** True for a branch name sous passes to git: one git takes, that git would not read as an option. */
async function isBranch(project: string, branch: string): Promise<boolean> {
  if (branch.startsWith("-")) return false;
  try {
    await git(project, LIMIT, "check-ref-format", `refs/heads/${branch}`);
    return true;
  } catch {
    return false;
  }
}

/** Refuses a remote or a branch that git would read as an option, and a branch name git refuses. */
async function checkNames(project: string, remote: string, branch: string | undefined): Promise<void> {
  if (remote.startsWith("-")) throw new Usage(`The remote ${remote} starts with -, which git would read as an option.`);
  if (branch === undefined) return;
  if (branch.startsWith("-")) throw new Usage(`The branch ${branch} starts with -, which git would read as an option.`);
  if (!(await isBranch(project, branch))) throw new Usage(`${branch} is not a branch name.`);
}

/**
 * The default branch of `remote`, from the symbolic HEAD that git ls-remote --symref shows. The
 * remote chose the name, so sous checks it as it checks a named branch.
 */
async function defaultBranch(project: string, remote: string, limit: number): Promise<string> {
  let listed: string;
  try {
    listed = await git(project, limit, "ls-remote", "--symref", remote, "HEAD");
  } catch (error) {
    throw lateProblem(error, remote, limit) ?? new Problem(`sous could not read the default branch of the remote ${remote}: ${said(error)}`);
  }
  const head = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(listed);
  if (!head) throw new Problem(`The remote ${remote} names no default branch. Name the branch, as ${remote}/<branch>.`);
  const branch = head[1]!;
  if (!(await isBranch(project, branch))) {
    throw new Problem(`The remote ${remote} names the default branch ${branch}, which is not a branch name sous takes. Name the branch, as ${remote}/<branch>.`);
  }
  return branch;
}

/**
 * Fetches the branch of `remote`, or its default branch when `branch` is left out, into
 * refs/sous/start/<id> of the project's repository, and gives the branch and its commit. A remote
 * that does not answer, that lacks the branch, or that takes more than `limit` milliseconds for a
 * call, is a Problem with a plain sentence.
 */
export async function fetchStart(project: string, remote: string, branch: string | undefined, id: string, limit = LIMIT): Promise<Fetched> {
  await checkNames(project, remote, branch);
  try {
    await git(project, LIMIT, "rev-parse", "--show-toplevel");
  } catch {
    throw new Problem(`A run from a remote works in a worktree of the project's repository, and ${project} is in no git repository.`);
  }
  const named = branch ?? (await defaultBranch(project, remote, limit));
  try {
    await git(project, limit, "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", remote, `+refs/heads/${named}:${startRef(id)}`);
  } catch (error) {
    const late = lateProblem(error, remote, limit);
    if (late) throw late;
    const words = said(error);
    if (/couldn't find remote ref/i.test(words)) throw new Problem(`The remote ${remote} has no branch ${named}.`);
    throw new Problem(`sous could not fetch the branch ${named} of the remote ${remote}: ${words}`);
  }
  return { branch: named, commit: await git(project, LIMIT, "rev-parse", "--verify", `${startRef(id)}^{commit}`) };
}

/** Deletes the ref of run `id`'s fetch, when it is there. */
export async function dropStart(project: string, id: string): Promise<void> {
  try {
    await git(project, LIMIT, "update-ref", "-d", startRef(id));
  } catch {
    // The fetch never made the ref, or the project is in no repository.
  }
}
