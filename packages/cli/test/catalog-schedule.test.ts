// The schedule on a workflow's page: workflowView's schedule, made from the file's on: block and
// from the entries of schedule-state.json whose workflow resolves to the file from their project.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { workflowView } from "../src/catalog.js";
import { block, flow, homeFlow, makeRun, place, projectFlow, turn, type Place } from "./helpers/page-schedules.js";

/** A place where web is a known project too, through a run of its own. */
function known(t: { after(fn: () => void): void }): Place {
  const at = place(t);
  makeRun(at.home, "r-web", at.web);
  return at;
}

test("a project's workflow with an on: block and no entry has its schedule, with no rows and no command", (t) => {
  const { home, billing } = place(t);
  projectFlow(billing, "triager", flow(...block("0 9 * * *"), "  inputs: { label: ops }", "  hands_off: true", "  overseer: lead"));

  const view = workflowView(home, billing, "triager", billing);
  assert.deepEqual(view?.schedule, { cron: "0 9 * * *", said: "every day at 09:00", inputs: { label: "ops" }, handsOff: true, overseer: "lead", rows: [] });
});

test("a project's workflow turned on has one row, on, for its project", (t) => {
  const { home, billing } = place(t);
  const file = projectFlow(billing, "triager", flow(...block("0 9 * * *")));
  turn(home, "on", "triager", billing);

  const before = Date.now();
  const schedule = workflowView(home, billing, "triager", billing)?.schedule;
  assert.ok(schedule, "the workflow has a schedule");
  const [row, ...rest] = schedule.rows;
  assert.equal(rest.length, 0);
  assert.deepEqual(row?.project, { dir: billing, name: "billing-api" });
  assert.equal(row.workflow, "triager");
  assert.equal(row.file, file);
  assert.equal(row.state, "on");
  assert.ok(row.next && Date.parse(row.next) > before, `next ${row.next} is after the time of the call`);
  assert.equal("command" in schedule, false);
});

test("a workflow with no on: block has no schedule, beside one with a block that has one", (t) => {
  const { home, billing } = place(t);
  projectFlow(billing, "plain", flow());
  projectFlow(billing, "triager", flow(...block("0 9 * * *")));

  const plain = workflowView(home, billing, "plain", billing);
  assert.ok(plain);
  assert.equal("schedule" in plain, false);
  assert.ok(workflowView(home, billing, "triager", billing)?.schedule);
});

test("a home folder's workflow on in two projects shows the command to type in a project, and a row for each", (t) => {
  const { home, billing, web } = known(t);
  const file = homeFlow(home, "triager", flow(...block("0 9 * * *")));
  turn(home, "on", "triager", billing);
  turn(home, "on", "triager", web);

  const schedule = workflowView(home, billing, "triager", "~")?.schedule;
  assert.ok(schedule, "the workflow has a schedule");
  assert.equal(schedule.command, "sous schedule on triager");
  assert.deepEqual(
    schedule.rows.map((row) => [row.project, row.file, row.state]),
    [
      [{ dir: billing, name: "billing-api" }, file, "on"],
      [{ dir: web, name: "web" }, file, "on"],
    ],
  );
});

test("a project with its own file of the name drops its row from the home folder's workflow, and its own workflow has it", (t) => {
  const { home, billing, web } = known(t);
  homeFlow(home, "triager", flow(...block("0 9 * * *")));
  turn(home, "on", "triager", billing);
  turn(home, "on", "triager", web);
  const own = projectFlow(web, "triager", flow(...block("0 9 * * *")));

  const fromHome = workflowView(home, billing, "triager", "~")?.schedule;
  assert.deepEqual(
    fromHome?.rows.map((row) => row.project.dir),
    [billing],
  );
  const fromWeb = workflowView(home, billing, "triager", web)?.schedule;
  assert.deepEqual(
    fromWeb?.rows.map((row) => [row.project.dir, row.file]),
    [[web, own]],
  );
  assert.equal("command" in (fromWeb ?? {}), false);
});

test("a cron line said has no words for shows the line without said", (t) => {
  const { home, billing } = place(t);
  projectFlow(billing, "triager", flow(...block("0 9 * * 1,3")));

  const schedule = workflowView(home, billing, "triager", billing)?.schedule;
  assert.ok(schedule, "the workflow has a schedule");
  assert.equal(schedule.cron, "0 9 * * 1,3");
  assert.equal("said" in schedule, false);
});

test("a workflow whose on: block fails the check has no schedule, and the same file with a good block has one", (t) => {
  const { home, billing } = place(t);
  projectFlow(billing, "triager", flow(...block("0 9 * * *"), "  inputs: { nothing: 1 }"));
  const bad = workflowView(home, billing, "triager", billing);
  assert.ok(bad);
  assert.ok(bad.problems.some((problem) => problem.startsWith("on.inputs: ")), bad.problems.join("\n"));
  assert.equal("schedule" in bad, false);

  projectFlow(billing, "triager", flow(...block("0 9 * * *")));
  assert.ok(workflowView(home, billing, "triager", billing)?.schedule);
});

test("a schedule-state.json that cannot be read gives the schedule its problem and no rows", (t) => {
  const { home, billing } = place(t);
  projectFlow(billing, "triager", flow(...block("0 9 * * *")));
  const state = join(home.home, "schedule-state.json");
  writeFileSync(state, "{ not json");

  const schedule = workflowView(home, billing, "triager", billing)?.schedule;
  assert.ok(schedule, "the workflow has a schedule");
  assert.deepEqual(schedule.rows, []);
  assert.ok(schedule.problem?.includes(state), `the problem names ${state}: ${schedule.problem}`);
});
