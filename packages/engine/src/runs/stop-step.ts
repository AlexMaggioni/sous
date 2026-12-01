// `sous stop --step`: the request to stop one step of a running run, and the calls that run now,
// which `sous tell` reads too. A step is a call that runs now, a helper that `start` made and that
// has not ended, or a session that waits between its turns for its helpers. The run's child lines
// say which steps are helpers and whose. The worker does the stop (runs/worker.ts).

import { recordAction, type Who } from "./actions.js";
import type { HomePaths } from "./home.js";
import { liveSteps, type RunningStep } from "./live-steps.js";
import { openChildStore } from "./persistence/child-lines.js";
import { needRecord, requestStepStop, scopePrefix, workerAlive } from "./records.js";
import { Refusal } from "./refusal.js";
import { childFile, readState } from "./store.js";

/**
 * Stop one step by its name in the log. The worker gets the step's run or nested run and its call,
 * so a step with the same label elsewhere goes on, and the run pauses on it. A helper that `start`
 * made stops with its own helpers, its parent hears why, and the run goes on. A session that waits
 * for its helpers between turns runs no call, and the run pauses on it all the same, its helpers
 * with it. Returns true when the run pauses on the step, "child" when a helper stops and the run
 * goes on, and false when the run is not running. Refuses a name the run never had.
 */
export function stopStep(paths: HomePaths, runId: string, step: string, who: Who): boolean | "child" {
  const record = needRecord(paths, runId);
  const alive = workerAlive(record);
  const state = readState(paths, record.runId);
  const live = state ? liveSteps(paths, record, state) : { running: [] };
  const nameOf = (scope: string | undefined, label: string) => `${scopePrefix(record.runId, scope, record.nested)}${label}`;
  // With no event log to read, the steps are the ones the state saved.
  const ran = (live.steps ?? state?.agents ?? []).some((agent) => nameOf(typeof agent.scope === "string" ? agent.scope : undefined, agent.label) === step);
  const change = "Name a step that runs now, by the name sous log gives it.";
  // With no worker no step runs, so a step the run has stops nothing. A name it lacks is a typo.
  if (!alive) {
    if (ran) return false;
    throw new Refusal("no_such_step", `no step named "${step}" ran in ${record.runId}.`, change, `sous show ${record.runId} --json`);
  }
  const open = openChildStore(childFile(paths, record.runId)).open();
  const child = open.find((line) => nameOf(line.parent.scope, line.name) === step);
  const waits = open.some((line) => nameOf(line.parent.scope, line.parent.label) === step);
  const running = live.running;
  const calls = running.filter((call) => call.name === step).map(({ name: _name, ...call }) => call);
  if (!calls.length && !child && !waits) {
    const now = running.length ? `Running now: ${running.map((call) => `"${call.name}"`).join(", ")}.` : "No step runs now.";
    const message = ran ? `"${step}" does not run now in ${record.runId}. ${now}` : `no step named "${step}" runs in ${record.runId}. ${now}`;
    throw new Refusal(ran ? "step_not_running" : "no_such_step", message, change, `sous show ${record.runId} --json`);
  }
  requestStepStop(paths, record.runId, { step, calls, ...(child ? { child: child.name } : {}), ...(waits ? { waits: true } : {}) });
  process.kill(record.pid!, "SIGUSR2");
  recordAction(paths, { act: "stop-step", ...who, runId: record.runId, step });
  return child ? "child" : true;
}

/** The calls that run now, as stopStep finds them. Empty when no worker runs. */
export function runningCalls(paths: HomePaths, runId: string): RunningStep[] {
  const record = needRecord(paths, runId);
  const state = readState(paths, record.runId);
  return workerAlive(record) && state ? liveSteps(paths, record, state).running : [];
}
