// The deny entries Claude Code would take away from the model but the PreToolUse hook passes
// anyway: Agent, Task, SubagentHandback and ToolSearch on every step with the hook, and sous's own
// tools on a protocol step. They stay off the command line's --disallowedTools, with a note.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";

const ROOT = caseRoot("claude-deny-list");

interface Line {
  argv?: string[];
}

/** The --disallowedTools flag on the command line the fake got for its first turn. */
const disallowed = (c: { lines(): object[] }) => {
  const [line] = (c.lines() as Line[]).filter((entry) => entry.argv !== undefined);
  return line?.argv?.find((arg) => arg.startsWith("--disallowedTools="));
};

const PROTOCOL = { url: "http://127.0.0.1:9/mcp/x", token: "t", instructions: "You have one sous tool.", subagentRefusal: "No." };

test("leaves Agent and Task off --disallowedTools on a step with no protocol, and keeps a sous tool on it", async () => {
  const c = fakeCase(ROOT, "claude", [{ match: "^Look", answer: "Looked." }]);
  const result = await createHarness("claude", c.options).run(c.step({ prompt: "Look around.", tools: { deny: ["Write", "Agent", "Task(Explore)", "mcp__sous__report"] } }));
  assert.equal(disallowed(c), "--disallowedTools=Write,mcp__sous__report,AskUserQuestion");
  for (const entry of ["Agent", "Task(Explore)"]) {
    assert.ok(
      result.notes?.some((note) => note.includes(`deny entry ${entry} `) && note.includes("turned nothing off")),
      `notes: ${JSON.stringify(result.notes)}`,
    );
  }
});

test("leaves sous's own tools, Agent and ToolSearch off --disallowedTools on a protocol step", async () => {
  const c = fakeCase(ROOT, "claude", [{ match: "^Look", answer: "Looked." }]);
  const deny = ["Write", "mcp__sous__report", "mcp__sous", "Agent", "ToolSearch"];
  const result = await createHarness("claude", c.options).run(c.step({ prompt: "Look around.", tools: { deny }, protocol: PROTOCOL }));
  assert.equal(disallowed(c), "--disallowedTools=Write,AskUserQuestion");
  for (const entry of deny.slice(1)) {
    assert.ok(
      result.notes?.some((note) => note.includes(`deny entry ${entry} `) && note.includes("turned nothing off")),
      `notes: ${JSON.stringify(result.notes)}`,
    );
  }
});
