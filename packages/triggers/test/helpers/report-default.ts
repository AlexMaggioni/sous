// What the tests of the default report target share (triggers design 3.1 and 7). Each connector
// here is a folder whose program writes each verb it is called with into its calls.log, then runs
// the poll-only or the recorder fixture.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import type { Setup } from "./part.js";
import { type Files, fire, followedRun, runIs, sent, status, tickAt, until } from "./reports.js";

export const POLL_ONLY = new URL("../fixtures/poll-only/connector.mjs", import.meta.url).href;
export const RECORDER = new URL("../fixtures/recorder/connector.mjs", import.meta.url).href;

const folders: string[] = [];
after(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/**
 * Writes into `folder` a connector that appends each verb it is called with to calls.log, then
 * runs the program at `inner`. While describe-fail is in the folder, its describe fails; while
 * describe-hang is, its describe waits.
 */
export function wrap(inner: string, folder: string): string {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "wrapped", private: true, type: "module", sousConnector: "connector.mjs" }));
  writeFileSync(
    join(folder, "connector.mjs"),
    [
      'import { appendFileSync, existsSync } from "node:fs";',
      "const at = (name) => new URL(name, import.meta.url);",
      "const verb = process.argv[2];",
      'appendFileSync(at("calls.log"), `${verb}\\n`);',
      'if (verb === "describe") while (existsSync(at("describe-hang"))) await new Promise((done) => setTimeout(done, 20));',
      'if (verb === "describe" && existsSync(at("describe-fail"))) process.stdout.write(`${JSON.stringify({ error: "The describe broke." })}\\n`, () => process.exit(1));',
      `else await import(${JSON.stringify(inner)});`,
    ].join("\n"),
  );
  return folder;
}

/** A new folder with a connector that logs its verbs and runs `inner`. */
export function wrapped(inner: string): string {
  const folder = mkdtempSync(join(tmpdir(), "sous-report-default-"));
  folders.push(folder);
  return wrap(inner, folder);
}

/** The folder the npm connector `wrapped@1.0.0` is installed in, under the setup's home. */
export const npmFolder = (s: Setup) => join(s.home, "connectors", "wrapped@1.0.0", "node_modules", "wrapped");

/** The verbs the connector in `folder` was called with, in order. */
export function calls(folder: string): string[] {
  const path = join(folder, "calls.log");
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
}

export const count = (folder: string, verb: string) => calls(folder).filter((one) => one === verb).length;

/** A connector trigger named `name` on `connector`, with the recorder's files as settings and more lines. */
export function trigger(name: string, connector: string, files: Files, ...more: string[]): string {
  return [
    `  ${name}:`,
    `    connector: ${connector}`,
    `    settings: { record: "${files.record}", fail: "${files.fail}", hold: "${files.hold}" }`,
    "    secrets: [RECORDER_TOKEN]",
    "    workflow: w",
    ...more.map((line) => `    ${line}`),
  ].join("\n");
}

/** The log's error lines. */
export const errors = async (s: Setup) => (await s.log()).filter((line) => line.outcome === "error");

/** Fires the trigger and makes its run done at once. */
export async function doneRun(s: Setup, name: string, id: string): Promise<string> {
  const run = await fire(s, name, id);
  runIs(s, run, "done", status(1, "done"));
  return run;
}

/**
 * Moves the clock to `ms` after T0 and ticks until `check` holds. A tick while the run's work of
 * the tick before is still under way starts nothing, so it ticks again.
 */
export async function tickUntil(s: Setup, ms: number, what: string, check: () => boolean): Promise<void> {
  await until(what, async () => {
    await tickAt(s, ms);
    return check();
  });
}

/** Whether the run's first report has failed `tries` times, or the recorder was sent a report. */
export const failedTries = (s: Setup, run: string, tries: number, files: Files) => followedRun(s, run)?.reports[0]?.tries === tries || sent(files).length > 0;

/** The report's retry waits: 10 seconds, 1, 5 and 15 minutes. */
export const WAITS = [10_000, 60_000, 300_000, 900_000];

/**
 * Asks describe for the run's reports five times from `start`, at the report's retry times, and
 * waits until the run is dropped or the recorder was sent a report since the start. Gives the time
 * after the last.
 */
export async function exhaust(s: Setup, run: string, start: number, files: Files): Promise<number> {
  const before = sent(files).length;
  const more = () => sent(files).length > before;
  let at = start;
  for (let ask = 1; ask <= 5; ask += 1) {
    const last = ask === 5;
    await tickUntil(s, at, `ask ${ask}`, () => (last ? followedRun(s, run) === undefined : followedRun(s, run)?.reports[0]?.tries === ask) || more());
    at += WAITS[ask - 1] ?? 0;
  }
  return at;
}
