// The report target a trigger with no `report` key gets (triggers design 3.1 and 7): `source` when
// the source's connector reports, else `none`. The part asks the connector's describe for its
// verbs before the run's first report, through the trigger's lane. A connector with no report verb
// is sent nothing and logs nothing. A trigger that names its report target keeps sending, so its
// errors show. A describe that fails or hangs holds the reports and logs nothing per run, and is
// asked again at the report's retry times.
//
// Each connector here is a folder whose program writes each verb it is called with into its
// calls.log, then runs the poll-only or the recorder fixture.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Lanes, triggersPart } from "../src/index.js";
import type { Setup } from "./helpers/part.js";
import { dropped, type Files, fire, followedRun, open, quiet, recorderFiles, runIs, sent, status, tickAt, until } from "./helpers/reports.js";

const POLL_ONLY = new URL("./fixtures/poll-only/connector.mjs", import.meta.url).href;
const RECORDER = new URL("./fixtures/recorder/connector.mjs", import.meta.url).href;

const folders: string[] = [];
after(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/**
 * Writes into `folder` a connector that appends each verb it is called with to calls.log, then
 * runs the program at `inner`. While describe-fail is in the folder, its describe fails; while
 * describe-hang is, its describe waits.
 */
function wrap(inner: string, folder: string): string {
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
function wrapped(inner: string): string {
  const folder = mkdtempSync(join(tmpdir(), "sous-report-default-"));
  folders.push(folder);
  return wrap(inner, folder);
}

/** The verbs the connector in `folder` was called with, in order. */
function calls(folder: string): string[] {
  const path = join(folder, "calls.log");
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
}

const count = (folder: string, verb: string) => calls(folder).filter((one) => one === verb).length;

/** A connector trigger named `name` on `connector`, with the recorder's files as settings and more lines. */
function trigger(name: string, connector: string, files: Files, ...more: string[]): string {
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
const errors = async (s: Setup) => (await s.log()).filter((line) => line.outcome === "error");

/** Fires the trigger and makes its run done at once. */
async function doneRun(s: Setup, name: string, id: string): Promise<string> {
  const run = await fire(s, name, id);
  runIs(s, run, "done", status(1, "done"));
  return run;
}

/**
 * Moves the clock to `ms` after T0 and ticks until `check` holds. A tick while the run's work of
 * the tick before is still under way starts nothing, so it ticks again.
 */
async function tickUntil(s: Setup, ms: number, what: string, check: () => boolean): Promise<void> {
  await until(what, async () => {
    await tickAt(s, ms);
    return check();
  });
}

/** Whether the run's first report has failed `tries` times, or the recorder was sent a report. */
const failedTries = (s: Setup, run: string, tries: number, files: Files) => followedRun(s, run)?.reports[0]?.tries === tries || sent(files).length > 0;

test("a connector with no report verb, on a trigger with no report key, is sent no report and logs no error", async () => {
  const folder = wrapped(POLL_ONLY);
  const s = await open(triggersPart, [trigger("quiet", folder, recorderFiles())]);
  try {
    const run = await doneRun(s, "quiet", "d-1");
    await tickAt(s, 0);
    await until("the run's reports dropped or sent", () => followedRun(s, run) === undefined || count(folder, "report") > 0);
    await tickAt(s, 3000);
    await quiet();
    assert.equal(count(folder, "report"), 0, `the connector was called with ${calls(folder).join(", ")}`);
    assert.deepEqual(await errors(s), []);
    assert.equal(followedRun(s, run), undefined);
  } finally {
    await s.close();
  }
});

test("a connector that reports, on a trigger with no report key, is asked its verbs, then sent started and done", async () => {
  const folder = wrapped(RECORDER);
  const files = recorderFiles();
  const s = await open(triggersPart, [trigger("ticket", folder, files)]);
  try {
    const run = await doneRun(s, "ticket", "d-1");
    await tickAt(s, 0);
    await until("two reports", () => sent(files).length === 2);
    assert.deepEqual(sent(files).map((one) => one.status), ["started", "done"]);
    assert.deepEqual(calls(folder), ["describe", "report", "report"]);
    assert.deepEqual(await errors(s), []);
    await dropped(s, run);
  } finally {
    await s.close();
  }
});

test("a trigger that names its report target sends to a connector with no report verb, and logs its errors", async () => {
  const quietFolder = wrapped(POLL_ONLY);
  const toldFolder = wrapped(POLL_ONLY);
  const namedSource = wrapped(POLL_ONLY);
  const namedTarget = wrapped(POLL_ONLY);
  const files = recorderFiles();
  const s = await open(triggersPart, [
    trigger("quiet", quietFolder, files),
    trigger("told", toldFolder, files, "report: source"),
    trigger("named", namedSource, files, `report: { to: ${namedTarget} }`),
  ]);
  try {
    const quietRun = await doneRun(s, "quiet", "d-1");
    const toldRun = await doneRun(s, "told", "d-2");
    const namedRun = await doneRun(s, "named", "d-3");
    await tickAt(s, 0);
    await until("an error of each named target", async () => {
      const runs = new Set((await errors(s)).map((line) => line.run));
      return runs.has(toldRun) && runs.has(namedRun);
    });
    await until("the quiet run's reports dropped or sent", () => followedRun(s, quietRun) === undefined || count(quietFolder, "report") > 0);
    await quiet();
    assert.equal(count(quietFolder, "report"), 0, `the quiet connector was called with ${calls(quietFolder).join(", ")}`);
    assert.ok(count(toldFolder, "report") > 0);
    assert.ok(count(namedTarget, "report") > 0);
    assert.equal(count(namedSource, "report"), 0);
    // A trigger that names its target is never asked its verbs.
    assert.equal(count(toldFolder, "describe"), 0);
    assert.equal(count(namedTarget, "describe"), 0);
    const lines = await errors(s);
    assert.ok(lines.every((line) => line.run !== quietRun));
    for (const line of lines) assert.match(String(line.why), /report/);
  } finally {
    await s.close();
  }
});

test("a describe that fails holds the reports with no log line, and they go once it answers", async () => {
  const folder = wrapped(RECORDER);
  writeFileSync(join(folder, "describe-fail"), "");
  const files = recorderFiles();
  const s = await open(triggersPart, [trigger("ticket", folder, files)]);
  try {
    const run = await doneRun(s, "ticket", "d-1");
    await tickUntil(s, 0, "the first ask", () => failedTries(s, run, 1, files));
    await quiet();
    assert.deepEqual(sent(files), []);
    assert.deepEqual(await errors(s), []);
    // Before its retry time, describe is not asked again.
    await tickAt(s, 5000);
    await quiet();
    assert.equal(count(folder, "describe"), 1);
    rmSync(join(folder, "describe-fail"));
    await tickUntil(s, 10_000, "two reports", () => sent(files).length === 2);
    assert.deepEqual(sent(files).map((one) => one.status), ["started", "done"]);
    assert.deepEqual(calls(folder), ["describe", "describe", "report", "report"]);
    assert.deepEqual(await errors(s), []);
    await dropped(s, run);
  } finally {
    await s.close();
  }
});

test("a describe that passes its time limit holds the reports with no log line, and they go once it answers", async () => {
  const folder = wrapped(RECORDER);
  writeFileSync(join(folder, "describe-hang"), "");
  const files = recorderFiles();
  const s = await open(triggersPart, [trigger("ticket", folder, files)], { describeLimitMs: 300 });
  try {
    const run = await doneRun(s, "ticket", "d-1");
    await tickUntil(s, 0, "the first ask", () => failedTries(s, run, 1, files));
    assert.deepEqual(sent(files), []);
    assert.deepEqual(await errors(s), []);
    rmSync(join(folder, "describe-hang"));
    await tickUntil(s, 10_000, "two reports", () => sent(files).length === 2);
    assert.deepEqual(sent(files).map((one) => one.status), ["started", "done"]);
    assert.deepEqual(await errors(s), []);
  } finally {
    rmSync(join(folder, "describe-hang"), { force: true });
    await s.close();
  }
});

test("a describe that fails at every ask drops the run's reports, with one error line for the connector", async () => {
  const folder = wrapped(RECORDER);
  writeFileSync(join(folder, "describe-fail"), "");
  const files = recorderFiles();
  const s = await open(triggersPart, [trigger("ticket", folder, files)]);
  // The report's retry waits: 10 seconds, 1, 5 and 15 minutes.
  const waits = [10_000, 60_000, 300_000, 900_000];
  /** Asks describe for the run's reports five times from `start`, and waits until the run is dropped. */
  async function exhaust(run: string, start: number): Promise<void> {
    let at = start;
    for (let ask = 1; ask <= 5; ask += 1) {
      const last = ask === 5;
      await tickUntil(s, at, `ask ${ask}`, () => (last ? followedRun(s, run) === undefined || sent(files).length > 0 : failedTries(s, run, ask, files)));
      at += waits[ask - 1] ?? 0;
    }
  }
  try {
    const first = await doneRun(s, "ticket", "d-1");
    await exhaust(first, 0);
    assert.deepEqual(sent(files), []);
    assert.equal(count(folder, "describe"), 5);
    const lines = await errors(s);
    assert.equal(lines.length, 1, JSON.stringify(lines));
    assert.equal(lines[0]!.run, first);
    assert.match(String(lines[0]!.why), /The describe broke\./);
    const second = await doneRun(s, "ticket", "d-2");
    const start = waits.reduce((sum, wait) => sum + wait, 0);
    await exhaust(second, start);
    assert.deepEqual(sent(files), []);
    assert.equal(count(folder, "describe"), 10);
    assert.equal((await errors(s)).length, 1);
  } finally {
    await s.close();
  }
});

test("a local connector folder is asked its verbs for each run, so a report verb added on disk counts", async () => {
  const folder = wrapped(POLL_ONLY);
  const files = recorderFiles();
  const s = await open(triggersPart, [trigger("ticket", folder, files)]);
  try {
    const first = await doneRun(s, "ticket", "d-1");
    await tickAt(s, 0);
    await until("the first run's reports dropped or sent", () => followedRun(s, first) === undefined || count(folder, "report") > 0);
    assert.equal(count(folder, "report"), 0, `the connector was called with ${calls(folder).join(", ")}`);
    wrap(RECORDER, folder);
    const second = await doneRun(s, "ticket", "d-2");
    await tickUntil(s, 3000, "two reports", () => sent(files).length === 2);
    assert.deepEqual(sent(files).map((one) => [one.run, one.status]), [
      [second, "started"],
      [second, "done"],
    ]);
    assert.equal(count(folder, "describe"), 2);
  } finally {
    await s.close();
  }
});

test("an npm connector at an exact version is asked its verbs once for the part's life", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [trigger("ticket", "wrapped@1.0.0", files)]);
  const folder = wrap(RECORDER, join(s.home, "connectors", "wrapped@1.0.0", "node_modules", "wrapped"));
  try {
    const first = await doneRun(s, "ticket", "d-1");
    const second = await doneRun(s, "ticket", "d-2");
    await tickAt(s, 0);
    await until("four reports", () => sent(files).length === 4);
    const third = await doneRun(s, "ticket", "d-3");
    await tickUntil(s, 3000, "six reports", () => sent(files).length === 6);
    assert.deepEqual(new Set(sent(files).map((one) => one.run)), new Set([first, second, third]));
    assert.equal(count(folder, "describe"), 1);
    assert.deepEqual(await errors(s), []);
  } finally {
    await s.close();
  }
});

test("describe waits in the trigger's lane behind its other connector calls", async () => {
  const folder = wrapped(RECORDER);
  const files = recorderFiles();
  const lanes = new Lanes();
  const s = await open(triggersPart, [trigger("ticket", folder, files)], { lanes });
  let release = () => {};
  const held = lanes.run(`${s.hash}-ticket`, () => new Promise<void>((done) => (release = done)));
  try {
    await doneRun(s, "ticket", "d-1");
    await tickAt(s, 0);
    await quiet();
    assert.deepEqual(calls(folder), []);
    release();
    await held;
    await until("two reports", () => sent(files).length === 2);
    assert.deepEqual(calls(folder), ["describe", "report", "report"]);
  } finally {
    release();
    await s.close();
  }
});
