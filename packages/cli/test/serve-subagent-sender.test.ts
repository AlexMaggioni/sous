// What sous serve gives the page of a message a subagent sent: its sender's session by its label,
// the subagent's id, and the subagent's type when the record of a call of the sender's session
// names one. The rows are planted, as the worker leaves them once the run ended.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PERSON, createRun, plantState, testHome, type PersistedRunState } from "@sous-run/engine/testing";
import { stepDetail } from "../src/serve/runs.js";

const ONE = `export const meta = { name: 'one', description: 'one step', place: 'none' }
return await agent('go', { label: 'impl' })`;

type Row = NonNullable<PersistedRunState["journal"]>[number];
const at = new Date().toISOString();

describe("sous serve's sender of a subagent's message", () => {
  it("names the subagent by its type when the sender's record has one, and by its id alone when not", () => {
    const { paths, projectDir } = testHome({ one: ONE });
    const runId = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} }).runId;
    const lead = { scope: runId, key: "lead", label: "lead" };
    const rows: Row[] = [
      { index: 0, hash: "h0", result: "ok", kind: "agent", subagents: [{ id: "task-7", type: "Explore", ended: "completed" }, { id: "task-8", ended: "completed" }] },
      {
        index: 1,
        hash: "h1",
        result: "ok",
        kind: "agent",
        deliveries: [
          { id: "m-1", from: { kind: "agent", session: lead, subagent: "task-7" }, text: "The tests are in test/parser.", order: 0 },
          { id: "m-2", from: { kind: "agent", session: lead, subagent: "task-8" }, text: "No type.", order: 1 },
          { id: "m-3", from: { kind: "agent", session: lead, subagent: "task-9" }, text: "No record.", order: 2 },
        ],
      },
    ];
    const step = (label: string, callIndex: number) => ({ id: callIndex, label, prompt: "go", status: "done" as const, callIndex, scope: runId, startedAt: at, endedAt: at });
    plantState(paths, { runId, workflowName: "one", script: ONE, status: "completed", result: "ok", phases: [], logs: [], startedAt: at, updatedAt: at, completedAt: at, agents: [step("lead", 0), step("impl", 1)], journal: rows });

    assert.deepEqual(
      stepDetail(paths, runId, "impl").deliveries?.map((message) => message.from),
      [
        { kind: "agent", session: "lead", subagent: "task-7", subagentType: "Explore" },
        { kind: "agent", session: "lead", subagent: "task-8" },
        { kind: "agent", session: "lead", subagent: "task-9" },
      ],
    );
  });
});
