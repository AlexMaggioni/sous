// The records the page reads of each call: its sous tool calls, its joined session's calls, its
// recoveries and the rest of its journal row, by the call's scope and index.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RecordedCall } from "../../src/protocol/calls.js";
import { callRecords } from "../../src/runs/call-records.js";
import { plantState, testHome } from "../../src/testing.js";
import type { JournalEntry } from "../../src/workflow-result.js";

const RUN = "mx1aaaaa-calls1";
const NESTED = `${RUN}--n1`;
const at = new Date().toISOString();
const base = { status: "completed" as const, startedAt: at, updatedAt: at, agents: [], logs: [], phases: [] };

const impl = { scope: RUN, key: "impl", label: "impl" };
const call = (turn: number, tool: string, accepted: boolean, more: Partial<RecordedCall> = {}): RecordedCall => ({
  tool,
  args: { status: "done" },
  session: impl,
  turn,
  reply: accepted ? { accepted: true, text: "Recorded." } : { accepted: false, code: "outside_grant", text: "You may reach: impl." },
  ...more,
});
const row = (index: number, more: Partial<JournalEntry> = {}): JournalEntry => ({ index, hash: `h${index}`, result: "ok", kind: "agent", ...more });

describe("callRecords", () => {
  it("reads each row's calls and recoveries by scope and call index, from the journal and the nested journal", () => {
    const { paths } = testHome();
    const own = [call(0, "say", false), call(0, "report", true)];
    const inner = { ...call(2, "report", true), session: { scope: NESTED, key: "fix", label: "fix" } };
    const subagent = { id: "task-1", type: "general-purpose", ended: "completed" as const };
    const parent = { session: impl, turn: 0 };
    const delivery = { id: "m1", from: { kind: "person" as const }, text: "Use the old name.", order: 0 };
    plantState(paths, {
      ...base,
      runId: RUN,
      journal: [
        row(0, { toolCalls: own, recoveries: { refusedStops: 1, statusQuestions: 0, refusedCalls: 1 }, subagents: [subagent] }),
        row(1, { deliveries: [delivery] }),
        row(4, { scope: RUN, parent, toolCalls: [call(4, "report", true)] }),
      ],
      nestedJournal: [row(2, { scope: NESTED, toolCalls: [inner], joined: [call(2, "report", true)] })],
    });
    assert.deepEqual(callRecords(paths, RUN), [
      { scope: RUN, callIndex: 0, toolCalls: own, recoveries: { refusedStops: 1, statusQuestions: 0, refusedCalls: 1 }, subagents: [subagent] },
      { scope: RUN, callIndex: 1, deliveries: [delivery] },
      { scope: RUN, callIndex: 4, toolCalls: [call(4, "report", true)], parent },
      { scope: NESTED, callIndex: 2, toolCalls: [inner], joined: [call(2, "report", true)] },
    ]);
  });

  it("puts a joined call whose row is not written yet under its turn", () => {
    const { paths } = testHome();
    const waiting = call(2, "report", true, { session: { scope: RUN, key: "lead", label: "lead" } });
    plantState(paths, { ...base, status: "running", runId: RUN, journal: [row(0), row(1)], joining: [waiting] });
    assert.deepEqual(callRecords(paths, RUN), [
      { scope: RUN, callIndex: 0 },
      { scope: RUN, callIndex: 1 },
      { scope: RUN, callIndex: 2, joined: [waiting] },
    ]);
  });

  it("gives nothing for a run with no saved state", () => {
    const { paths } = testHome();
    assert.deepEqual(callRecords(paths, RUN), []);
  });
});
