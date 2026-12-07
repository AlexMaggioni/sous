// The schedule's mark on a run: a run a schedule started names that schedule in its record, and
// `sous status` says so on its second line, with the cron minute in local time. The file runs in
// New York time, so the minute 20:00 UTC on 2026-12-06 reads as 15:00. Node reads TZ again when it
// changes.

process.env.TZ = "America/New_York";

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { statusJson, statusText } from "../src/show.js";
import { createRun, runPaths, type RunPaths, type RunRecord } from "../src/store.js";
import { promptTeam } from "../src/workflow.js";

const MARK = { project: "/work/app", workflow: "triager", minute: "2026-12-06T20:00:00.000Z" };

/**
 * Makes a done run on a new temp home, with `extra` on its record. The record's workflow is named
 * "inbox", not "triager", so the status line must take the name from the mark.
 */
function newRun(t: { after(fn: () => void): void }, extra: Partial<RunRecord>): RunPaths {
  const home = homePaths(mkdtempSync(join(tmpdir(), "sous-schedule-mark-")));
  t.after(() => rmSync(home.home, { recursive: true, force: true }));
  const id = "20261206-150000-mark";
  const run = runPaths(home, id);
  const record: RunRecord = { id, status: "done", createdAt: "2026-12-06T20:00:05.000Z", endedAt: "2026-12-06T20:01:00.000Z", projectDir: home.home, folder: home.home, place: "folder", workflow: { name: "inbox", file: join(home.home, "inbox.md") }, inputs: {}, brief: "Triage.", team: promptTeam(), agents: {}, result: "Triaged.", ...extra };
  createRun(run, record);
  return run;
}

test("a run a schedule started says so on the second line of sous status, in local time", (t) => {
  const run = newRun(t, { schedule: MARK });
  assert.equal(statusText(run).split("\n")[1], "Started by the schedule of triager at 2026-12-06 15:00.");
});

test("a run with no schedule has no such line", (t) => {
  const run = newRun(t, {});
  const text = statusText(run);
  assert.doesNotMatch(text, /Started by the schedule/);
  assert.match(text.split("\n")[1]!, /^folder: /);
});

test("sous status --json carries the schedule as the record has it", (t) => {
  const run = newRun(t, { schedule: MARK });
  assert.deepEqual(statusJson(run).schedule, MARK);
});
