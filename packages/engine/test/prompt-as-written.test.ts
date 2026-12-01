// A step's prompt reaches the program as the same bytes a person types in a session opened by
// hand. The step's label goes in the system text, which stays the same on every turn of one
// session, after sous's own system words. A resume's note, and a schema step's schema line, go
// apart from every prompt, plain or slash, as a text of its own before it. Codex reads no slash command from text, so
// there a skill's command goes as the skill's $ name.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Type } from "typebox";
import type { PlannedRequest } from "../src/steps/agent-run.js";
import { createSteps } from "../src/steps/steps.js";
import { runWorkflow } from "../src/workflow.js";
import { fakePlace, onFakes, plantSkill, routed, said, systemOf } from "./helpers/fake-steps.js";

for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[name];

const NOTE = "Use the v2 API this time.";
const SCHEMA = Type.Object({ ok: Type.Boolean() });
const SCHEMA_LINE = 'The result of mcp__sous__report must fit this JSON schema: {"type":"object","required":["ok"],"properties":{"ok":{"type":"boolean"}}}';
/** The system text of a step labeled impl that lists only the report tool. */
const IMPL_SYSTEM = [
  "Task label: impl",
  "",
  "You work as one step of a sous run. sous gives you the tool mcp__sous__report.",
  '- When the task is finished, call mcp__sous__report with status "done" and your result.',
  '- When you end a turn with work left, call mcp__sous__report with status "working" and say what is left.',
  '- When you need the person, call mcp__sous__report with status "question", or use your question tool.',
  "The last report of a turn is the one that counts. What you write as text is for the log.",
].join("\n");

for (const [harness, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-6.1-sol"],
] as const) {
  describe(`prompts as written on ${harness}`, () => {
    it("sends the prompt bytes exactly, with and without a schema", async () => {
      const place = fakePlace();
      plantSkill(place, "canary");
      const steps = createSteps(onFakes(place));
      const plain = "  Build part A.\n\nKeep the tests green.\n";
      const shaped = "/canary check the build";
      try {
        await steps.run(plain, routed(steps, { label: "builder", model }));
        await steps.run(shaped, routed(steps, { label: "reporter", model }, { schema: SCHEMA }));
        await steps.run("Say ok.", routed(steps, { label: "checker", model }, { schema: SCHEMA }));
      } finally {
        await steps.dispose();
      }
      const lines = place.lines();
      // A schema step's schema line is a text of its own before the prompt, which is the last text.
      const prompts = lines.map((line) => line.texts?.at(-1) ?? line.prompt);
      assert.equal(lines[0]?.texts, undefined);
      assert.deepEqual(lines[1]?.texts?.slice(0, -1), [SCHEMA_LINE]);
      assert.equal(prompts[0], plain);
      assert.equal(prompts[1], said(harness, shaped));
      assert.equal(prompts.at(-1), "Say ok.");
    });

    it("puts the label in the system text, the same on two turns of one kept session", async () => {
      const place = fakePlace();
      const agent = createSteps(onFakes(place));
      const script = `export const meta = { name: 'kept', description: 'two turns of one session' }
const impl = session({ label: 'impl', model: '${model}' })
phase('Build')
await impl.send('Build it.')
phase('Review')
await impl.send('Address the review.')
return 'done'`;
      try {
        const result = await runWorkflow(script, { agent, persistLogs: false });
        assert.equal(result.result, "done");
      } finally {
        await agent.dispose();
      }
      const [first, second] = place.lines();
      assert.equal(second?.sessionId, first?.sessionId, "the second step goes on in the first one's session");
      assert.equal(second?.resume, true);
      assert.equal(systemOf(first), IMPL_SYSTEM);
      assert.equal(systemOf(second), systemOf(first));
      assert.deepEqual([first?.prompt, second?.prompt], ["Build it.", "Address the review."]);
    });

    it("sends a note on a plain prompt as a text before it, and leaves the prompt as written", async () => {
      const place = fakePlace();
      const steps = createSteps(onFakes(place, { note: { text: NOTE } }));
      try {
        await steps.run("Build part A.", routed(steps, { label: "a", model }, { runId: "run-note", callIndex: 0, schema: SCHEMA }));
      } finally {
        await steps.dispose();
      }
      const lines = place.lines();
      assert.equal(lines.length, 1, "the note is no turn of its own");
      assert.deepEqual(lines[0]?.texts, [`${NOTE}\n\n${SCHEMA_LINE}`, "Build part A."]);
    });

    it("sends a note on a slash prompt as a text before it, in the same message", async () => {
      const place = fakePlace();
      plantSkill(place, "x");
      const steps = createSteps(onFakes(place, { note: { text: NOTE } }));
      try {
        await steps.run("/x run the check", routed(steps, { label: "a", model }, { runId: "run-note", callIndex: 0 }));
      } finally {
        await steps.dispose();
      }
      const lines = place.lines();
      assert.equal(lines.length, 1, "the note is no turn of its own");
      assert.deepEqual(lines[0]?.texts, [NOTE, said(harness, "/x run the check")]);
      // Claude Code reads a slash command only from the message's last text block.
      assert.equal(lines[0]?.texts?.at(-1), said(harness, "/x run the check"), "the command is the message's last text");
    });
  });
}

describe("prompts as written on a runner of its own", () => {
  it("gives the runner a plain prompt as written and its note apart", async () => {
    const seen: Array<{ prompt: string; request: PlannedRequest }> = [];
    const steps = createSteps({ cwd: process.cwd(), inner: { run: async (prompt, request) => (seen.push({ prompt, request }), "ok") }, note: { text: NOTE } });
    try {
      await steps.run("Build part A.", routed(steps, { label: "a" }, { runId: "run-note", callIndex: 0 }));
    } finally {
      await steps.dispose();
    }
    assert.equal(seen[0]?.prompt, "Build part A.");
    assert.equal(seen[0]?.request.note, NOTE);
  });

  it("gives the runner a slash prompt as written and its note apart", async () => {
    const seen: Array<{ prompt: string; request: PlannedRequest }> = [];
    const steps = createSteps({ cwd: process.cwd(), inner: { run: async (prompt, request) => (seen.push({ prompt, request }), "ok") }, note: { text: NOTE } });
    try {
      await steps.run("/x run the check", routed(steps, { label: "a" }, { runId: "run-note", callIndex: 0 }));
    } finally {
      await steps.dispose();
    }
    assert.equal(seen[0]?.prompt, "/x run the check");
    assert.equal(seen[0]?.request.note, NOTE);
  });
});
