// sous serve (design 9.1): runs the engine's server in this process, with the page's folder and
// the triggers part, until Ctrl-C or serve --stop. A server that connect starts in the background
// runs sous serve too, so every server of sous has the triggers part. serve --stop stops the
// server of this home, which stops no run. When a server of this version already runs, serve
// opens its page and ends. The page is the packed view folder of this package, else the build of
// packages/view in a checkout.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { homePaths, serve as runServer, type ServerFile } from "@sous-run/engine";
import { triggersPart } from "@sous-run/triggers";
import { noArguments, parse, Usage, valueOf } from "./args.js";
import { home, ownCommand, VERSION } from "./home.js";
import { out } from "./show.js";
import type { Command } from "./runs.js";

/** The folders the page may be in, first to last: the packed view folder, then the build of packages/view. */
const PAGES = [fileURLToPath(new URL("../view", import.meta.url)), fileURLToPath(new URL("../../view/dist", import.meta.url))];

/** The folder of the built page, or undefined when there is none, and the server answers that the page is not built. */
const pageFolder = (): string | undefined => PAGES.find((folder) => existsSync(join(folder, "index.html")));

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Whether process `pid` lives. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The server of this home that answers, with its version, or undefined. */
async function answering(): Promise<{ file: ServerFile; version: string; pid: number } | undefined> {
  let file: ServerFile;
  try {
    file = JSON.parse(readFileSync(homePaths(home).server, "utf8")) as ServerFile;
  } catch {
    return undefined;
  }
  try {
    const response = await fetch(`${file.url}/api/v1/health`, { headers: { authorization: `Bearer ${file.token}` }, signal: AbortSignal.timeout(2000) });
    if (!response.ok) return undefined;
    const health = (await response.json()) as { name?: string; version?: string; pid?: number };
    return health.name === "sous" && typeof health.pid === "number" ? { file, version: health.version ?? "", pid: health.pid } : undefined;
  } catch {
    return undefined;
  }
}

/** Stops the server of process `pid` with SIGTERM, and waits until it ends, for 10 s at most. */
async function stopServer(pid: number): Promise<void> {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return;
  }
  const end = Date.now() + 10_000;
  while (alive(pid) && Date.now() < end) await sleep(50);
}

/** Opens the address in the person's browser. A machine with no browser just has the printed address. */
function openBrowser(url: string): void {
  const [program, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    const child = spawn(program, args, { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  } catch {
    // There is no browser to open, and the address is printed.
  }
}

/** The port of --port, a whole number from 0 to 65535, or undefined. */
function portOf(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || Number(value) > 65535) throw new Usage("--port takes a number from 0 to 65535.");
  return Number(value);
}

/** serve [--port N] [--no-open] [--stop]: runs the server here, or stops the one of this home. */
export const serve: Command = async (args) => {
  const parsed = parse(args, { port: true, "no-open": false, stop: false });
  noArguments(parsed, "serve");
  const port = portOf(valueOf(parsed, "port"));
  const found = await answering();
  if (parsed.options.stop) {
    if (!found) {
      out(`No sous server runs for the home ${home}.`);
      return 0;
    }
    await stopServer(found.pid);
    out(`The sous server at ${found.file.url} is stopped. Its runs go on.`);
    return 0;
  }
  if (found?.version === VERSION) {
    out(`The sous server already runs at ${found.file.url}. sous serve --stop stops it.`);
    if (!parsed.options["no-open"]) openBrowser(found.file.url);
    return 0;
  }
  // A server of another version gives way, as connect does (design 9.2).
  if (found) await stopServer(found.pid);
  const page = pageFolder();
  const served = await runServer({ home: homePaths(home), parts: [triggersPart()], ...(port !== undefined ? { port } : {}), ...(page !== undefined ? { page } : {}), command: ownCommand });
  out(`Serving the page at ${served.url}\nCtrl-C stops it.`);
  if (!parsed.options["no-open"]) openBrowser(served.url);
  await served.closed;
  return 0;
};
