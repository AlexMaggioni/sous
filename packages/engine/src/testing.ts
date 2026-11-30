// The test kit, at @sous-run/engine/testing. A test makes a home with it, plants a run's
// files, and starts workers in its own process through the launcher sous's commands take. sous's
// code never imports it: the architecture test flags an import past the entry from src.

import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ensureHome, homePaths, type HomePaths } from "./runs/home.js";
import type { Launcher } from "./runs/launch.js";
import { endWorker } from "./runs/records.js";
import { engineRunFiles, logFile } from "./runs/store.js";
import type { RunCli } from "./runs/requests.js";
import { runWorker } from "./runs/worker.js";
import type { PersistedRunState } from "./runs/persistence/run-persistence.js";
import type { InnerRunner } from "./steps/steps.js";
import type { ReportArgs } from "./protocol/calls.js";
import { readStatus as statusOf } from "./turns/status.js";
import type { Who } from "./runs/actions.js";
import type { WorkflowRunResult } from "./workflow-result.js";

// Engine parts sous's tests use and sous's code does not, so the main entry leaves them out.
export { WorkflowError, WorkflowErrorCode } from "./errors.js";
// The child rules and the store of child lines. The engine's start takes them in stage 5b.
export { childGrant, childMessage, childRef } from "./protocol/children.js";
export { openChildStore } from "./runs/persistence/child-lines.js";
export { readActions } from "./runs/actions.js";
export { knownProjects } from "./runs/home.js";
export { writeAnswer } from "./runs/inbox.js";
export { createRun } from "./runs/launch.js";
export { bootId, processAlive } from "./process-alive.js";
export { requestStepStop, requestTell, saveRecord, TELL_RECEIPTS, updateRecord } from "./runs/records.js";
export { cliProcess, type RunCli } from "./runs/requests.js";
export { tick } from "./runs/service.js";
export { CLI_VERBS } from "./runs/requests.js";
export { closeSessionToken, openSessionToken } from "./runs/session-tokens.js";
export { checkEvent } from "./runs/triggers/event.js";
export { round } from "./runs/triggers/round.js";
export { childFile, enginePersistence, readState, stopRequestFile } from "./runs/store.js";
export { readStatus } from "./turns/status.js";
export { workflowProjectPaths } from "./runs/persistence/project-paths.js";
export type { PersistedRunState } from "./runs/persistence/run-persistence.js";
export type { InnerRunner } from "./steps/steps.js";

/** The person at their own terminal, as the writes of tests that call the engine pass it. */
export const PERSON: Who = { by: "person", through: { kind: "person" } };

/**
 * A new home and project folder in the temp folder. The config sends no notices and runs in the
 * project folder, unless `config` says otherwise. Each workflow goes in the project's workflow
 * folder as `<name>.js`.
 */
export function testHome(workflows: Record<string, string> = {}, config: Record<string, unknown> = {}): { paths: HomePaths; projectDir: string } {
  const root = mkdtempSync(join(tmpdir(), "sous-test-"));
  const paths = ensureHome(homePaths(join(root, "home")));
  writeFileSync(paths.config, JSON.stringify({ notify: false, defaultPlace: "folder", ...config }));
  const projectDir = join(root, "project");
  mkdirSync(join(projectDir, ".sous", "workflows"), { recursive: true });
  for (const [name, script] of Object.entries(workflows)) writeFileSync(join(projectDir, ".sous", "workflows", `${name}.js`), script);
  return { paths, projectDir };
}

/** Write a run's engine files the way the engine leaves them, with no manager: its state and,
 *  when given, its event log. A state may leave out what an old engine did not save. */
export function plantState(paths: HomePaths, state: Partial<PersistedRunState> & { runId: string }, events?: string): void {
  const files = engineRunFiles(paths, state.runId);
  mkdirSync(dirname(files.state), { recursive: true });
  writeFileSync(files.state, JSON.stringify(state, null, 2));
  if (events !== undefined) writeFileSync(files.events, events);
}

/** A step the fake runner was asked to run. */
export interface Call {
  prompt: string;
  label?: string;
  options: Record<string, unknown>;
}

/**
 * Reports `value` through the request's `report`, as a program on the protocol does, and gives it.
 * On a step that runs until done, a status object is that status's report. Any other value is a
 * done report with it as the result.
 */
function reported(value: unknown, request: { untilDone?: true; report?: (args: ReportArgs) => unknown }): unknown {
  const status = request.untilDone ? statusOf(value) : undefined;
  const args: ReportArgs = status ? { status: status.status, result: status.result } : { status: "done", result: value };
  if (status?.message) args.message = status.message;
  if (args.result === undefined) delete args.result;
  request.report?.(args);
  return value;
}

/**
 * A runner that stands in for the programs. Each call is noted, opens a session as a program
 * would, and reports what `answer` returns: done with it, or the status it is on a step that runs
 * until done. An `answer` that reports through the call's options itself, as a room member's turn
 * does, gets no report of the runner's own. An `answer` that throws fails the step.
 */
export function fakeRunner(answer: (call: Call, calls: Call[]) => unknown): { runner: InnerRunner; calls: Call[] } {
  const calls: Call[] = [];
  const runner = {
    async run(prompt: string, options: Record<string, unknown> = {}) {
      const call = { prompt, label: options.label as string | undefined, options };
      calls.push(call);
      (options.onSessionOpen as ((ref: unknown) => void) | undefined)?.({ sessionId: `s${calls.length}`, backendId: "claude", cwd: options.cwd, reopen: { load: true, resume: true, list: true } });
      const report = options.report as ((args: ReportArgs) => unknown) | undefined;
      let own = false;
      if (report) options.report = (args: ReportArgs) => ((own = true), report(args));
      const value = await answer(call, calls);
      return own ? value : reported(value, { ...options, report });
    },
  } as unknown as InnerRunner;
  return { runner, calls };
}

export interface InProcessOptions {
  /** The runner that stands in for the programs. Without one, the steps run on the programs that
   *  config.json names, such as the fake programs in test/fakes. */
  inner?: InnerRunner;
  /** How often the worker looks for an answer, in ms. Default 20. */
  pollMs?: number;
  /** Gets each line the worker logs. The run's log file gets them too. */
  log?: (line: string) => void;
  /** Let `sous pause`, `sous stop` and `sous stop --step` reach the worker. They signal the
   *  record's pid, which is this process. Default false. */
  handleSignals?: boolean;
  /** Runs the sous commands the run's steps send through the requests folder, as a worker process
   *  runs its own cli. Without it, the worker serves no requests. */
  runCli?: RunCli;
}

export interface InProcessWorkers {
  /** Starts each worker in this process. Pass it where sous passes workerProcess. */
  launch: Launcher;
  /** Each worker started, in order. */
  launched: Array<{ runId: string; mode: "start" | "resume" }>;
  /** The result of the last worker started for the run. It rejects when that worker threw. */
  ended(runId: string): Promise<WorkflowRunResult | undefined>;
}

/**
 * A launcher that runs each worker in this process, with the given runner, or on the configured
 * programs when there is none. The worker writes its
 * lines to the run's log file, as a worker process does, so `sous log` and `sous run --wait` read
 * them. A worker that throws writes the error to the log and clears its pid, as workerMain does.
 * Unlike a worker process, it leaves SOUS_SESSION_TOKEN and SOUS_RUN_ID in its environment as they are.
 */
export function inProcess(options: InProcessOptions): InProcessWorkers {
  const { inner, runCli, pollMs = 20, handleSignals = false } = options;
  const launched: InProcessWorkers["launched"] = [];
  const workers = new Map<string, Promise<WorkflowRunResult | undefined>>();
  const launch: Launcher = (paths, runId, mode) => {
    launched.push({ runId, mode });
    const toFile = (line: string) => appendFileSync(logFile(paths, runId), `${line}\n`);
    const log = (line: string) => {
      toFile(line);
      options.log?.(line);
    };
    const worker = runWorker(runId, mode, { paths, ...(inner ? { inner } : {}), ...(runCli ? { runCli } : {}), pollMs, log, handleSignals });
    worker.catch((error: unknown) => {
      toFile(`${new Date().toISOString().slice(11, 19)} error      ${(error as Error).stack ?? String(error)}`);
      endWorker(paths, runId);
    });
    workers.set(runId, worker);
  };
  const ended = (runId: string) => workers.get(runId) ?? Promise.reject(new Error(`no worker started for ${runId}`));
  return { launch, launched, ended };
}
