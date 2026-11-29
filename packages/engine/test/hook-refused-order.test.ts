// A sous call that sous's own hook refused never reaches the endpoint. The turn's row still records
// it, in its place among the calls the endpoint recorded, by the order of the program's tool use
// ids, so the row keeps the order the calls came in.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionTools, StepEndpoint } from "../src/protocol/calls.js";
import { createStepSessions } from "../src/steps/step-session.js";

it("puts each call the hook refused in its place among the endpoint's calls, by tool use id", () => {
  let tools: SessionTools | undefined;
  const endpoint: StepEndpoint = {
    session(_ref, given) {
      tools = given;
      return { url: "/s", token: "t", instructions: "", close() {} };
    },
  };
  const ends = createStepSessions(endpoint).open({ label: "fix", callIndex: 0 } as never);
  const working = { status: "working" as const, message: "half done" };
  const done = { status: "done" as const, result: "Fixed." };
  tools?.onCall({ tool: "report", args: working, id: "a" });
  tools?.onCall({ tool: "report", args: done, id: "d" });

  ends.hookRefused({
    toolCalls: [
      { tool: "mcp__sous__report", id: "a", args: working },
      { tool: "mcp__sous__report", id: "b", args: done, subagent: "helper", hook: true },
      { tool: "Read", id: "c", args: {} },
      { tool: "mcp__sous__report", id: "d", args: done },
      { tool: "mcp__sous__report", id: "e", args: done, subagent: "helper", hook: true },
    ],
  });

  assert.deepEqual(
    ends.reports.calls.map((made) => [made.id, made.reply.accepted]),
    [
      ["a", true],
      ["b", false],
      ["d", true],
      ["e", false],
    ],
  );
});
