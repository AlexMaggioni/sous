// Scenario 2, /goal holds a long task. A fixture repository has three stubbed functions and a test
// for each. One step sends `/goal every test in test/ passes`. The prompt reaches the program as
// written, so the program runs its goal loop: several model turns with the Stop hook's feedback
// between them, then one result. The turn carries no output schema, since a schema cuts the goal
// short. The agent reports done in the goal's last model turn, and the step returns its result
// with no turn of sous's own after it. The script's test command afterward exits 0. The fakes
// stand in for the programs: a goal rule plays the model turns, and writes the functions and
// reports in its last one.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { fakeWorld, type FakeLine, type FakeRule } from "../helpers/fake-world.js";
import { SOLVED, TEST_COMMAND, plantStubs } from "../helpers/stub-repo.js";

const OBJECTIVE = "every test in test/ passes";
const GOAL = `/goal ${OBJECTIVE}`;
const MET = "The goal is met: every test in test/ passes.";
const RESULT = "I wrote slug, clamp and total, and every test passes.";
/** The model turns the goal plays. */
const GOAL_TURNS = 3;

const RULES: FakeRule[] = [{ match: "^/goal ", slash: true, goal: GOAL_TURNS, files: SOLVED, answer: MET, calls: [{ tool: "report", args: { status: "done", result: RESULT } }] }];

/** The workflow: the tests before, the goal step, and the tests after. */
const script = (model: string) => `export const meta = { name: 'goal', description: 'A goal that holds a long task' }
const before = await sh(${JSON.stringify(TEST_COMMAND)}, { label: 'tests before', allowFail: true })
const result = await agent(${JSON.stringify(GOAL)}, { label: 'goal', model: '${model}' })
const after = await sh(${JSON.stringify(TEST_COMMAND)}, { label: 'tests after', allowFail: true })
return { result, before: before.code, after: after.code }`;

/** The output schema's property names a turn's program got, or null when it got none. */
const fields = (line: FakeLine) => {
  const schema = line.schema ?? null;
  return schema === null ? null : Object.keys((schema as { properties: object }).properties);
};

interface StepJson {
  calls: number;
  activity: Array<{ kind: string; text: string }>;
}

for (const [program, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-fake"],
] as const) {
  describe(`a /goal step on the fake ${program}`, () => {
    it("runs the goal's model turns as written with no schema, ends on the agent's report, and the tests pass after", async (t) => {
      const world = fakeWorld(t, { rules: RULES });
      plantStubs(world);
      world.workflow("goal", script(model));

      const run = await world.sous("run", "goal", "--wait", "--json");

      assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
      const records = listRecords(world.paths);
      assert.equal(records.length, 1);
      const runId = records[0]!.runId;
      const state = readState(world.paths, runId);
      assert.equal(state?.status, "completed");
      const value = (JSON.parse(run.stdout) as { result: { result: unknown; before: number; after: number } }).result;
      assert.notEqual(value.before, 0, "the tests passed before the goal ran");
      assert.deepEqual([value.result, value.after], [RESULT, 0]);

      // The prompt reaches the program as written, with no schema, and sous sends no turn after it.
      const lines = world.log();
      const turns = lines.filter((line) => line.prompt !== undefined);
      assert.deepEqual(
        turns.map((line) => [line.program, line.prompt, line.texts ?? null, fields(line), line.rule]),
        [[program, GOAL, null, null, 0]],
      );
      const [work] = turns;
      if (program === "codex") assert.equal(work!.objective, OBJECTIVE, "the goal went through thread/goal/set");
      assert.match(work!.system ?? "", /Task label: goal/);
      assert.equal(typeof work!.sessionId, "string");

      // The goal's model turns come after the prompt, in its session, and the report after them.
      const goals = lines.filter((line) => line.goal !== undefined);
      assert.deepEqual(
        goals.map((line) => [line.goal!.turn, line.sessionId]),
        Array.from({ length: GOAL_TURNS }, (_, at) => [at + 1, work!.sessionId]),
      );
      const report = lines.find((line) => line.calls !== undefined && line.prompt === undefined);
      assert.ok(report, JSON.stringify(lines));
      const order = [work!, ...goals, report].map((line) => lines.indexOf(line));
      assert.deepEqual(order, [...order].sort((a, b) => a - b));

      // The step is one journal row: the goal's one turn, which reported done.
      const rows = (state?.journal ?? []).filter((entry) => entry.call?.kind === "agent" && entry.call.label === "goal");
      assert.equal(rows.length, 1, JSON.stringify(state?.journal));
      assert.deepEqual(rows[0]!.result, { status: "done", result: RESULT, message: null });
      assert.equal(rows[0]!.session?.sessionId, work!.sessionId);

      // The step view shows the goal's model turns inside the one step.
      const step = await world.sous("step", runId, "goal", "--json", "--full");
      assert.equal(step.code, 0, `${step.stdout}\n${step.stderr}`);
      const view = JSON.parse(step.stdout) as StepJson;
      assert.equal(view.calls, 1);
      const said = view.activity.filter((entry) => entry.kind === "text").map((entry) => entry.text);
      const modelTurns = [...Array.from({ length: GOAL_TURNS - 1 }, (_, at) => `Working on the goal, model turn ${at + 1}.`), MET];
      assert.deepEqual(
        said.filter((text) => modelTurns.includes(text)),
        modelTurns,
        JSON.stringify(view.activity),
      );
    });
  });
}
