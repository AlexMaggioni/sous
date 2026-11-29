// A turn's own note. sous's words for one turn, such as a room's rules and messages, go in the
// note block: the harness sends them as a text of their own before the prompt, and the prompt
// stays as written. The engine takes the note as a field scripts do not set. A turn with its own
// note and a resume's note gets one note, its own first. The journal row records the note, and the
// note stays out of the call's hash. What the script wrote for a room, such as its goal, counts in
// the hash of a send into it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Type } from "typebox";
import type { ResumeRow } from "../src/resume-rows.js";
import type { PlannedRequest } from "../src/steps/agent-run.js";
import { REPORT_PROMPT } from "../src/steps/answer.js";
import { createSteps } from "../src/steps/steps.js";
import { CONTINUE_PROMPT } from "../src/turns/status.js";
import { runWorkflow, type JournalEntry, type WorkflowRunOptions } from "../src/workflow.js";
import type { AgentSessionRef } from "../src/workflow-result.js";
import { fakePlace, onFakes, plantSkill, routed, said } from "./helpers/fake-steps.js";

for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[name];

const OWN = "Room text.";
const RESUME = "Use the v2 API this time.";
const SCHEMA = Type.Object({ ok: Type.Boolean() });

for (const [harness, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-6.1-sol"],
] as const) {
  describe(`a turn's own note on ${harness}`, () => {
    it("goes as a text before the prompt", async () => {
      const place = fakePlace();
      const steps = createSteps(onFakes(place));
      try {
        await steps.run("Build part A.", routed(steps, { label: "a", model }, { note: OWN }));
      } finally {
        await steps.dispose();
      }
      assert.deepEqual(place.lines().map((line) => line.texts), [[OWN, "Build part A."]]);
    });

    it("joins a resume's note as one note: its own, a blank line, then the resume's", async () => {
      const place = fakePlace();
      const steps = createSteps(onFakes(place, { note: { text: RESUME } }));
      try {
        await steps.run("Build part A.", routed(steps, { label: "a", model }, { runId: "run-note", callIndex: 0, note: OWN }));
      } finally {
        await steps.dispose();
      }
      assert.deepEqual(place.lines().map((line) => line.texts), [[`${OWN}\n\n${RESUME}`, "Build part A."]]);
    });

    it("goes before the continuation instruction in a continued session", async () => {
      const place = fakePlace();
      let first: AgentSessionRef | undefined;
      const before = createSteps(onFakes(place));
      try {
        await before.run("Build part A.", routed(before, { label: "a", model }, { onSessionOpen: (ref: AgentSessionRef) => (first ??= ref) }));
      } finally {
        await before.dispose();
      }
      assert.ok(first);
      const steps = createSteps(onFakes(place));
      try {
        await steps.run("Build part A.", routed(steps, { label: "a", model }, { continueFromSession: first, note: OWN }));
      } finally {
        await steps.dispose();
      }
      const lines = place.lines();
      assert.deepEqual([lines[1]?.resume, lines[1]?.sessionId], [true, first!.sessionId], "the second request continues the session");
      assert.deepEqual(lines[1]?.texts, [OWN, CONTINUE_PROMPT]);
    });

    it("goes with the work turn of a slash step, and the report turn gets one text", async () => {
      const place = fakePlace();
      plantSkill(place, "x");
      const steps = createSteps(onFakes(place));
      try {
        await steps.run("/x run the check", routed(steps, { label: "a", model }, { note: OWN, schema: SCHEMA }));
      } finally {
        await steps.dispose();
      }
      const lines = place.lines();
      assert.equal(lines.length, 2, `a work turn and a report turn: ${JSON.stringify(lines.map((line) => line.prompt))}`);
      assert.deepEqual(lines[0]?.texts, [OWN, said(harness, "/x run the check")]);
      assert.equal(lines[1]?.texts, undefined, "the report turn is one text");
      assert.ok(lines[1]?.prompt.startsWith(REPORT_PROMPT), `the report turn asks for the report:\n${lines[1]?.prompt}`);
      assert.ok(!lines[1]?.prompt.includes(OWN), "the report turn has no note");
    });
  });
}

describe("a turn's own note on a runner of its own", () => {
  it("reaches the runner apart from the prompt", async () => {
    const seen: Array<{ prompt: string; request: PlannedRequest }> = [];
    const steps = createSteps({ cwd: process.cwd(), inner: { run: async (prompt, request) => (seen.push({ prompt, request }), "ok") } });
    try {
      await steps.run("Build part A.", routed(steps, { label: "a" }, { note: OWN }));
    } finally {
      await steps.dispose();
    }
    assert.equal(seen[0]?.prompt, "Build part A.");
    assert.equal(seen[0]?.request.note, OWN);
  });
});

describe("a turn's own note in the engine", () => {
  /** A room whose goal goes in the note of a's send, and a's prompt. */
  const script = (goal: string) => `export const meta = { name: 'noted', description: 'one send in a room' }
const a = session({ label: 'a', model: 'claude/haiku' })
const b = session({ label: 'b', model: 'claude/haiku' })
const r = room({ name: 'word', goal: ${JSON.stringify(goal)}, members: [a, b] })
await a.send('Build part A.', { in: r })
return 'sent'`;

  /** Runs the script with `goal` and gives the send's journal row and the fake's line. */
  async function sent(goal: string, extra: Partial<WorkflowRunOptions> = {}) {
    const place = fakePlace([{ match: "Build part A", answer: { messages: [], done: true } }]);
    const journal: JournalEntry[] = [];
    const agent = createSteps(onFakes(place));
    try {
      const result = await runWorkflow(script(goal), { agent, persistLogs: false, cwd: place.cwd, onAgentJournal: (entry) => journal.push(entry), ...extra });
      assert.equal(result.result, "sent", result.logs.join("\n"));
    } finally {
      await agent.dispose();
    }
    const [line] = place.lines();
    assert.equal(line?.texts?.length, 2, `the send has a note and a prompt: ${JSON.stringify(line?.texts)}`);
    assert.equal(line?.texts?.[1], "Build part A.");
    assert.equal(journal.length, 1);
    assert.equal(journal[0]?.note, line?.texts?.[0], "the row records the note sent with its turn");
    return { row: journal[0]!, note: line!.texts![0]! };
  }

  it("is recorded on the journal row, and the room's goal counts in the call's hash", async () => {
    const goals = ["Agree on a plan.", "Agree on a name."];
    const rows = [];
    for (const goal of goals) {
      const { row, note } = await sent(goal);
      assert.ok(note.includes(`Goal:\n${goal}`), `the note holds the room's goal:\n${note}`);
      rows.push(row);
    }
    assert.notEqual(rows[0]!.note, rows[1]!.note, "the notes differ");
    assert.notEqual(rows[0]!.hash, rows[1]!.hash, "the script changed the room's goal, so the send hashes apart");
  });

  it("stays out of the call's hash: other words for the room's text hash the same", async () => {
    const goal = "Agree on a plan.";
    const today = await sent(goal);
    const other = await sent(goal, { rooms: { words: { firstNote: (_room: unknown, label: string) => `Other rules for ${label}.` } } });
    assert.equal(other.note, "Other rules for a.");
    assert.notEqual(today.note, other.note, "the notes differ");
    assert.equal(today.row.hash, other.row.hash, "the same call has the same hash, whatever sous's words in its note");
  });

  it("is kept on the row a resume copies, so the resumed run still shows what sous sent", async () => {
    const goal = "Agree on a plan.";
    const first = await sent(goal);
    const place = fakePlace([]);
    const journal: JournalEntry[] = [];
    const agent = createSteps(onFakes(place));
    try {
      // A seed row from the earlier run, as `sous resume` gives a new run: the new run journals its copy.
      const row: ResumeRow = { index: first.row.index, kind: "agent", hash: first.row.hash, outcome: "result", sourceRunId: "first-run", entry: first.row };
      const resume = { rows: new Map([["copied-run", { rows: [row], key: "hash" as const }]]) };
      const result = await runWorkflow(script(goal), { agent, persistLogs: false, cwd: place.cwd, onAgentJournal: (entry) => journal.push(entry), runId: "copied-run", resume });
      assert.equal(result.result, "sent", result.logs.join("\n"));
    } finally {
      await agent.dispose();
    }
    assert.equal(place.lines().length, 0, "the resume calls no program");
    assert.equal(journal.length, 1);
    assert.equal(journal[0]?.note, first.note, "the copied row keeps the note");
  });
});
