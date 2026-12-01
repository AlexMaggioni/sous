// A say or start the grant allows (DESIGN "Grants", decision 9). This build delivers a say (4c),
// so it accepts it, and the reply names the recipient. It starts helpers (stage 5), so it accepts
// the start too: the reply names the helper and says its result comes in a later turn, and the
// helper runs its prompt. Neither reply tells the agent its grant does not allow the call.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WORDS } from "../../src/protocol/words.js";
import { runOnEndpoint, scriptOf } from "../helpers/protocol-steps.js";

const MODEL = "claude/haiku";

/** The calls a fake's turn made, as its log line holds them. */
const callsOf = (line: object | undefined) => (line as { calls?: Array<{ tool: string; reply: { text?: string; isError?: boolean } }> } | undefined)?.calls ?? [];

describe("a say or start the grant allows", () => {
  it("a say is accepted, and a start is accepted with words that name the helper, which runs its prompt", async () => {
    const script = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}' })
const reviewer = session({ label: 'reviewer', model: '${MODEL}', can: { say: [lead], start: true } })
await lead.send('Plan the fix of add.')
return await reviewer.send('Review the plan.')`);
    const rules = [
      { system: "Task label: tester\\b", answer: "Tested." },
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
    assert.notEqual(say?.reply.isError, true, "this build delivers a say");
    assert.equal(say?.reply.text, WORDS.said(["lead"]));
    assert.equal(say?.reply.text, "Sent to lead. It reads it at the start of its next turn.");
    assert.notEqual(start?.reply.isError, true, "this build starts a helper");
    assert.equal(start?.reply.text, WORDS.started("tester"));
    assert.equal(start?.reply.text, "Started tester. Its result comes to you in a later turn, once you end this one with mcp__sous__report and status \"working\", so do not wait or sleep for it.");
    assert.ok(
      lines.some((line) => line.prompt.includes("Run the tests")),
      `the helper ran its prompt: ${JSON.stringify(lines.map((line) => line.prompt))}`,
    );
  });
});
