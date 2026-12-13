// connect (design 9.2 and 10.3), from @sous-run/sdk/node: finds the server through the home's
// server.json, checks that it answers with this version, and starts one when none answers. A server
// of another version is stopped and replaced. The server starts detached, with its output in the
// home's server.log, so it outlives the process that started it.
//
// Two processes that connect at once start one server: the one that starts it holds the lock
// <home>/server.lock, and the other waits for the lock and then finds the server through
// server.json. The lock holds its process's id and the time by which that process is done with it,
// as the engine's lock.ts makes its locks. A lock whose process died, or whose time is up, was left
// behind.

import { spawn } from "node:child_process";
import { closeSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { request as httpRequest } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { createClient, type Client, type Fetch } from "./client.js";
import type { Health } from "./contract.js";

export { createClient, SousError } from "./client.js";
export type { Client } from "./client.js";

/** What connect takes. Each is optional. */
export interface ConnectOptions {
  /** The sous home. Left out, SOUS_HOME, else ~/.sous. */
  home?: string;
  /** The command that starts sous, as a list, before the words `serve --no-open`. Left out, SOUS_BIN, else `sous`. */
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
/** The home's folder in the person's home folder, and the command (design 13). */
const HOME_FOLDER = ".sous";
const COMMAND = "sous";
/** The time a holder of server.lock may take for its health checks, on top of the stop of an old server and the start of a new one. */
const SPARE_MS = 10_000;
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

/** How long httpFetch waits for a whole answer when the call gives no limit: 300 seconds, as Node's fetch waits for headers. */
const DEFAULT_LIMIT_MS = 300_000;

/**
 * A fetch on node:http, for the clients connect gives. No call waits forever: a call gives up when
 * its whole answer has not come by its limit, `init.limit` or 300 seconds, with a sentence that
 * says the server did not answer in time. The global fetch of Node.js has no such limit of its own
 * for the whole call, and gives up after 300 seconds on the headers or on a gap in the body
 * (undici's headersTimeout and bodyTimeout), which cuts check-connector short. That call gets a
 * longer limit from the client (triggers design 6.4, choice 44). httpFetch does not follow
 * redirects: a 302 comes back as it is, where the global fetch follows it. The server never
 * redirects.
 */
export const httpFetch: Fetch = (url, init) =>
  new Promise((resolve, reject) => {
    const length = init.body === undefined ? {} : { "content-length": String(Buffer.byteLength(init.body)) };
    const limit = init.limit ?? DEFAULT_LIMIT_MS;
    const timer = setTimeout(() => {
      const { origin, pathname } = new URL(url);
      reject(new Error(`The sous server at ${origin} did not answer ${init.method} ${pathname} in ${limit / 1000} ${limit === 1000 ? "second" : "seconds"}.`));
      sent.destroy();
    }, limit);
    const fail = (error: Error) => {
      clearTimeout(timer);
      reject(error);
    };
    const sent = httpRequest(url, { method: init.method, headers: { ...init.headers, ...length } }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("error", fail);
      response.on("end", () => {
        clearTimeout(timer);
        const data = Buffer.concat(chunks);
        const status = response.statusCode ?? 0;
        resolve({
          status,
          ok: status >= 200 && status < 300,
          headers: {
            get: (name) => {
              const value = response.headers[name.toLowerCase()];
              return value === undefined ? null : Array.isArray(value) ? value.join(", ") : value;
            },
          },
          text: async () => data.toString("utf8"),
          arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
        });
      });
    });
    sent.on("error", fail);
    sent.end(init.body);
  });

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
  if (found.health.version === version) return createClient({ url: found.file.url, token: found.file.token, fetch: httpFetch });
  await stopServer(found.health.pid);
  return undefined;
}

/** The text of the lock file, or undefined when there is none. */
function lockText(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** True when the lock with this text was left behind: its process died, or its time is up. */
function leftBehind(text: string): boolean {
  const [pid, until] = text.split(" ").map(Number);
  return !(Date.now() < until!) || !(pid! > 0 && alive(pid!));
}

/**
 * Removes the lock at `file` if it still holds `text`. It moves the lock aside and reads what it
 * moved, so a lock that another process took since goes back, as in the engine's lock.ts. Two
 * waiters that both find the lock left behind cannot remove each other's new lock.
 */
function removeLeftBehind(file: string, text: string): void {
  const aside = `${file}.${process.pid}.aside`;
  try {
    renameSync(file, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  try {
    if (lockText(aside) !== text) linkSync(aside, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    rmSync(aside, { force: true });
  }
}

/**
 * Takes the lock <home>/server.lock for `holdMs`, waiting while another process holds it, and gives
 * its release. The process writes the lock whole to a file of its own and links that to the lock's
 * name, so a lock is never there without its text. The release removes the lock only while it holds
 * this process's text.
 */
async function lock(home: string, holdMs: number): Promise<() => void> {
  const file = join(home, "server.lock");
  const mine = `${file}.${process.pid}.tmp`;
  try {
    for (;;) {
      const text = `${process.pid} ${Date.now() + holdMs}`;
      writeFileSync(mine, text);
      try {
        linkSync(mine, file);
        return () => {
          if (lockText(file) === text) rmSync(file, { force: true });
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      const held = lockText(file);
      if (held === undefined) continue;
      if (leftBehind(held)) removeLeftBehind(file, held);
      else await sleep(50);
    }
  } finally {
    rmSync(mine, { force: true });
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
    if (found?.health.version === version) return createClient({ url: found.file.url, token: found.file.token, fetch: httpFetch });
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
  const timeout = options.timeout ?? TIMEOUT_MS;
  // The most the lock's holder takes: a stop of a server of another version, a start, and the spare.
  const release = await lock(home, TIMEOUT_MS + timeout + SPARE_MS);
  try {
    return (await current(home, version)) ?? (await start(home, command, version, timeout));
  } finally {
    release();
  }
}
