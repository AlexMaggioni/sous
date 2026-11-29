// A step's row records the program's own subagents under the turn they ran in (DESIGN.md, "The
// programs' own subagents"). The row lists them in start order, and records and counts each sous
// call of one that sous refused. On Claude Code sous's hook refuses a subagent's report and start.
// On Codex the call reaches the endpoint with the child's own thread, and the step's session
// refuses a report or start from another thread than its own with `subagent`, before any other
// check. Stand-in programs make the calls here, on a real endpoint.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Harness, Step, StepEvents, StepResult } from "@sous-run/harnesses";
import { WorkflowError, WorkflowErrorCode } from "../src/errors.js";
import { openEndpoint } from "../src/protocol/endpoint.js";
import { WORDS } from "../src/protocol/words.js";
import type { RowRecord, StepRequest } from "../src/steps/agent-run.js";
import { runOnHarness } from "../src/steps/on-harness.js";
import { createStepSessions } from "../src/steps/step-session.js";

const SCHEMA = { type: "object", required: ["by"], properties: { by: { type: "string" } } };
const USAGE = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2 };
const OWN = "thread-own";
const CHILD = "thread-child";
const SUBAGENT = { accepted: false, code: "subagent", text: WORDS.refusals.subagent };

/** Where a stand-in program sends its sous calls, and what it gets back. */
interface Line {
  /** Calls a sous tool with these Codex ids, and gives the MCP result. */
  call(name: string, args: unknown, ids: { thread?: string; parent?: string; turn: string; callId: string }): Promise<{ isError?: boolean; text: string }>;
  /** The answer of sous/turnReported for this turn id. */
  reported(turnId: string): Promise<boolean>;
}

/**
 * A stand-in program, Codex unless `id` says otherwise, that names its session `named` before its
 * turn when given one, then runs `turn`.
 */
function codex(turn: (line: Line) => Promise<void>, named?: string, result: Partial<StepResult> = {}, id: "codex" | "claude" = "codex"): Harness {
  return {
    id,
    async release() {},
    async run(step: Step, events?: StepEvents): Promise<StepResult> {
      if (named !== undefined) events?.session?.(named);
      const rpc = async (method: string, params: unknown) => {
        const response = await fetch(step.protocol!.url, {
          method: "POST",
          headers: { authorization: `Bearer ${step.protocol!.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        assert.equal(response.status, 200);
        return ((await response.json()) as { result: Record<string, unknown> }).result;
      };
      await turn({
        async call(name, args, ids) {
          const meta = { callId: ids.callId, ...(ids.thread === undefined ? {} : { threadId: ids.thread }), "x-codex-turn-metadata": { turn_id: ids.turn, ...(ids.thread === undefined ? {} : { thread_id: ids.thread }), ...(ids.parent === undefined ? {} : { parent_thread_id: ids.parent }) } };
          const got = (await rpc("tools/call", { name, arguments: args, _meta: meta })) as { isError?: boolean; content: Array<{ text: string }> };
          return { ...(got.isError ? { isError: true } : {}), text: got.content[0]!.text };
        },
        async reported(turnId) {
          return (await rpc("sous/turnReported", { turnId })).reported === true;
        },
      });
      return { sessionId: named ?? OWN, model: "gpt-fake", text: "Done.", usage: USAGE, ...result };
    },
  } as unknown as Harness;
}

/** One call of a step with the schema on `program`, on the harness its id names: its value and the record its row got. */
async function oneCall(program: Harness): Promise<{ value: unknown; row: RowRecord }> {
  const endpoint = await openEndpoint();
  const rows: RowRecord[] = [];
  try {
    const call = { label: "fix", callIndex: 0, schema: SCHEMA, onRecord: (row: RowRecord) => rows.push(row) } as unknown as StepRequest;
    const stop = (message: string) => new WorkflowError(message, WorkflowErrorCode.STEP_LIMIT);
    const value = await runOnHarness(program, "Fix add.", call, { harness: program.id }, { cwd: process.cwd(), servers: [], stop, sessions: createStepSessions(endpoint) });
    assert.equal(rows.length, 1);
    return { value, row: rows[0]! };
  } finally {
    await endpoint.close();
  }
}

const ownReport = { status: "done", result: { by: "own" } };
const childReport = { status: "done", result: { by: "child" } };

describe("a step's row and its program's own subagents", () => {
  it("lists a result's subagents as the row's subagents, in start order", async () => {
    const subagents = [
      { id: "task-2", type: "general-purpose", description: "second by id, first to start", ended: "completed" as const },
      { id: "task-1", description: "still running" },
    ];
    const program = codex((line) => line.call("report", ownReport, { thread: OWN, turn: "turn-own", callId: "c1" }).then(() => {}), OWN, { subagents });

    const { row } = await oneCall(program);

    assert.deepEqual(row.subagents, subagents);
  });

  it("records a subagent's report Claude Code's hook refused with code subagent, and counts it once", async () => {
    const program = codex((line) => line.call("report", ownReport, { thread: OWN, turn: "turn-own", callId: "c2" }).then(() => {}), OWN, {
      toolCalls: [
        { tool: "mcp__sous__report", id: "c1", args: childReport, subagent: "task-1", hook: true, error: WORDS.refusals.subagent },
        { tool: "mcp__sous__report", id: "c2", args: ownReport },
      ],
    }, "claude");

    const { value, row } = await oneCall(program);

    assert.deepEqual(value, { by: "own" });
    assert.deepEqual(row.toolCalls?.[0], { tool: "report", args: childReport, session: { scope: "run", key: "fix", label: "fix" }, turn: 0, id: "c1", subagent: "task-1", reply: SUBAGENT });
    assert.equal(row.recoveries?.refusedCalls, 1);
  });

  it("refuses a Codex report from a child thread with subagent, records it with the child's thread, and keeps the step's own report", async () => {
    let answer: { isError?: boolean; text: string } | undefined;
    const turns: Record<string, boolean> = {};
    const program = codex(async (line) => {
      await line.call("report", ownReport, { thread: OWN, turn: "turn-own", callId: "c1" });
      answer = await line.call("report", childReport, { thread: CHILD, parent: OWN, turn: "turn-child", callId: "c2" });
      turns.own = await line.reported("turn-own");
      turns.child = await line.reported("turn-child");
    }, OWN);

    const { value, row } = await oneCall(program);

    assert.deepEqual(answer, { isError: true, text: WORDS.refusals.subagent });
    assert.deepEqual(value, { by: "own" });
    assert.deepEqual(turns, { own: true, child: false });
    assert.deepEqual(row.toolCalls?.[1], { tool: "report", args: childReport, session: { scope: "run", key: "fix", label: "fix" }, turn: 0, id: "c2", subagent: CHILD, reply: SUBAGENT });
    assert.equal(row.recoveries?.refusedCalls, 1);
  });

  it("refuses a Codex start from a child thread with subagent, not outside_grant", async () => {
    let answer: { isError?: boolean; text: string } | undefined;
    const start = { workflow: "deploy", input: {} };
    const program = codex(async (line) => {
      answer = await line.call("start", start, { thread: CHILD, parent: OWN, turn: "turn-child", callId: "c1" });
      await line.call("report", ownReport, { thread: OWN, turn: "turn-own", callId: "c2" });
    }, OWN);

    const { value, row } = await oneCall(program);

    assert.deepEqual(answer, { isError: true, text: WORDS.refusals.subagent });
    assert.deepEqual(value, { by: "own" });
    assert.deepEqual(row.toolCalls?.[0], { tool: "start", args: start, session: { scope: "run", key: "fix", label: "fix" }, turn: 0, id: "c1", subagent: CHILD, reply: SUBAGENT });
    assert.equal(row.recoveries?.refusedCalls, 1);
  });

  it("refuses a report from another thread with no parent once the session's own thread is known", async () => {
    let answer: { isError?: boolean; text: string } | undefined;
    const program = codex(async (line) => {
      await line.call("report", ownReport, { thread: OWN, turn: "turn-own", callId: "c1" });
      answer = await line.call("report", childReport, { thread: CHILD, turn: "turn-child", callId: "c2" });
    }, OWN);

    const { value, row } = await oneCall(program);

    assert.deepEqual(answer, { isError: true, text: WORDS.refusals.subagent });
    assert.deepEqual(value, { by: "own" });
    assert.equal(row.toolCalls?.[1]?.subagent, CHILD);
    assert.equal(row.recoveries?.refusedCalls, 1);
  });

  it("answers a report from the session's own thread as before", async () => {
    let answer: { isError?: boolean; text: string } | undefined;
    const program = codex(async (line) => {
      answer = await line.call("report", ownReport, { thread: OWN, turn: "turn-own", callId: "c1" });
    }, OWN);

    const { value, row } = await oneCall(program);

    assert.deepEqual(answer, { text: WORDS.reported });
    assert.deepEqual(value, { by: "own" });
    assert.deepEqual(row.toolCalls, [{ tool: "report", args: ownReport, session: { scope: "run", key: "fix", label: "fix" }, turn: 0, id: "c1", reply: { accepted: true, text: WORDS.reported } }]);
    assert.equal(row.recoveries, undefined);
  });

  it("answers a report from a thread with no parent before the session's own thread is known", async () => {
    const program = codex(async (line) => {
      await line.call("report", childReport, { thread: CHILD, turn: "turn-child", callId: "c1" });
    });

    const { value, row } = await oneCall(program);

    assert.deepEqual(value, { by: "child" });
    assert.equal(row.recoveries, undefined);
  });

  it("on a kept session's second step, takes the step's own report and refuses a report from another thread with no parent", async () => {
    const endpoint = await openEndpoint();
    const sessions = createStepSessions(endpoint);
    const rows: RowRecord[] = [];
    const stop = (message: string) => new WorkflowError(message, WorkflowErrorCode.STEP_LIMIT);
    const step = (callIndex: number, more: Record<string, unknown> = {}) => ({ label: "worker", sessionKey: "worker", hold: true, callIndex, schema: SCHEMA, onRecord: (row: RowRecord) => rows.push(row), ...more }) as unknown as StepRequest;
    const given = { cwd: process.cwd(), servers: [], stop, sessions };
    const secondReport = { status: "done", result: { by: "own, second" } };
    const ref = { sessionId: OWN, backendId: "codex", poolKey: "codex", cwd: process.cwd(), reopen: { load: false, resume: true, list: false, fork: false } };
    let answer: { isError?: boolean; text: string } | undefined;
    try {
      const first = codex((line) => line.call("report", ownReport, { thread: OWN, turn: "turn-1", callId: "c1" }).then(() => {}), OWN);
      await runOnHarness(first, "Fix add.", step(0), { harness: "codex" }, given);
      // The second step goes on in the kept thread and names no session, so the step's session knows its thread from the first step.
      const second = codex(async (line) => {
        await line.call("report", secondReport, { thread: OWN, turn: "turn-2", callId: "c2" });
        answer = await line.call("report", childReport, { thread: CHILD, turn: "turn-child", callId: "c3" });
      });
      const value = await runOnHarness(second, "Fix sub.", step(1, { continueFromSession: ref, continueWithPrompt: true, inSession: true }), { harness: "codex" }, given);

      assert.deepEqual(answer, { isError: true, text: WORDS.refusals.subagent });
      assert.deepEqual(value, { by: "own, second" });
      assert.equal(rows.length, 2);
      const session = { scope: "run", key: "worker", label: "worker" };
      assert.deepEqual(rows[1]!.toolCalls, [
        { tool: "report", args: secondReport, session, turn: 1, id: "c2", reply: { accepted: true, text: WORDS.reported } },
        { tool: "report", args: childReport, session, turn: 1, id: "c3", subagent: CHILD, reply: SUBAGENT },
      ]);
      assert.equal(rows[1]!.recoveries?.refusedCalls, 1);
    } finally {
      sessions.release();
      await endpoint.close();
    }
  });
});
