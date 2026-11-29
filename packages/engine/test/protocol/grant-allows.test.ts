// A say or start the grant allows (DESIGN "Grants", decision 9). This build delivers a say (4c),
// so it accepts it, and the reply names the recipient. It starts no helper yet (stage 5), so it
// refuses the start. That reply says the grant allows the call and this build does not carry it
// yet, and ends with the labels in reach, as every refused call's reply does. It never tells the
// agent its grant does not allow the call.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reachLine, WORDS } from "../../src/protocol/words.js";
import { runOnEndpoint, scriptOf } from "../helpers/protocol-steps.js";

const MODEL = "claude/haiku";

/** The calls a fake's turn made, as its log line holds them. */
const callsOf = (line: object | undefined) => (line as { calls?: Array<{ tool: string; reply: { text?: string; isError?: boolean } }> } | undefined)?.calls ?? [];

describe("a say or start the grant allows", () => {
  it("a say is accepted, and a start is refused with words that say this build does not carry it yet, and the labels in reach", async () => {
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
    assert.notEqual(say?.reply.isError, true, "this build delivers a say");
    assert.equal(say?.reply.text, WORDS.said(["lead"]));
    assert.equal(say?.reply.text, "Sent to lead. It reads it at the start of its next turn.");
    assert.equal(start?.reply.isError, true, "this build starts no helper yet");
    assert.equal(
      start?.reply.text,
      `sous refused this start because this build of sous does not start helpers yet, though your grant allows it. Do the work yourself, and report when it is done. ${reached}`,
    );
  });
});
