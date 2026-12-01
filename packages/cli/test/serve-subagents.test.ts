// What sous serve gives a step's panel of the program's own subagents: the subagents its row lists,
// and the subagent's id on each activity line that came from one. The steps run on the fake
// programs, whose subagent says one line and makes one tool call. Claude Code names a subagent's
// type and what it was asked. No Codex frame carries them, so a Codex child has its thread id alone.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { stepDetail } from "../src/serve/runs.js";
import { fakeWorld, type FakeRule } from "./helpers/fake-world.js";

const DONE = { tool: "report", args: { status: "done", result: "Fixed." } };
const FOUND = "The tests are in test/calc.";

const RULES: FakeRule[] = [
  {
    match: "^Fix add",
    calls: [DONE],
    answer: "Fixed.",
    subagent: { type: "Explore", description: "Find the tests", calls: [{ tool: "Glob", args: { pattern: "test/**" } }], text: FOUND },
  },
];

/** Runs one step whose program starts a subagent, and gives its run's id. */
async function ran(t: Parameters<typeof fakeWorld>[0], model: string) {
  const world = fakeWorld(t, { rules: RULES });
  world.workflow("fix", `export const meta = { name: 'fix', description: 'A step with a subagent', place: 'none' }
return await agent('Fix add in calc.js.', { label: 'fix', model: '${model}' })`);
  const run = await world.sous("run", "fix", "--wait", "--json");
  assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
  return { world, runId: listRecords(world.paths)[0]!.runId };
}

/** The journal row of the step "fix". */
const rowOf = (world: ReturnType<typeof fakeWorld>, runId: string) => readState(world.paths, runId)!.journal!.find((one) => one.call?.label === "fix")!;

for (const [program, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-fake"],
] as const) {
  describe(`sous serve's subagents on the fake ${program}`, () => {
    it("gives a step's panel the subagents of its row", async (t) => {
      const { world, runId } = await ran(t, model);
      const row = rowOf(world, runId);
      assert.equal(row.subagents?.length, 1, JSON.stringify(row));
      const [seen] = row.subagents!;
      const named = program === "claude" ? { type: "Explore", description: "Find the tests" } : {};
      assert.deepEqual(stepDetail(world.paths, runId, "fix").subagents, [{ id: seen!.id, ...named, ended: "completed" }]);
    });

    it("gives each activity line of a subagent its id", async (t) => {
      const { world, runId } = await ran(t, model);
      const id = rowOf(world, runId).subagents?.[0]?.id;
      assert.ok(id, "the step's row has a subagent");
      const { activity } = stepDetail(world.paths, runId, "fix");
      // The subagent's own words. On Claude Code the step's result of its Agent call quotes them too, as a line of the step's own.
      const found = activity.filter((line) => line.kind === "text" && line.text.includes(FOUND));
      assert.ok(found.length > 0, `the subagent's line shows: ${JSON.stringify(activity)}`);
      for (const line of found) assert.equal(line.subagent, id);
      const own = activity.filter((line) => line.text.includes("Fixed."));
      assert.ok(own.length > 0, `the step's own line shows: ${JSON.stringify(activity)}`);
      for (const line of own) assert.equal(line.subagent, undefined);
    });
  });
}
