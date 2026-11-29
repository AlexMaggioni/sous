// The dry run's stand-in agents answer through report, as a program on the protocol does. Each
// step's stand-in calls report once with "done" and a value made from the step's schema, and the
// step's result is that report's result. A room member's stand-in says once to all and reports
// done, and the decider reports a decision made from the room's schema. No program starts and no
// endpoint opens.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Check } from "typebox/value";
import { fabricateFromSchema } from "../src/fabricate.js";
import { PERSON, testHome } from "../src/testing.js";
import { dryRun } from "../src/workflows/dry-run.js";

const PLAN = { type: "object", properties: { steps: { type: "array", items: { type: "string" } }, ok: { type: "boolean" } }, required: ["steps", "ok"] };
const DESIGN = { type: "object", properties: { design: { type: "string" } }, required: ["design"] };

describe("the dry run's stand-ins", () => {
  it("the stand-in calls report done with a value that fits the step's schema", async () => {
    const { paths, projectDir } = testHome({
      steps: `export const meta = { name: 'steps', description: 'three kinds of step' }
const plan = await agent('Plan it.', { label: 'planner', schema: ${JSON.stringify(PLAN)} })
const done = await agent('Build it.', { label: 'builder', until: 'done', schema: ${JSON.stringify(PLAN)} })
const text = await agent('Write it.', { label: 'writer' })
return { plan, done, text }`,
    });
    const dry = await dryRun(paths, { who: PERSON, workflow: "steps", projectDir, inputs: {} });
    assert.equal(dry.status, "completed", dry.reason);
    assert.deepEqual(dry.agents, ["planner", "builder", "writer"]);
    const reports = dry.reports ?? [];
    assert.deepEqual(
      reports.map((call) => call.label),
      ["planner", "builder", "writer"],
      "each step's stand-in made one call",
    );
    for (const call of reports) {
      assert.equal(call.reply.accepted, true, `${call.label}: ${call.reply.text}`);
      assert.equal(call.args.status, "done", call.label);
    }
    const [planner, builder, writer] = reports;
    assert.ok(Check(PLAN, planner!.args.result), "the planner's result fits its schema");
    assert.ok(Check(PLAN, builder!.args.result), "the builder's result fits its schema");
    assert.equal(typeof writer!.args.result, "string", "a step with no schema reports a line of text");
    assert.deepEqual(dry.result, { plan: planner!.args.result, done: builder!.args.result, text: writer!.args.result });
  });

  it("an answer that does not fit the step's schema is refused with bad_result", async () => {
    const { paths, projectDir } = testHome({
      misfit: `export const meta = { name: 'misfit', description: 'a misfit answer' }
return await agent('Plan it.', { label: 'planner', schema: ${JSON.stringify(PLAN)} })`,
    });
    const dry = await dryRun(paths, { who: PERSON, workflow: "misfit", projectDir, inputs: {}, answers: { planner: { steps: "one", ok: true } } });
    const [call] = dry.reports ?? [];
    assert.ok(call, "the stand-in reported");
    assert.deepEqual(call.args, { status: "done", result: { steps: "one", ok: true } });
    assert.equal(call.reply.accepted, false);
    assert.equal(call.reply.accepted === false && call.reply.code, "bad_result");
    assert.match(call.reply.text, /steps/, "the reply names what did not fit");
  });

  it("a room decider's stand-in reports a decision from the room's schema", async () => {
    const { paths, projectDir } = testHome({
      decided: `export const meta = { name: 'decided', description: 'a dry room' }
const a = session({ label: 'a', model: 'claude/haiku' })
const b = session({ label: 'b', model: 'codex/gpt-fake' })
const r = await room({ goal: 'Agree on one design.', members: [a, b], decider: b, schema: ${JSON.stringify(DESIGN)} }).talk()
return { ended: r.ended, decision: r.decision }`,
    });
    const dry = await dryRun(paths, { who: PERSON, workflow: "decided", projectDir, inputs: {} });
    assert.equal(dry.status, "completed", dry.reason);
    const decider = (dry.reports ?? []).filter((call) => call.label === "b");
    assert.equal(decider.length, 1, "the decider reported once");
    const [report] = decider;
    assert.equal(report!.reply.accepted, true, report!.reply.text);
    assert.equal(report!.args.status, "done");
    const decision = (report!.args.result as { decision?: unknown }).decision;
    assert.ok(Check(DESIGN, decision), "the decision fits the room's schema");
    assert.deepEqual(decision, fabricateFromSchema(DESIGN, "b"), "the decision is made from the room's schema");
    assert.deepEqual(dry.result, { ended: "decided", decision });
  });

  it("a room member's stand-in says once to all and reports done", async () => {
    const { paths, projectDir } = testHome({
      members: `export const meta = { name: 'members', description: 'a dry room with no decider' }
const a = session({ label: 'a', model: 'claude/haiku' })
const b = session({ label: 'b', model: 'codex/gpt-fake' })
return await room({ goal: 'Agree on one design.', members: [a, b] }).talk()`,
    });
    const dry = await dryRun(paths, { who: PERSON, workflow: "members", projectDir, inputs: {} });
    assert.equal(dry.status, "completed", dry.reason);
    const talk = dry.result as { ended: string; rounds: number; transcript: Array<{ round: number; from: string; to: string; text: unknown }> };
    assert.deepEqual([talk.ended, talk.rounds], ["agreed", 1], "every member reported done in round 1");
    for (const label of ["a", "b"]) {
      const said = talk.transcript.filter((message) => message.from === label);
      assert.equal(said.length, 1, `${label} said once`);
      assert.deepEqual([said[0]!.round, said[0]!.to, typeof said[0]!.text], [1, "all", "string"], `${label} said to all`);
      const reports = (dry.reports ?? []).filter((call) => call.label === label);
      assert.deepEqual(
        reports.map((call) => [call.args, call.reply.accepted]),
        [[{ status: "done" }, true]],
        `${label} reported done once, with no result`,
      );
    }
  });
});
