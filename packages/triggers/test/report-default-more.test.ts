// More of the ask a trigger with no `report` key makes of its connector (triggers design 7): the
// line for a connector whose describe fails comes again once it has answered in between, a failed
// npm describe is not kept, a run still to ask is still to ask after a restart, and an npm
// connector not installed counts as a failed ask.

import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Part } from "@sous-run/sdk";
import { triggersPart } from "../src/index.js";
import { calls, count, doneRun, errors, exhaust, failedTries, npmFolder, POLL_ONLY, RECORDER, tickUntil, trigger, wrap, wrapped } from "./helpers/report-default.js";
import { dropped, followedRun, maker, open, quiet, recorderFiles, sent, T0, until } from "./helpers/reports.js";

test("a connector whose describe answers between two failing runs logs one line for each", async () => {
  const folder = wrapped(RECORDER);
  writeFileSync(join(folder, "describe-fail"), "");
  const files = recorderFiles();
  const s = await open(triggersPart, [trigger("ticket", folder, files)]);
  try {
    const first = await doneRun(s, "ticket", "d-1");
    let at = await exhaust(s, first, 0, files);
    assert.equal((await errors(s)).length, 1);
    rmSync(join(folder, "describe-fail"));
    const second = await doneRun(s, "ticket", "d-2");
    await tickUntil(s, at, "the second run's two reports", () => sent(files).length === 2);
    await dropped(s, second);
    writeFileSync(join(folder, "describe-fail"), "");
    const third = await doneRun(s, "ticket", "d-3");
    at = await exhaust(s, third, at + 1000, files);
    const lines = await errors(s);
    assert.deepEqual(
      lines.map((line) => line.run),
      [first, third],
    );
    assert.deepEqual(
      sent(files).map((one) => [one.run, one.status]),
      [
        [second, "started"],
        [second, "done"],
      ],
    );
  } finally {
    await s.close();
  }
});

test("an npm connector whose describe failed is asked again at the next try, and its reports go", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [trigger("ticket", "wrapped@1.0.0", files)]);
  const folder = wrap(RECORDER, npmFolder(s));
  writeFileSync(join(folder, "describe-fail"), "");
  try {
    const run = await doneRun(s, "ticket", "d-1");
    await tickUntil(s, 0, "the first ask", () => failedTries(s, run, 1, files));
    assert.deepEqual(sent(files), []);
    rmSync(join(folder, "describe-fail"));
    await tickUntil(s, 10_000, "two reports", () => sent(files).length === 2);
    assert.deepEqual(calls(folder), ["describe", "describe", "report", "report"]);
    assert.deepEqual(await errors(s), []);
  } finally {
    await s.close();
  }
});

test("a run whose describe failed before a restart asks again after it, and sends nothing to a connector with no report verb", async () => {
  const folder = wrapped(POLL_ONLY);
  writeFileSync(join(folder, "describe-fail"), "");
  const files = recorderFiles();
  const s = await open(triggersPart, [trigger("quiet", folder, files)]);
  let second: Part | undefined;
  try {
    const run = await doneRun(s, "quiet", "d-1");
    await tickUntil(s, 0, "the first ask", () => failedTries(s, run, 1, files));
    await s.part.stop();
    rmSync(join(folder, "describe-fail"));
    second = await maker(triggersPart)({ now: () => s.clock.now })({ url: s.engine.url, token: s.engine.token, home: s.home });
    const part = second;
    s.clock.now = new Date(T0.getTime() + 10_000);
    await until("the run's reports dropped or sent", async () => {
      await part.tick!();
      return followedRun(s, run) === undefined || count(folder, "report") > 0;
    });
    await quiet();
    assert.deepEqual(calls(folder), ["describe", "describe"]);
    assert.deepEqual(await errors(s), []);
  } finally {
    await second?.stop();
    await s.close();
  }
});

test("an npm connector not installed is a failed ask with no line, and the reports go once it is", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [trigger("ticket", "wrapped@1.0.0", files)]);
  try {
    const run = await doneRun(s, "ticket", "d-1");
    await tickUntil(s, 0, "the first ask", () => failedTries(s, run, 1, files));
    await quiet();
    assert.deepEqual(sent(files), []);
    assert.deepEqual(await errors(s), []);
    wrap(RECORDER, npmFolder(s));
    await tickUntil(s, 10_000, "two reports", () => sent(files).length === 2);
    assert.deepEqual(sent(files).map((one) => one.status), ["started", "done"]);
    assert.deepEqual(await errors(s), []);
    await dropped(s, run);
  } finally {
    await s.close();
  }
});
