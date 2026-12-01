// A Claude Code step with no protocol and an allow list: its PreToolUse hook passes the tools that
// start a subagent, hand its work back, or find a deferred tool, whatever the list says, and still
// refuses a tool the list leaves out.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";

const ROOT = caseRoot("claude-hook-lists");

interface Line {
  preToolUse?: { tool: string; denied: boolean };
}

for (const mode of ["auto", "bypassPermissions"]) {
  test(`passes Agent, Task, SubagentHandback and ToolSearch on a step with no protocol and an allow list in ${mode}`, async () => {
    const calls = [
      { tool: "Agent", args: { description: "Look", prompt: "Look around." } },
      { tool: "Task", args: { description: "Look", prompt: "Look around." } },
      { tool: "SubagentHandback", args: {} },
      { tool: "ToolSearch", args: { query: "select:Read" } },
      { tool: "Write", args: { file_path: "out.txt", content: "written" } },
    ];
    const c = fakeCase(ROOT, "claude", [{ match: "^Look", answer: "Looked.", calls }]);
    await createHarness("claude", c.options).run(c.step({ prompt: "Look around.", mode, tools: { allow: ["Read", "Task"] } }));
    const asked = (c.lines() as Line[]).flatMap((line) => (line.preToolUse ? [{ tool: line.preToolUse.tool, denied: line.preToolUse.denied }] : []));
    assert.deepEqual(asked, [
      { tool: "Agent", denied: false },
      { tool: "Task", denied: false },
      { tool: "SubagentHandback", denied: false },
      { tool: "ToolSearch", denied: false },
      { tool: "Write", denied: true },
    ]);
  });
}
