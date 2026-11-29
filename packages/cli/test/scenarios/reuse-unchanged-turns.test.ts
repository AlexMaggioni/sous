// Turns the engine sends on the script's behalf keep their rows on `sous rerun --reuse` and
// `sous resume --latest`. A room's turns and a step's later turns come from the engine after an
// await, not from a line of the script, so they carry the call path of the script call that led to
// them: the talk, or the send. A turn whose call and inputs did not change replays its row, and
// only the turns an edit changed reach their program.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readState } from "@sous-run/engine/testing";
import { fakeWorld, type FakeLine, type FakeRule, type FakeWorld } from "../helpers/fake-world.js";
import { says } from "../helpers/room-calls.js";
import { killWorker } from "../helpers/worker.js";

/** A rule for the turns of the member `label`. */
const of = (label: string, rule: FakeRule): FakeRule => ({ system: `Task label: ${label}\\b`, ...rule });

/** a speaks to b in the send with `in` and in round 1. b decides once the goal asks for a shorter
 *  name, and until then asks a question. */
const ROOM_RULES: FakeRule[] = [
  of("a", { match: "Read the brief", ...says([["b", "Call it total."]], false) }),
  of("a", says([["b", "I still say total."]], false)),
  of("b", { match: "shorter", ...says([], true, { decision: { name: "sum" } }) }),
  of("b", says([["a", "Why total?"]], false, { decision: null })),
];

const SECOND_GOAL = "Now pick a shorter name.";
const EDITED_GOAL = "Now pick a shorter name, in one word.";

/** A room of a and b, b the decider: a send with `in`, one round, then a second talk with a goal.
 *  A code step after the room waits for a gate file, so a test can cut the run off there. */
const roomWorkflow = (secondGoal: string) => `export const meta = { name: 'words', description: 'A room, then a code step', place: 'none' }
const a = session({ label: 'a', model: 'claude/haiku' }), b = session({ label: 'b', model: 'codex/gpt-fake' })
const r = room({ name: 'naming', goal: 'Pick a name for the sum function.', members: [a, b], decider: b,
  schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } })
await a.send('Read the brief.', { in: r })
const first = await r.talk({ rounds: 1 })
const second = await r.talk({ goal: ${JSON.stringify(secondGoal)} })
await sh('while [ ! -f "$SOUS_PROJECT/gate" ]; do sleep 0.1; done', { label: 'hold' })
return { first, second }`;

/** The member a fake's turn line belongs to, from its system text. */
const labelOf = (line: FakeLine): string | undefined => /Task label: (\w+)/.exec(line.system ?? "")?.[1];

/** The fakes' turns since `from`, as "<label>: <last text>". */
function asked(world: FakeWorld, from: number): string[] {
  return world
    .log()
    .slice(from)
    .filter((line) => line.prompt !== undefined)
    .map((line) => `${labelOf(line)}: ${(Array.isArray(line.texts) ? line.texts : [line.prompt]).at(-1)}`);
}

/** Run a workflow to its end, and give its run id and result. */
async function runToEnd(world: FakeWorld, name: string): Promise<{ runId: string; result: unknown }> {
  const run = await world.sous("run", name, "--wait", "--json");
  assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
  return JSON.parse(run.stdout) as { runId: string; result: unknown };
}

describe("turns the engine sends keep their rows when the script did not change them", () => {
  it("rerun --reuse with no edit asks no program again for a room's turns", async (t) => {
    const world = fakeWorld(t, { rules: ROOM_RULES });
    world.workflow("words", roomWorkflow(SECOND_GOAL));
    writeFileSync(join(world.projectDir, "gate"), "");
    const first = await runToEnd(world, "words");
    const before = world.log().length;

    const rerun = await world.sous("rerun", first.runId, "--reuse", "--wait", "--json");

    assert.equal(rerun.code, 0, `${rerun.stdout}\n${rerun.stderr}`);
    assert.deepEqual(asked(world, before), [], "no turn reached its program again");
    const again = JSON.parse(rerun.stdout) as { runId: string; result: unknown };
    assert.deepEqual(again.result, first.result, "the rerun's result equals the first run's");
    const origins = (readState(world.paths, again.runId)?.calls ?? []).filter((call) => call.label === "a" || call.label === "b").map((call) => call.origin);
    assert.equal(origins.length, 5, "the send with `in` and the room's four turns");
    assert.deepEqual([...new Set(origins)], ["journal-replay"], "every agent call replays its row");
  });

  it("resume --latest after an edit of the second talk's goal asks only the second talk's turns", async (t) => {
    const world = fakeWorld(t, { rules: ROOM_RULES });
    world.workflow("words", roomWorkflow(SECOND_GOAL));
    const started = await world.sous("run", "words", "--json");
    assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
    const runId = (JSON.parse(started.stdout) as { runId: string }).runId;
    let holding = false;
    for (let i = 0; i < 600 && !holding; i++) {
      const step = await world.sous("step", runId, "hold", "--json");
      holding = step.code === 0 && (JSON.parse(step.stdout) as { status?: string }).status === "running";
      if (!holding) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(holding, "the room ended and the code step started");
    await killWorker(world, runId);

    world.workflow("words", roomWorkflow(EDITED_GOAL));
    writeFileSync(join(world.projectDir, "gate"), "");
    const before = world.log().length;
    const resumed = await world.sous("resume", runId, "--latest", "--wait", "--json");

    assert.equal(resumed.code, 0, `${resumed.stdout}\n${resumed.stderr}`);
    assert.deepEqual(asked(world, before).sort(), ["a: You have new messages.", "b: You have new messages."], "only the second talk's two turns ran again");
    const result = (JSON.parse(resumed.stdout) as { result: { second: { ended: string; decision: unknown } } }).result;
    assert.deepEqual([result.second.ended, result.second.decision], ["decided", { name: "sum" }]);
  });

  it("rerun --reuse keeps a step's later turn when only a later agent changed", async (t) => {
    const rules: FakeRule[] = [
      { match: "Do it", times: 1, calls: [{ tool: "report", args: { status: "working" } }] },
      { calls: [{ tool: "report", args: { status: "done", result: "ok" } }] },
    ];
    const workflow = (prompt: string) => `export const meta = { name: 'steps', description: 'A step of two turns, then an agent', place: 'none' }
const s = session({ label: 's', model: 'claude/haiku' })
const r = await s.send('Do it.', { until: 'done' })
const t = await agent(${JSON.stringify(prompt)}, { label: 't', model: 'claude/haiku' })
return { r, t }`;
    const world = fakeWorld(t, { rules });
    world.workflow("steps", workflow("First wording."));
    const first = await runToEnd(world, "steps");
    assert.equal(asked(world, 0).filter((turn) => turn.startsWith("s:")).length, 2, "the step took two turns");

    world.workflow("steps", workflow("Second wording."));
    const before = world.log().length;
    const rerun = await world.sous("rerun", first.runId, "--reuse", "--wait", "--json");

    assert.equal(rerun.code, 0, `${rerun.stdout}\n${rerun.stderr}`);
    assert.deepEqual(asked(world, before), ["t: Second wording."], "only the edited agent reached its program");
  });
});
