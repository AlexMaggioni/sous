import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentHistoryEntry } from "../src/steps/agent-history.js";
import type { AgentResultProvenance, AgentUsage, StepRequest } from "../src/steps/agent-run.js";
import type { WorkflowCallRecord } from "../src/workflow-result.js";
import { runWorkflow } from "../src/workflow.js";
import { reporting } from "./helpers/runners.js";

const script = `export const meta = { name: 'settlement', description: 'settlement tests' }
return await agent('work', { label: 'work' })`;

const usage = (total: number): AgentUsage => ({
  input: total,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  total,
  cost: total / 100,
});

describe("guarded exactly-once settlement", () => {
  it("swallows terminal observer throws, preserves success, and orders observers", async () => {
    const order: string[] = [];
    let runs = 0;
    const logs: string[] = [];
    const result = await runWorkflow(script, {
      agent: reporting({
        async run() {
          runs++;
          return "ok";
        },
      }),
      agentRetries: 2,
      persistLogs: false,
      onLog: (message) => logs.push(message),
      onCallRecord: () => order.push("record"),
      onAgentJournal: () => order.push("journal"),
      onAgentEnd: () => {
        order.push("end");
        throw new Error("end observer exploded");
      },
    });

    assert.equal(result.result, "ok");
    assert.equal(runs, 1);
    assert.deepEqual(order, ["record", "journal", "end"]);
    assert.equal(result.calls?.length, 1);
    assert.ok(logs.some((line) => line.includes("onAgentEnd terminal observer failed")));
  });

  it("keeps the engine-owned row when onCallRecord throws", async () => {
    let delivered = 0;
    const result = await runWorkflow(script, {
      agent: reporting({ async run() { return "ok"; } }),
      persistLogs: false,
      onCallRecord: () => {
        delivered++;
        throw new Error("record observer exploded");
      },
    });
    assert.equal(delivered, 1);
    assert.equal(result.calls?.length, 1);
    assert.equal(result.calls?.[0].outcome, "result");
  });

  it("uses the last valid cumulative usage snapshot, copies at receipt, and sums attempts", async () => {
    let invocation = 0;
    let terminal: WorkflowCallRecord | undefined;
    const result = await runWorkflow(script, {
      agentRetries: 1,
      persistLogs: false,
      agent: reporting({
        async run(_prompt, options) {
          invocation++;
          if (invocation === 1) {
            const mutable = usage(3);
            options?.onUsage?.(usage(1));
            options?.onUsage?.(mutable);
            mutable.total = 300;
            mutable.input = 300;
            return "";
          }
          options?.onUsage?.(usage(4));
          options?.onUsage?.({ ...usage(9), cost: Number.NaN });
          options?.onUsage?.({ ...usage(9), input: -1 });
          return "ok";
        },
      }),
      onCallRecord: (row) => { terminal = row; },
    });

    assert.equal(result.result, "ok");
    assert.deepEqual(terminal?.usage, {
      input: 7,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 7,
      cost: 0.07,
    });
    assert.equal(terminal?.attempts, 2);
  });
});
