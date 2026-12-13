// The install of an npm connector (design 6.2 and choice 39). `sous trigger on` installs each npm
// connector its triggers name into ~/.sous/connectors/<name>@<version>, once. The tick never
// installs.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { npmPackage } from "./connector-entry.js";
import { homeFiles } from "./home.js";

/**
 * How long npm may take, in milliseconds. It stays under the 300 seconds that httpFetch, the fetch
 * of the cli and `sous mcp`, waits for an answer by default, so the cli hears the install's own
 * sentence.
 */
const INSTALL_LIMIT_MS = 4 * 60_000;

/** How many of the last lines of npm's stderr a failure keeps. */
const STDERR_LINES = 10;

/** How long the install waits for npm's pipes to close once it has exited, in milliseconds. */
const EXIT_GRACE_MS = 250;

export interface Install {
  /** The sous home. */
  home: string;
  /** The connector setting, `name@1.2.3` or `@scope/name@1.2.3`. */
  setting: string;
  /** The npm program. Defaults to `npm` on the PATH. */
  npm?: string;
  /** Defaults to INSTALL_LIMIT_MS. */
  timeoutMs?: number;
}

/** The installs under way in this process, by their final folder. */
const running = new Map<string, Promise<void>>();

/**
 * Installs the npm connector a setting names, unless its folder is there. The rules:
 *
 * - The setting must name an npm package at an exact version, else the install fails.
 * - A folder that is there means installed: nothing runs.
 * - A second install of the same folder while one is under way gives the first one's result, so
 *   two calls never install twice into one folder.
 * - npm installs into a new temporary folder beside the final one, which holds a package.json of
 *   its own, with `--ignore-scripts`, `--no-audit`, `--no-fund` and `--no-update-notifier`. npm
 *   inherits the server's environment, so its registry and proxy settings hold. On success the
 *   temporary folder is renamed into place. A folder that another process put in place first wins,
 *   and the temporary one is removed.
 * - Before it starts npm, the install removes each temporary folder of an install, `.<folder
 *   name>.install-*`, older than twice INSTALL_LIMIT_MS: a server killed during an install left
 *   it. An install just past its limit may still be renaming its folder, so it is kept.
 * - On any failure the temporary folder is removed, so the final folder never holds half an
 *   install, and the install fails with a sentence that names the setting. No npm on the PATH says
 *   sous needs npm. npm still running at the limit is stopped with its process group. Another exit
 *   code ends the sentence with the last lines of npm's stderr.
 */
export function installConnector(install: Install): Promise<void> {
  const found = npmPackage(install.setting);
  if (!found) return Promise.reject(new Error(`The connector "${install.setting}" is not an npm package at an exact version, such as example@1.2.3, so sous cannot install it.`));
  const folder = homeFiles(install.home).connector(found.name, found.version);
  if (existsSync(folder)) return Promise.resolve();
  const under = running.get(folder);
  if (under) return under;
  const work = installInto(install, folder).finally(() => running.delete(folder));
  running.set(folder, work);
  return work;
}

/** Runs npm into a temporary folder beside `folder`, then renames it into place. */
async function installInto(install: Install, folder: string): Promise<void> {
  const { setting } = install;
  const parent = homeFiles(install.home).connectors;
  mkdirSync(parent, { recursive: true });
  removeLeftovers(parent);
  const temporary = mkdtempSync(join(parent, `.${basename(folder)}.install-`));
  try {
    writeFileSync(join(temporary, "package.json"), `${JSON.stringify({ private: true, description: `The install of the sous connector ${setting}.` }, null, 2)}\n`);
    const limit = install.timeoutMs ?? INSTALL_LIMIT_MS;
    const args = ["install", "--prefix", temporary, "--ignore-scripts", "--no-audit", "--no-fund", "--no-update-notifier", setting];
    const ran = await runNpm(install.npm ?? "npm", args, temporary, limit);
    if (ran.missing) throw new Error(`sous needs npm to install the connector ${setting}, and there is no npm on the PATH. Install Node.js with npm, then turn the trigger on again.`);
    if (ran.failed) throw new Error(`npm could not start to install the connector ${setting}: ${ran.failed}`);
    if (ran.timedOut) throw new Error(`npm did not finish within ${minutes(limit)} to install the connector ${setting}, so sous stopped it.`);
    if (ran.code !== 0) {
      const ended = ran.code === null ? `was stopped by ${ran.signal}` : `exited with code ${ran.code}`;
      const lines = ran.stderr.trim().split("\n").slice(-STDERR_LINES).join("\n");
      throw new Error(lines ? `npm could not install the connector ${setting}: it ${ended}, and its stderr ends with:\n${lines}` : `npm could not install the connector ${setting}: it ${ended}, with nothing on stderr.`);
    }
    try {
      renameSync(temporary, folder);
    } catch (error) {
      if (!existsSync(folder)) throw error;
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

/** Removes the temporary folders of installs in `parent` older than twice INSTALL_LIMIT_MS. */
function removeLeftovers(parent: string): void {
  for (const name of readdirSync(parent)) {
    if (!/^\..+\.install-[^/]+$/.test(name)) continue;
    const path = join(parent, name);
    try {
      if (Date.now() - statSync(path).mtimeMs > 2 * INSTALL_LIMIT_MS) rmSync(path, { recursive: true, force: true });
    } catch {
      // Another install removed or renamed it.
    }
  }
}

interface Ran {
  code: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
  timedOut: boolean;
  /** Whether the program is not on the PATH. */
  missing: boolean;
  /** Why the program could not start, for another reason. */
  failed?: string;
}

/** Runs npm in its own process group, and kills the group at the limit or once npm exits. */
function runNpm(npm: string, args: string[], cwd: string, limit: number): Promise<Ran> {
  return new Promise((resolve) => {
    const child = spawn(npm, args, { cwd, detached: true, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    let ended: { code: number | null; signal: NodeJS.Signals | null } = { code: null, signal: null };
    let timedOut = false;
    let settled = false;
    let grace: NodeJS.Timeout | undefined;
    const killGroup = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group is gone already.
      }
    };
    const settle = (more: Partial<Ran> = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      child.stderr.destroy();
      resolve({ ...ended, stderr, timedOut, missing: false, ...more });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, limit);
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-16_384);
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") settle({ missing: true });
      else settle({ failed: error.message });
    });
    child.on("exit", (code, signal) => {
      ended = { code, signal };
      killGroup();
      grace = setTimeout(() => settle(), EXIT_GRACE_MS);
    });
    child.on("close", () => settle());
  });
}

/** A limit in milliseconds, in words. */
function minutes(ms: number): string {
  if (ms < 60_000) return ms % 1000 === 0 ? `${ms / 1000} seconds` : `${ms} milliseconds`;
  const count = ms / 60_000;
  return count === 1 ? "1 minute" : `${count} minutes`;
}
