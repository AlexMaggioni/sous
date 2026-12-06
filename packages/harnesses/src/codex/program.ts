// Where Codex is, which versions the adapter speaks to, the environment a step runs in, and the
// file that tells sous's Stop hook which stop it may refuse.

import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { programVersion, type ProgramInfo } from "../lookup.js";
import type { Account } from "../types.js";

export const CODEX: ProgramInfo = {
  name: "Codex",
  command: "codex",
  variable: "CODEX_PATH",
  launcher: "/@openai/codex/bin/codex.js",
  install: "npm install -g @openai/codex",
};

/**
 * The Codex releases the adapter was checked against, by minor line. The app-server protocol
 * changes between minor releases, and src/codex/generated/ comes from the newest line here.
 */
const SUPPORTED = ["0.169"];

export async function codexVersion(path: string): Promise<{ version?: string; problem?: string }> {
  const version = await programVersion(path);
  if (!version) return { problem: `${path} --version printed no version. Check that it is Codex.` };
  const line = version.split(".").slice(0, 2).join(".");
  if (!SUPPORTED.includes(line)) {
    const needed = SUPPORTED.map((minor) => `${minor}.x`).join(" or ");
    const newest = SUPPORTED[SUPPORTED.length - 1];
    return {
      version,
      problem: `Codex ${version} is not a version the adapter supports. It needs ${needed}. Install it with \`${CODEX.install}@${newest}\`.`,
    };
  }
  return { version };
}

/** Codex's folder variable in env. Codex has no login token. */
export function codexLogin(env: Record<string, string | undefined> = process.env) {
  const value = env.CODEX_HOME || undefined;
  return { variable: "CODEX_HOME", ...(value ? { value } : {}), folder: value ?? join(homedir(), ".codex") };
}

/** Where Codex looks for user skills. Codex reads ~/.agents/skills whatever CODEX_HOME says, with
 *  the home from env's HOME. mcp is the config.toml it keeps its MCP servers in, inside CODEX_HOME
 *  when that is set, else in ~/.codex. */
export function codexPlaces(env: Record<string, string | undefined> = process.env) {
  const home = env.HOME || homedir();
  return { skills: join(home, ".agents", "skills"), mcp: join(env.CODEX_HOME || join(home, ".codex"), "config.toml") };
}

/**
 * The environment of one step: the caller's, with the step's own variables over it, and CODEX_HOME
 * set to the account's folder or removed.
 */
export function codexEnv(account: Account | undefined, base: Record<string, string | undefined> = process.env, stepEnv: Record<string, string> = {}): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base, ...stepEnv };
  if (!account) return env;
  if (account.folder) env.CODEX_HOME = account.folder;
  else delete env.CODEX_HOME;
  return env;
}

/**
 * What sous's Stop hook reads from the environment Codex gives it: the endpoint, the session's
 * token, the reason to refuse with, and the gate file that names the stop it may refuse.
 */
export function stopHookPlace(env: Record<string, string | undefined> = process.env) {
  return { url: env.SOUS_STOP_URL || undefined, token: env.SOUS_TOKEN || undefined, reason: env.SOUS_STOP_REASON || undefined, gate: env.SOUS_STOP_GATE || undefined };
}

// Which stop sous's Stop hook may refuse on Codex. A child thread runs its parent's Stop hooks,
// and Codex 0.169.0's Stop input has no field that names a subagent: it carries session_id,
// turn_id, transcript_path and the stop's own fields. Only sous's process knows the step's
// children, so it decides. While no child runs it writes the step's thread and current turn to a
// file the hook reads from SOUS_STOP_GATE. While a child runs it writes nothing there. The hook
// refuses only a stop whose session_id and turn_id are those two, so a child's stop, which names
// its own turn, passes, and every stop passes while a child runs.

/** The stop the hook may refuse: the step's thread and its current turn. */
interface Refusable {
  threadId?: string;
  turnId?: string;
}

/** The gate folders this process has open, which its exit removes, and whether that listener is set. */
const openGates = new Set<string>();
let removesOnExit = false;

/** Whether a process with this id runs. One that runs as another user counts. */
function runs(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * The folder that holds this user's gate folders, in the temp folder, or none when the name holds
 * something else. The gate's start lists only this folder: the temp folder itself can hold
 * hundreds of thousands of entries, and listing it blocked the thread that runs every step of a
 * run for seconds at each new Codex program. Anyone who can write in the temp folder could have
 * made the name first, so it counts only as a real folder (lstat, so not a symlink to one) that
 * this user owns. A folder this user owns that others can write into is closed with mode 0700
 * rather than passed over: only this user or root can own it, so an earlier sous or this user made
 * it, often with the default umask, and passing over it would stop the sweep for good. What others
 * put in it while it was open is theirs: the sweep removes only <pid>- entries this user owns, a
 * symlink without following it, and goes past what it cannot remove.
 */
function gatesFolder(): string | undefined {
  const uid = process.getuid?.();
  const dir = join(tmpdir(), `sous-gates-${uid ?? "user"}`);
  try {
    mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") return undefined;
  }
  const found = lstatSync(dir, { throwIfNoEntry: false });
  if (!found?.isDirectory()) return undefined;
  if (uid !== undefined && found.uid !== uid) return undefined;
  if (uid !== undefined && (found.mode & 0o077) !== 0) chmodSync(dir, 0o700);
  return dir;
}

/**
 * The file one Codex program's Stop hook reads. It lives as long as the program: the program's
 * close() and its server's exit remove its folder, and so does this process's exit. A process
 * that is killed or crashes leaves its folder, named <pid>- in the folder of gates, and the next
 * gate any sous process starts removes each folder whose process no longer runs. When the temp
 * folder has no usable folder of gates, the gate's folder goes in the temp folder itself, as
 * sous-stop-<pid>-, and nothing sweeps it.
 */
export class StopGate {
  private readonly dir: string;
  readonly path: string;
  private written: string | undefined;

  constructor() {
    const gates = gatesFolder();
    const uid = process.getuid?.();
    for (const name of gates ? readdirSync(gates) : []) {
      const pid = Number(/^(\d+)-/.exec(name)?.[1]);
      if (!gates || !pid || pid === process.pid || runs(pid)) continue;
      const entry = join(gates, name);
      // Only this user's entries. Another user's, put there while the folder was open, could swap
      // a subfolder for a symlink while the removal walks it.
      if (uid !== undefined && lstatSync(entry, { throwIfNoEntry: false })?.uid !== uid) continue;
      try {
        rmSync(entry, { recursive: true, force: true });
      } catch {
        // Something inside that this user cannot remove: the next gate tries again.
      }
    }
    if (!removesOnExit) process.once("exit", () => openGates.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
    removesOnExit = true;
    this.dir = mkdtempSync(gates ? join(gates, `${process.pid}-`) : join(tmpdir(), `sous-stop-${process.pid}-`));
    openGates.add(this.dir);
    this.path = join(this.dir, "gate.json");
    this.set(undefined, undefined);
  }

  /** Names the stop the hook may refuse, or none when either id is missing. Writes only a change, whole, by a rename. */
  set(threadId: string | undefined, turnId: string | undefined): void {
    const text = JSON.stringify(threadId && turnId ? { threadId, turnId } : {});
    if (text === this.written) return;
    const next = `${this.path}.next`;
    writeFileSync(next, text);
    renameSync(next, this.path);
    this.written = text;
  }

  close(): void {
    rmSync(this.dir, { recursive: true, force: true });
    openGates.delete(this.dir);
  }
}

/** Whether the gate at path lets the hook refuse the stop. A gate it cannot read refuses nothing. */
export function refusable(path: string, sessionId: unknown, turnId: unknown): boolean {
  try {
    const gate = JSON.parse(readFileSync(path, "utf8")) as Refusable;
    return typeof turnId === "string" && gate.threadId === sessionId && gate.turnId === turnId;
  } catch {
    return false;
  }
}
