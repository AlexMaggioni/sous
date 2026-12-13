// The report target a trigger with no `report` key gets (triggers design 3.1 and 7): `source` when
// the source's connector reports, else `none`. The part asks the connector's describe for its
// verbs before the run's first report, through the trigger's lane. A connector with no report verb
// is sent nothing and logs nothing. A trigger that names its report target keeps sending, so its
// errors show. A describe that fails or hangs holds the reports and logs nothing per run, and is
// asked again at the report's retry times.
//
// The connectors and helpers are in helpers/report-default.ts.

import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Lanes, triggersPart } from "../src/index.js";
import { calls, count, doneRun, errors, exhaust, failedTries, npmFolder, POLL_ONLY, RECORDER, tickUntil, trigger, WAITS, wrap, wrapped } from "./helpers/report-default.js";
import { dropped, followedRun, open, quiet, recorderFiles, sent, tickAt, until } from "./helpers/reports.js";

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
  try {
    const first = await doneRun(s, "ticket", "d-1");
    await exhaust(s, first, 0, files);
    assert.deepEqual(sent(files), []);
    assert.equal(count(folder, "describe"), 5);
    const lines = await errors(s);
    assert.equal(lines.length, 1, JSON.stringify(lines));
    assert.equal(lines[0]!.run, first);
    assert.match(String(lines[0]!.why), /The describe broke\./);
    const second = await doneRun(s, "ticket", "d-2");
    const start = WAITS.reduce((sum, wait) => sum + wait, 0);
    await exhaust(s, second, start, files);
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
  const folder = wrap(RECORDER, npmFolder(s));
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
