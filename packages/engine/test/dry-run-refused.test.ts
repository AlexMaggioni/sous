// A stand-in's turn whose every report sous refused fails the step with the last refusal's text,
// so the dry run's reason says what did not fit, not that the turn gave no value.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PERSON, testHome } from "../src/testing.js";
import { WORDS } from "../src/protocol/words.js";
import { dryRun } from "../src/workflows/dry-run.js";

const PLAN = { type: "object", properties: { steps: { type: "array", items: { type: "string" } }, ok: { type: "boolean" } }, required: ["steps", "ok"] };
const DESIGN = { type: "object", properties: { design: { type: "string" } }, required: ["design"] };

/** The dry run of one workflow, with the stand-ins' answers. */
async function dryOf(source: string, answers: Record<string, unknown>) {
  const { paths, projectDir } = testHome({ refused: `export const meta = { name: 'refused', description: 'refused reports' }\n${source}` });
  return dryRun(paths, { who: PERSON, workflow: "refused", projectDir, inputs: {}, answers });
}

describe("a turn whose reports were all refused", () => {
  it("fails the step with the refusal that names the misfit field", async () => {
    const dry = await dryOf(`return await agent('Plan it.', { label: 'planner', schema: ${JSON.stringify(PLAN)} })`, { planner: { steps: "one", ok: true } });
    assert.notEqual(dry.status, "completed");
    assert.ok(dry.reason?.includes(WORDS.refusals.bad_result), dry.reason);
    assert.match(dry.reason ?? "", /steps/, "the reason names the field that did not fit");
    assert.doesNotMatch(dry.reason ?? "", /strict JSON/);
  });

  it("fails an until-done step whose done result does not fit its schema", async () => {
    const dry = await dryOf(`return await agent('Build it.', { label: 'builder', until: 'done', schema: ${JSON.stringify(PLAN)} })`, {
      builder: { status: "done", result: { steps: ["x"], ok: "maybe" } },
    });
    assert.notEqual(dry.status, "completed");
    assert.ok(dry.reason?.includes(WORDS.refusals.bad_result), dry.reason);
    assert.match(dry.reason ?? "", /ok/, "the reason names the field that did not fit");
  });

  it("fails the turn of a step with questions off that asks, and the retry goes on", async () => {
    // A stand-in plays a status other than done once, so the step's retry reports done.
    const dry = await dryOf(`return await agent('Do it.', { label: 'quiet', until: 'done', ask: false })`, { quiet: "question" });
    assert.equal(dry.status, "completed", dry.reason);
    const replies = (dry.reports ?? []).map((call) => (call.reply.accepted ? "accepted" : call.reply.code));
    assert.deepEqual(replies, ["ask_off", "accepted"], "the refused turn failed and the retry reported");
    assert.equal(dry.reports?.[0]?.reply.text, WORDS.refusals.ask_off);
  });

  it("fails a room's decider whose report does not fit the decider's result", async () => {
    const dry = await dryOf(
      `const a = session({ label: 'a' }), b = session({ label: 'b' })
const r = await room({ goal: 'Agree.', members: [a, b], decider: b, schema: ${JSON.stringify(DESIGN)} }).talk()
return r.decision`,
      { b: { messages: [] } },
    );
    assert.notEqual(dry.status, "completed");
    assert.ok(dry.reason?.includes(WORDS.refusals.bad_result), dry.reason);
    assert.match(dry.reason ?? "", /decision/, "the reason names the field that did not fit");
  });
});
