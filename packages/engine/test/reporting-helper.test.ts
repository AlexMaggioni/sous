// The test runners answer as a program on the protocol does. A silent value stays silent: the
// helpers never report it, and never turn it into done, with or without a `report`. Under the
// steps module such a runner gets the status question, then NO_REPORT, as a silent program does.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ReportArgs } from "../src/protocol/calls.js";
import type { StepRequest } from "../src/steps/agent-run.js";
import { createSteps } from "../src/steps/steps.js";
import { runWorkflow } from "../src/workflow.js";
import { reporting, runnerFrom } from "./helpers/runners.js";

const SILENT = { status: "silent", result: null, message: null };

/** A request of a step that runs until done, with a `report` that keeps each report, or none. */
function request(withReport: boolean): { request: StepRequest; reports: ReportArgs[] } {
  const reports: ReportArgs[] = [];
  const report = (args: ReportArgs) => (reports.push(args), { accepted: true as const, text: "ok" });
  return { request: { untilDone: true, ...(withReport ? { report } : {}) } as unknown as StepRequest, reports };
}

describe("a test runner given a silent value", () => {
  for (const withReport of [false, true]) {
    const where = withReport ? "with a report" : "with no report";

    it(`through reporting() gives it as it is and reports nothing, ${where}`, async () => {
      const { request: asked, reports } = request(withReport);
      const inner: { run(prompt: string, request: StepRequest): Promise<unknown> } = { run: async () => ({ ...SILENT }) };
      const runner = reporting(inner);
      assert.deepEqual(await runner.run("p", asked), SILENT);
      assert.deepEqual(reports, []);
    });

    it(`through runnerFrom gives it as it is and reports nothing, ${where}`, async () => {
      const { request: asked, reports } = request(withReport);
      const runner = runnerFrom(() => ({ ...SILENT }));
      assert.deepEqual(await runner.run("p", asked), SILENT);
      assert.deepEqual(reports, []);
    });
  }
});

describe("a silent test runner under the steps module", () => {
  it("gets the status question, then fails the step with NO_REPORT", async () => {
    const prompts: string[] = [];
    const inner: { run(prompt: string, request: StepRequest): Promise<unknown> } = { run: async (prompt) => (prompts.push(prompt), { ...SILENT }) };
    const agent = createSteps({ cwd: process.cwd(), inner: reporting(inner) });
    const script = "export const meta = { name: 'silent', description: 'a silent runner' }\ntry { return await agent('Fix it.', { label: 'fix' }) } catch (error) { return error.code }";
    try {
      const run = await runWorkflow(script, { agent, persistLogs: false });
      assert.equal(run.result, "NO_REPORT");
      assert.equal(prompts.length, 2, "the first turn, then the status question");
    } finally {
      await agent.dispose();
    }
  });
});
