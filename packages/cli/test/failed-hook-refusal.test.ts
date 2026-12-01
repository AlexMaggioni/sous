// A call that sous's PreToolUse hook refused counts on a step that failed, as on a step that ended
// well. On the fake Claude Code a subagent reports done, the hook refuses the report, and the
// step's turn then fails after a refused stop. With retries 0 the run pauses on the failure.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { runPage, stepDetail } from "../src/serve/runs.js";
import { fakeWorld, type FakeRule } from "./helpers/fake-world.js";

const RULES: FakeRule[] = [
  {
    match: "^Fix add",
    calls: [],
    answer: "A helper looked at it.",
    subagent: { type: "general-purpose", description: "Fix add", calls: [{ tool: "report", args: { status: "done", result: "Fixed by the helper." } }], text: "I reported done." },
  },
  { match: "^Stop hook feedback", calls: [], answer: "I will not.", stop: "refusal" },
];

describe("a hook-refused call of a step that failed", () => {
  it("a subagent's report the hook refused, then a failed turn, counts one refused call and shows the call on the page", async (t) => {
    const world = fakeWorld(t, { rules: RULES });
    world.workflow(
      "failing",
      `export const meta = { name: 'failing', description: 'A step that fails', place: 'none' }
return await agent('Fix add in calc.js.', { label: 'fix', model: 'claude/haiku', retries: 0 })`,
    );
    const run = await world.sous("run", "failing", "--wait", "--json");
    assert.equal((JSON.parse(run.stdout) as { status?: string }).status, "paused", run.stdout);
    const runId = listRecords(world.paths)[0]!.runId;

    assert.deepEqual(runPage(world.paths, runId).steps.at(-1)?.recoveries, { refusedStops: 1, statusQuestions: 0, refusedCalls: 1 });
    const detail = stepDetail(world.paths, runId, "fix");
    const subagent = detail.subagents?.[0]?.id;
    assert.ok(subagent, `the step lists its subagent: ${JSON.stringify(detail.subagents)}`);
    assert.deepEqual(
      (detail.sousCalls ?? []).map((call) => [call.tool, call.accepted, call.code, call.subagent]),
      [["report", false, "subagent", subagent]],
    );
  });
});
