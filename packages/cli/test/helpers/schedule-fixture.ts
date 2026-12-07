// The schedules of the page's story (schedules PLAN.md gate 12), added to a fixture home
// (helpers/fixture-home.ts). In E's billing-api and web projects:
//
// - triager, a workflow of billing-api whose on: block has inputs and hands_off. Its schedule is on,
//   and a round fired it once, for the run TRIAGER_RUN, whose record has the schedule. The round ran
//   at the fixture's minute, the last 1 January 09:00 in local time, with the entry turned on the
//   minute before, so the entry's last run is TRIAGER_RUN.
// - nightly, a workflow of web whose schedule is held: it was turned on, then its on: block changed.
// - sweeper, a workflow of billing-api with an on: block and no entry, so its page offers Turn on.
//
// Each cron line fires only on 1 January, so the round of the story's sous serve starts nothing.
// The state comes from the code's own functions: sous schedule on through schedule(), and the round
// through round(). The fixture never writes the schedules' state file itself.

import assert from "node:assert/strict";
import { mock } from "node:test";
import { homePaths } from "../../src/home.js";
import { loadWorkflow } from "../../src/runs.js";
import { round } from "../../src/schedules.js";
import { appendBrief, appendMessage, createRun, markRead, readMessages, runPaths } from "../../src/store.js";
import { DONE } from "../../src/workflow.js";
import { fixtureHome, type Fixture } from "./fixture-home.js";
import { block, flow, projectFlow, turn } from "./page-schedules.js";

/** The cron line of each schedule: 09:00 on 1 January, which no test runs across. */
export const CRON = "0 9 1 1 *";
/** The cron line nightly's block changes to after it was turned on, which holds it. */
export const CHANGED_CRON = "30 9 1 1 *";
/** The run that triager's schedule started. */
export const TRIAGER_RUN = "r-6s0a";
/** What triager's run handed to done. */
export const TRIAGER_RESULT = "Two feature tickets need a label.";

export interface ScheduleFixture extends Fixture {
  /** The start of the minute the round fired triager for, the last 1 January 09:00 in local time, in milliseconds since the epoch. */
  minute: number;
}

/** The last 1 January 09:00 in local time at or before `now`. */
function lastFire(now: Date): number {
  const thisYear = new Date(now.getFullYear(), 0, 1, 9, 0);
  return thisYear.getTime() <= now.getTime() ? thisYear.getTime() : new Date(now.getFullYear() - 1, 0, 1, 9, 0).getTime();
}

/** Runs `write` with the clock at `ms`, so sous schedule on stamps that time. */
function at<T>(ms: number, write: () => T): T {
  mock.timers.enable({ apis: ["Date"], now: ms });
  try {
    return write();
  } finally {
    mock.timers.reset();
  }
}

/** triager's file: its on: block with inputs and hands_off. */
const TRIAGER = flow(...block(CRON), "  inputs: { label: feature }", "  hands_off: true");

/** A fixture home with the schedules of triager, nightly and sweeper. It closes when the test `t` ends. */
export async function scheduleFixture(t: { after(fn: () => void): void }): Promise<ScheduleFixture> {
  const fixture = fixtureHome(t);
  const home = homePaths(fixture.world.home);
  const billing = fixture.projects["billing-api"];
  const web = fixture.projects.web;
  const minute = lastFire(new Date());

  // triager: on since the minute before MINUTE, then fired by the round at MINUTE.
  projectFlow(billing, "triager", TRIAGER);
  at(minute - 60_000, () => turn(home, "on", "triager", billing));
  const started = await round(home, new Date(minute), {
    start(fire) {
      const loaded = loadWorkflow(fire.workflow, fire.on.inputs, fire.project, home.workflows);
      assert.ok(loaded?.workflow, `${fire.workflow} loads in ${fire.project}`);
      const run = runPaths(home, TRIAGER_RUN);
      const record = {
        id: TRIAGER_RUN,
        status: "done" as const,
        createdAt: fire.minute,
        endedAt: new Date(minute + 4 * 60_000).toISOString(),
        projectDir: fire.project,
        folder: fire.project,
        place: "folder" as const,
        workflow: { name: fire.workflow, file: loaded.file },
        inputs: loaded.inputs,
        brief: loaded.brief,
        team: loaded.workflow.team,
        agents: { scout: { program: "claude" as const } },
        result: TRIAGER_RESULT,
        handsOff: fire.on.handsOff,
        schedule: { project: fire.project, workflow: fire.workflow, minute: fire.minute },
      };
      createRun(run, record);
      at(minute, () => appendBrief(run, record));
      markRead(run, [readMessages(run)[0]!.seq]);
      at(minute + 4 * 60_000, () => appendMessage(run, "scout", DONE, TRIAGER_RESULT));
      return TRIAGER_RUN;
    },
  });
  assert.deepEqual(started, [TRIAGER_RUN], "The round fired triager once.");

  // nightly: on, then held by a change of its block.
  projectFlow(web, "nightly", flow(...block(CRON)));
  turn(home, "on", "nightly", web);
  projectFlow(web, "nightly", flow(...block(CHANGED_CRON)));

  // sweeper: a block and no entry.
  projectFlow(billing, "sweeper", flow(...block(CRON)));

  return { ...fixture, minute };
}
