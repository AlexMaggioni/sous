// What an agent at work does now, as a run's row says it: the cases of the old cli's test of
// liveLine (sous 0.2.0's packages/cli/test/api.test.ts), carried with nowLine.

import assert from "node:assert/strict";
import { test } from "node:test";
import { nowLine } from "../src/now.js";

test("the now line words the latest tool call as E does, and any other tool as using <tool>", () => {
  // Claude Code writes a call's input as JSON. Codex writes its shell command's text as it is.
  const json = (input: Record<string, unknown>) => JSON.stringify(input);
  const cases: Array<[string, string, string]> = [
    ["Read", json({ file_path: "src/lib/date.test.ts" }), "reading src/lib/date.test.ts"],
    ["Write", json({ file_path: "src/webhooks/retry.ts", content: "export {};" }), "writing src/webhooks/retry.ts"],
    ["Edit", json({ file_path: "src/webhooks/retry.ts", old_string: "a", new_string: "b" }), "editing src/webhooks/retry.ts"],
    ["MultiEdit", json({ file_path: "src/lib/date.ts", edits: [{ old_string: "a", new_string: "b" }] }), "editing src/lib/date.ts"],
    ["Bash", json({ command: "pnpm test -- webhooks", description: "Run the webhook tests" }), "running pnpm test -- webhooks"],
    ["Grep", json({ pattern: "formatDay", path: "src" }), "searching formatDay"],
    ["Glob", json({ pattern: "src/**/*.test.ts" }), "searching src/**/*.test.ts"],
    ["WebFetch", json({ url: "https://nodejs.org/en/blog/release/v24.0.0", prompt: "What changed?" }), "fetching https://nodejs.org/en/blog/release/v24.0.0"],
    ["WebSearch", json({ query: "node 24 punycode" }), "searching the web for node 24 punycode"],
    ["Bash", "pnpm test", "running pnpm test"],
    ["mcp__linear__get_issue", json({ query: "TK-139" }), "using get_issue: TK-139"],
    ["TodoWrite", json({ todos: [] }), "using TodoWrite"],
  ];
  const lines: Parameters<typeof nowLine>[0] = [];
  for (const [index, [toolName, text, expected]] of cases.entries()) {
    lines.push({ role: "assistant", kind: "toolCall", toolName, text, at: 1000 + index, turn: 1 });
    assert.equal(nowLine(lines, 1), expected, toolName);
  }
});

test("the now line is the latest text of the turn that runs, on one line with its Markdown out, and before any line it starts its turn", () => {
  const said = { role: "assistant" as const, kind: "text" as const, text: "I **found** it.\n\nThe `formatDay` call drops the zone.", at: 1, turn: 2 };
  const earlier = { role: "assistant" as const, kind: "toolCall" as const, toolName: "Read", text: JSON.stringify({ file_path: "a.ts" }), at: 0, turn: 1 };
  assert.equal(nowLine([earlier, said], 2), "writing: I found it. The formatDay call drops the zone.");
  assert.equal(nowLine([earlier], 2), "starting its turn");
});
