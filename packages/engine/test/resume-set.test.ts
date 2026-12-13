// sous resume --set (design 4.4), on the fakes with a real worker process: a resume's model and
// effort change the plan in run.json for the rest of the run, and the sessions run with them, while
// a harness, a step a --set cannot name and a wrong effort are refused and start nothing.

import assert from "node:assert/strict";
import { test } from "node:test";
import { resumeRun, stopRun } from "../src/control.js";
import type { AgentStep } from "../src/plan.js";
import { startRun } from "../src/dispatch.js";
import { readState } from "../src/store.js";
import { agent, exit, plan } from "./helpers/plan.js";
import { handoff, promptOf, world, type World } from "./helpers/world.js";

const RULES = [
  { match: "Build it\\.$", hold: "never-made", calls: [] },
  { match: "^Continue the task\\.$", calls: [handoff("Built.")] },
  { match: "Review it\\.$", calls: [handoff("Approved.")] },
];
const TWO = plan("w", [agent("build", "Build it.", { exits: [exit("review")], settings: { model: "sonnet" } }), agent("review", "Review it.")]);

/** Starts a run of TWO and stops it once its first turn has its message. */
async function stopped(w: World): Promise<string> {
  const { id } = startRun(w.home, TWO, { project: w.projectDir });
  await w.until("build's program to have its message", () => readState(w.run(id)).frames[""]?.sessions.build?.id !== undefined);
  assert.equal((await stopRun(w.home, id)).status, "stopped");
  return id;
}

test("a resume's --set changes model and effort in run.json for the rest of the run, and the sessions run with them", async (t) => {
  const w = world(t, RULES);
  const id = await stopped(w);
  await resumeRun(w.home, id, { set: ["model=opus", "review.effort=high"] });
  assert.equal(await w.settled(id), "done");

  const steps = w.record(id).plan.steps as AgentStep[];
  assert.deepEqual(
    steps.map((step) => [step.id, step.settings.model, step.settings.effort]),
    [
      ["build", "opus", undefined],
      ["review", "opus", "high"],
    ],
  );
  assert.deepEqual(
    w.turns().map((line) => [promptOf(line), line.model, line.effort]),
    [
      ["Build it.", "sonnet", null],
      ["Continue the task.", "opus", null],
      ["Review it.", "opus", "high"],
    ],
  );
});

test("a resume refuses a harness, a step a --set cannot name and a wrong effort, and starts nothing", async (t) => {
  const w = world(t, RULES);
  const id = await stopped(w);
  const refused: Array<[string, string]> = [
    ["harness=codex", "--set harness=codex: a session cannot move to another program, so sous resume takes model and effort only."],
    ["build.harness=claude", "--set build.harness=claude: a session cannot move to another program, so sous resume takes model and effort only."],
    ["deploy.model=opus", "--set deploy.model=opus: the run has no step deploy that a --set can name. The steps a --set can name: build and review."],
    ["effort=extreme", "--set effort=extreme: Claude Code has no effort extreme. It takes low, medium, high, xhigh, max."],
  ];
  for (const [set, message] of refused) await assert.rejects(resumeRun(w.home, id, { set: [set] }), { message }, set);
  assert.equal(w.record(id).status, "stopped");
  assert.equal((w.record(id).plan.steps[0] as AgentStep).settings.model, "sonnet");
  assert.equal(w.turns().length, 1);
});
