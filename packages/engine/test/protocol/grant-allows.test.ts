// A say or start the grant allows, before sous carries it (DESIGN "Grants", decision 9). This build
// delivers no say (4c) and starts no helper (stage 5), so it refuses the call. The reply says the
// grant allows the call and this build does not carry it yet, and ends with the labels in reach,
// as every refused call's reply does. It never tells the agent its grant does not allow the call.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reachLine } from "../../src/protocol/words.js";
import { runOnEndpoint, scriptOf } from "../helpers/protocol-steps.js";

const MODEL = "claude/haiku";

/** The calls a fake's turn made, as its log line holds them. */
const callsOf = (line: object | undefined) => (line as { calls?: Array<{ tool: string; reply: { text?: string; isError?: boolean } }> } | undefined)?.calls ?? [];

describe("a say or start the grant allows", () => {
  it("is refused with words that say this build does not carry it yet, and the labels in reach", async () => {
    const script = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}' })
const reviewer = session({ label: 'reviewer', model: '${MODEL}', can: { say: [lead], start: true } })
await lead.send('Plan the fix of add.')
return await reviewer.send('Review the plan.')`);
    const rules = [
      { match: "Plan the fix", answer: "Planned." },
      {
        match: "Review the plan",
        calls: [
          { tool: "say", args: { to: ["lead"], text: "The plan misses a test." } },
          { tool: "start", args: { name: "tester", prompt: "Run the tests." } },
          { tool: "report", args: { status: "done", result: "Reviewed." } },
        ],
        answer: "Reviewed.",
      },
    ];
    const { run, lines } = await runOnEndpoint(rules, script);
    assert.equal(run.result, "Reviewed.", run.logs.join("\n"));

    const [say, start] = callsOf(lines.find((line) => line.prompt.includes("Review the plan")));
    const reached = reachLine(["lead"]);
    assert.equal(say?.reply.isError, true, "this build delivers no say yet");
    assert.equal(
      say?.reply.text,
      `sous refused this message because this build of sous does not deliver messages between agents yet, though your grant allows this one. Finish your task without it, and put what you meant to say in your report. ${reached}`,
    );
    assert.equal(start?.reply.isError, true, "this build starts no helper yet");
    assert.equal(
      start?.reply.text,
      `sous refused this start because this build of sous does not start helpers yet, though your grant allows it. Do the work yourself, and report when it is done. ${reached}`,
    );
  });
});
