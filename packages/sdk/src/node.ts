// connect (design 9.2 and 10.3), from @sous-run/sdk/node: finds the server through the home's
// server.json, checks that it answers with this version, and starts one when none answers. A server
// of another version is stopped and replaced. The server starts detached, with its output in the
// home's server.log, so it outlives the process that started it.
//
// Two processes that connect at once start one server: the one that starts it holds the lock
// <home>/server.lock, and the other waits for the lock and then finds the server through
// server.json. A lock whose process is dead, or that is older than LOCK_MS, is stale.

import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { createClient, type Client } from "./client.js";
import type { Health } from "./contract.js";

export { createClient, SousError } from "./client.js";
export type { Client } from "./client.js";

/** What connect takes. Each is optional. */
export interface ConnectOptions {
  /** The sous home. Left out, SOUS_HOME, else ~/.sous2 until the switch. */
  home?: string;
  /** The command that starts sous, as a list, before the words `serve --no-open`. Left out, SOUS_BIN, else `sous2` until the switch. */
  command?: string[];
  /** The version the server must have. Left out, this package's version. */
  version?: string;
  /** The most ms to wait for a server that starts. Left out, 20000. */
  timeout?: number;
}

/** What server.json holds. */
interface ServerFile {
  pid: number;
  url: string;
  token: string;
}

/** This package's version. src/ and dist/ both sit one folder below package.json. */
const VERSION = (createRequire(import.meta.url)("../package.json") as { version: string }).version;
/** The home's folder in the person's home folder, and the command, until the switch (design 13). */
const HOME_FOLDER = ".sous2";
const COMMAND = "sous2";
const LOCK_MS = 30_000;
const HEALTH_MS = 2_000;
const TIMEOUT_MS = 20_000;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Whether process `pid` lives. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** server.json of the home, or undefined when it is missing or not whole. */
function serverFile(home: string): ServerFile | undefined {
  try {
    const data = JSON.parse(readFileSync(join(home, "server.json"), "utf8")) as Partial<ServerFile>;
    return typeof data.pid === "number" && typeof data.url === "string" && typeof data.token === "string" ? (data as ServerFile) : undefined;
  } catch {
    return undefined;
  }
}

/** The server of server.json and its health, or undefined when none answers. */
async function answering(home: string): Promise<{ file: ServerFile; health: Health } | undefined> {
  const file = serverFile(home);
  if (!file) return undefined;
  try {
    const response = await fetch(`${file.url}/api/v1/health`, { headers: { authorization: `Bearer ${file.token}` }, signal: AbortSignal.timeout(HEALTH_MS) });
    if (!response.ok) return undefined;
    const health = (await response.json()) as Health;
    return health.name === "sous" ? { file, health } : undefined;
  } catch {
    return undefined;
  }
}

/** Stops the server of process `pid` with SIGTERM, and waits until it ends. */
async function stopServer(pid: number): Promise<void> {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return;
  }
  const end = Date.now() + TIMEOUT_MS;
  while (alive(pid) && Date.now() < end) await sleep(50);
}

/** The server of the home when it answers with `version`. A server of another version is stopped. */
async function current(home: string, version: string): Promise<Client | undefined> {
  const found = await answering(home);
  if (!found) return undefined;
  if (found.health.version === version) return createClient({ url: found.file.url, token: found.file.token });
  await stopServer(found.health.pid);
  return undefined;
}

/** Takes the lock <home>/server.lock, waiting while another live process holds it, and gives its release. */
async function lock(home: string): Promise<() => void> {
  const file = join(home, "server.lock");
  for (;;) {
    try {
      const fd = openSync(file, "wx");
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return () => rmSync(file, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    let stale = false;
    try {
      const pid = Number(readFileSync(file, "utf8"));
      stale = (Number.isInteger(pid) && pid > 0 && !alive(pid)) || Date.now() - statSync(file).mtimeMs > LOCK_MS;
    } catch {
      // The holder let go meanwhile, or has not written its pid yet.
    }
    if (stale) rmSync(file, { force: true });
    else await sleep(50);
  }
}

/** The last lines of the home's server.log, to say why a server did not start. */
function logTail(home: string): string {
  try {
    return readFileSync(join(home, "server.log"), "utf8").trim().split("\n").slice(-5).join("\n");
  } catch {
    return "";
  }
}

/** Starts the server, detached, with its output in the home's server.log, and waits until it answers with `version`. */
async function start(home: string, command: string[], version: string, timeout: number): Promise<Client> {
  const log = openSync(join(home, "server.log"), "a");
  let ended: string | undefined;
  try {
    const child = spawn(command[0]!, [...command.slice(1), "serve", "--no-open"], {
      env: { ...process.env, SOUS_HOME: home },
      detached: true,
      stdio: ["ignore", log, log],
    });
    child.on("error", (error) => (ended = error.message));
    child.on("exit", (code, signal) => (ended = `It exited with ${signal ?? `code ${code}`}.`));
    child.unref();
  } finally {
    closeSync(log);
  }
  const end = Date.now() + timeout;
  for (;;) {
    const found = await answering(home);
    if (found?.health.version === version) return createClient({ url: found.file.url, token: found.file.token });
    if (ended !== undefined || Date.now() > end) {
      const said = logTail(home);
      throw new Error(`The sous server did not start with ${command.join(" ")} serve. ${ended ?? `It did not answer in ${timeout} ms.`}${said ? ` ${join(home, "server.log")} ends with:\n${said}` : ""}`);
    }
    await sleep(100);
  }
}

/**
 * A client of the home's server. It reads server.json and checks the server's health and version,
 * and starts a server when none answers. A server of another version is stopped and replaced.
 */
export async function connect(options: ConnectOptions = {}): Promise<Client> {
  const home = options.home ?? (process.env.SOUS_HOME || join(homedir(), HOME_FOLDER));
  const version = options.version ?? VERSION;
  const command = options.command ?? [process.env.SOUS_BIN || COMMAND];
  const found = await current(home, version);
  if (found) return found;
  mkdirSync(home, { recursive: true });
  const release = await lock(home);
  try {
    return (await current(home, version)) ?? (await start(home, command, version, options.timeout ?? TIMEOUT_MS));
  } finally {
    release();
  }
}
