// The schedules on Home and the schedule mark on a Run: homeOf's schedules, service and
// schedulesProblem, made from schedule-state.json at a given now, and runOf's schedule, from the
// run record's.

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homeOf, runOf } from "../src/api.js";
import { next } from "../src/cron.js";
import type { HomePaths } from "../src/home.js";
import { runPaths } from "../src/store.js";
import { cron } from "./helpers/cron.js";
import { block, flow, makeRun, place, projectFlow, turn } from "./helpers/page-schedules.js";

/** A fixed now, 07:00 local time on 7 December 2026. */
const NOW = new Date(2026, 11, 7, 7, 0);

/** The next minute the line fires after NOW, as an ISO time. */
const nextAfterNow = (line: string) => next(cron(line), NOW)!.toISOString();

const stateFile = (home: HomePaths) => join(home.home, "schedule-state.json");

/** Changes the entries of schedule-state.json by hand. */
function edit(home: HomePaths, change: (entries: Array<Record<string, unknown>>) => void): void {
  const data = JSON.parse(readFileSync(stateFile(home), "utf8")) as { schedules: Array<Record<string, unknown>> };
  change(data.schedules);
  writeFileSync(stateFile(home), JSON.stringify(data, null, 2));
}

test("with no schedule-state.json, Home has no schedules, no problem, and service is false", (t) => {
  const { home, billing } = place(t);
  const answer = homeOf(home, billing);
  assert.deepEqual(answer.schedules, []);
  assert.equal(answer.service, false);
  assert.equal("schedulesProblem" in answer, false);
});

test("a schedule turned on is one row, on, with its cron, its next time after now and its project", (t) => {
  const { home, billing } = place(t);
  const file = projectFlow(billing, "triager", flow(...block("0 9 * * *")));
  turn(home, "on", "triager", billing);

  const answer = homeOf(home, billing, false, NOW);
  assert.deepEqual(answer.schedules, [
    {
      project: { dir: billing, name: "billing-api" },
      workflow: "triager",
      file,
      cron: "0 9 * * *",
      state: "on",
      next: nextAfterNow("0 9 * * *"),
    },
  ]);
});

test("a schedule turned on and then off is not on Home", (t) => {
  const { home, billing } = place(t);
  projectFlow(billing, "triager", flow(...block("0 9 * * *")));
  turn(home, "on", "triager", billing);
  turn(home, "off", "triager", billing);

  assert.deepEqual(homeOf(home, billing, false, NOW).schedules, []);
});

test("a schedule whose file changed after it was turned on is held, with the hold's reason and no next time", (t) => {
  const { home, billing } = place(t);
  projectFlow(billing, "triager", flow(...block("0 9 * * *")));
  turn(home, "on", "triager", billing);
  projectFlow(billing, "triager", flow(...block("0 10 * * *")));

  const rows = homeOf(home, billing, false, NOW).schedules;
  assert.equal(rows?.length, 1);
  const [row] = rows;
  assert.equal(row?.state, "held");
  assert.match(row.held ?? "", /^The on: block of triager changed since it was turned on\. Run sous schedule on triager in .+ to accept it\.$/);
  assert.equal("next" in row, false);
});

test("a schedule-state.json that is not JSON never throws: Home has no schedules and its problem names the file", (t) => {
  const { home, billing } = place(t);
  writeFileSync(stateFile(home), "{ not json");

  const answer = homeOf(home, billing, false, NOW);
  assert.deepEqual(answer.schedules, []);
  assert.ok(answer.schedulesProblem?.includes(stateFile(home)), `the problem names ${stateFile(home)}: ${answer.schedulesProblem}`);
});

test("a row whose last run is gone or cannot be read has no lastRun, and one that reads has its status", (t) => {
  const { home, billing } = place(t);
  for (const name of ["gone", "garbled", "read"]) projectFlow(billing, name, flow(...block("0 9 * * *")));
  for (const name of ["gone", "garbled", "read"]) turn(home, "on", name, billing);
  makeRun(home, "r-read", billing);
  // A record that does not parse inside the runs folder already makes homeOf throw, in its own
  // list of runs. So only an entry's last run outside that folder reaches the unreadable branch,
  // and the id uses "..", which runPaths joins as it is, to put the record beside the runs folder.
  const garbled = "../garbled-runs/r-garbled";
  mkdirSync(runPaths(home, garbled).dir, { recursive: true });
  writeFileSync(runPaths(home, garbled).record, "{ not json");
  const lastRuns: Record<string, string> = { gone: "r-gone", garbled, read: "r-read" };
  edit(home, (entries) => {
    for (const entry of entries) entry.lastRun = lastRuns[String(entry.workflow)];
  });

  const rows = new Map(homeOf(home, billing, false, NOW).schedules.map((row) => [row.workflow, row]));
  assert.deepEqual([...rows.keys()].sort(), ["garbled", "gone", "read"]);
  assert.equal("lastRun" in rows.get("gone")!, false);
  assert.equal("lastRun" in rows.get("garbled")!, false);
  assert.deepEqual(rows.get("read")!.lastRun, { id: "r-read", status: "done" });
});

test("the rows go by next time, and held rows go last", (t) => {
  const { home, billing } = place(t);
  const lines: Record<string, string> = { changed: "0 6 * * *", nine: "0 9 * * *", eight: "0 8 * * *", half: "30 8 * * *" };
  for (const [name, line] of Object.entries(lines)) projectFlow(billing, name, flow(...block(line)));
  for (const name of Object.keys(lines)) turn(home, "on", name, billing);
  projectFlow(billing, "changed", flow(...block("0 5 * * *")));

  const rows = homeOf(home, billing, false, NOW).schedules;
  const byNext = ["nine", "eight", "half"].sort((a, b) => Date.parse(nextAfterNow(lines[a]!)) - Date.parse(nextAfterNow(lines[b]!)));
  assert.deepEqual(
    rows.map((row) => row.workflow),
    [...byNext, "changed"],
  );
  assert.deepEqual(
    rows.map((row) => row.state),
    ["on", "on", "on", "held"],
  );
});

test("a run started by a schedule has its schedule, and a run with none has no schedule key", (t) => {
  const { home, billing } = place(t);
  const mark = { project: billing, workflow: "triager", minute: "2026-12-07T00:00:00.000Z" };
  makeRun(home, "r-fired", billing, { schedule: mark });
  makeRun(home, "r-by-hand", billing);

  assert.deepEqual(runOf(home, "r-fired")?.schedule, mark);
  const byHand = runOf(home, "r-by-hand");
  assert.ok(byHand);
  assert.equal("schedule" in byHand, false);
});

test("homeOf gives service true when it is told a service is installed", (t) => {
  const { home, billing } = place(t);
  assert.equal(homeOf(home, billing, true).service, true);
});
