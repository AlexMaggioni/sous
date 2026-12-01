// Agent runners for tests of the manager and the engine, in place of the programs. Each answers
// as a program on the protocol does: it reports done with its value, or the status its value is
// on a step that runs until done. Under the steps module it reports through the request's
// `report`. Called by the engine with no steps module, it returns what the steps module would.

import type { ReportArgs } from "../../src/protocol/calls.js";
import type { AgentUsage, PlannedRequest, StepRequest } from "../../src/steps/agent-run.js";
import type { AgentRunner } from "../../src/steps/agent-runner.js";
import { isSilent } from "../../src/turns/recovery.js";
import { readStatus } from "../../src/turns/status.js";

/**
 * Reports `value` through the request's `report`, and gives `value`. A status object is that
 * status's report: on a step that runs until done any value `status` reads as one, and on another
 * step an object with no keys but a status object's. Any other value is a done report with it as
 * the result. A request with no `report` gets the status object on a step that runs until done,
 * and `value` otherwise. Blank text stands for a turn with no text, and a silent value for a turn
 * with no report, so each is given as it is, with no report, and a silent turn never becomes done.
 */
function answered(value: unknown, request: { untilDone?: true; report?: PlannedRequest["report"] }): unknown {
  if ((typeof value === "string" && value.trim() === "") || isSilent(value)) return value;
  const keys = value !== null && typeof value === "object" ? Object.keys(value) : [];
  const status = request.untilDone || keys.every((key) => STATUS_KEYS.has(key)) ? readStatus(value) : undefined;
  if (request.report === undefined) return request.untilDone && !status ? { status: "done", result: value, message: null } : value;
  const args: ReportArgs = status ? { status: status.status, result: status.result } : { status: "done", result: value };
  if (status?.message) args.message = status.message;
  if (args.result === undefined) delete args.result;
  request.report(args);
  return value;
}

const STATUS_KEYS = new Set(["status", "result", "message"]);

/** A runner that answers each call with what `impl` returns or resolves to. */
export function runnerFrom(impl: (prompt: string, options: StepRequest) => unknown | Promise<unknown>): AgentRunner {
  return { run: async (prompt: string, options: StepRequest) => answered(await impl(prompt, options), options) };
}

/** `runner`, changed in place so that each of its calls answers as runnerFrom's do. A runner
 *  changed once is left as it is. Never pass it a steps module, which checks reports itself. */
export function reporting<T extends { run(prompt: string, request: StepRequest): Promise<unknown> }>(runner: T): T {
  if (changed.has(runner)) return runner;
  changed.add(runner);
  type Asked = Parameters<typeof answered>[1];
  const run = runner.run.bind(runner) as (prompt: string, request: Asked) => Promise<unknown>;
  (runner as { run: unknown }).run = async (prompt: string, request: Asked) => answered(await run(prompt, request), request);
  return runner;
}

const changed = new WeakSet<object>();

/** A runner that reports `usage` on top of zeros, so token accounting runs, and answers `result`. */
export function fakeAgent(usage: Partial<AgentUsage> = {}, result: unknown = "ok") {
  return {
    async run(_prompt: string, options: { onUsage?: (u: AgentUsage) => void; untilDone?: true; report?: PlannedRequest["report"] }) {
      options.onUsage?.({
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0,
        cost: 0,
        ...usage,
      });
      return answered(result, options);
    },
  };
}
