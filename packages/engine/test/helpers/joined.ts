// The parts of the tests of `sous join` and the endpoint: a run on the worker in this process with
// a runner of the test's own, the person's `sous join` as this test's parent process, and one
// JSON-RPC request to a session of the endpoint.

import assert from "node:assert/strict";
import type { HomePaths } from "../../src/runs/home.js";
import { joinTarget, leaveSession, takeSession, type JoinTarget } from "../../src/runs/join.js";
import { createRun } from "../../src/runs/launch.js";
import { runWorker } from "../../src/runs/worker.js";
import type { InnerRunner } from "../../src/steps/steps.js";
import { PERSON } from "../../src/testing.js";
import type { AgentSessionRef } from "../../src/workflow-result.js";
import { waitUntil } from "./async.js";
import { reporting } from "./runners.js";

/** The pid the person's `sous join` has: this test's parent, which outlives every run. */
export const JOINER = process.ppid;
export const REF: AgentSessionRef = { sessionId: "s-impl", backendId: "claude", poolKey: "claude", cwd: "/", reopen: { load: true, resume: true, list: true, fork: true } };
export const ONE_TURN = `export const meta = { name: 'one', description: 'One turn' }
return await agent('Build it.', { label: 'impl', until: 'turn' })`;
/** The address of one session of an endpoint. */
export const ADDRESS = /^http:\/\/127\.0\.0\.1:\d+\/mcp\/[0-9a-f]{32}$/;
const quiet = () => {};

/** A runner whose first turn opens `ref` and runs until it is stopped, or answers `first` when
 *  given. Each later turn answers `later`. Each answer is reported as runnerFrom's are. */
export function sessionRunner(first?: unknown, later: unknown = "built", ref: AgentSessionRef = REF): InnerRunner {
  let turns = 0;
  return reporting({
    async run(_prompt, request) {
      turns += 1;
      if (turns > 1) return later;
      request.onSessionOpen?.({ ...ref, delivered: false });
      request.onSessionOpen?.(ref);
      if (first !== undefined) return first;
      return await new Promise((_, fail) => {
        if (request.signal?.aborted) fail(new Error("stopped"));
        else request.signal?.addEventListener("abort", () => fail(new Error("stopped")));
      });
    },
  });
}

/** Start the run of workflow "one" on a worker in this process that hears the join signal. */
export function start(paths: HomePaths, projectDir: string, inner: InnerRunner) {
  const record = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} });
  const worker = runWorker(record.runId, "start", { paths, inner, pollMs: 20, log: quiet, handleSignals: true });
  return { runId: record.runId, worker };
}

/** The step "impl" once it has a session. */
export async function targetOf(paths: HomePaths, runId: string): Promise<JoinTarget> {
  let target: JoinTarget | undefined;
  await waitUntil(() => {
    try {
      target = joinTarget(paths, runId, "impl");
      return true;
    } catch {
      return false;
    }
  }, "the step never had a session");
  return target!;
}

/** One JSON-RPC request to a session of the endpoint, with its token as a bearer header. */
export async function rpc(url: string, token: string, method: string, params?: unknown): Promise<{ status: number; body: { result?: any; error?: { message: string } } }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params === undefined ? {} : { params }) }),
  });
  return { status: response.status, body: (await response.json()) as { result?: any } };
}

/** One tool call, and the text and error flag of its result. */
export async function call(url: string, token: string, name: string, args: unknown, meta?: unknown): Promise<{ text: string; isError: boolean }> {
  const { body } = await rpc(url, token, "tools/call", { name, arguments: args, ...(meta ? { _meta: meta } : {}) });
  assert.ok(body.result, `no result: ${JSON.stringify(body)}`);
  return { text: body.result.content[0].text, isError: body.result.isError === true };
}

/** The names of the tools the session lists. */
export const listed = async (url: string, token: string) => ((await rpc(url, token, "tools/list")).body.result.tools as Array<{ name: string }>).map((tool) => tool.name);

/** Take the session with `token` as the person, run `body`, then leave, also when body fails, so
 *  the step goes on and the worker, when there is one, ends. */
export async function inSession(paths: HomePaths, target: JoinTarget, token: string, worker: Promise<unknown> | undefined, body: () => Promise<void>): Promise<void> {
  await takeSession(paths, target, PERSON, { pid: JOINER, pollMs: 10, token });
  try {
    await body();
  } finally {
    leaveSession(paths, target, PERSON, { pid: JOINER });
    await worker;
  }
}
