// The stop of a whole run: the run itself, then each run under it that a step started with
// `sous run`, and the runs those started in turn.

import type { RunStatus } from "./persistence/run-persistence.js";
import { recordAction, type Who } from "./actions.js";
import type { HomePaths } from "./home.js";
import { removeRunQuestions } from "./inbox.js";
import { needRecord, runsUnder, workerAlive, type RunRecord } from "./records.js";
import { markClaimStopped, stopWaitingClaim } from "./triggers/start.js";
import { stopColdRun } from "./worker.js";

/** How a stop went. */
export type StopOutcome = "stopping" | "stopped" | "already-ended" | "never-started" | "held-elsewhere";

/** How a stop went, and how it went for each run under the run, in the order they were stopped. */
export interface StopResult {
  outcome: StopOutcome;
  status?: RunStatus;
  /** Each run under the run that a step started, when it has any. */
  children?: Array<{ runId: string; outcome: StopOutcome }>;
}

/**
 * Stop a run, then each run under it, as the person's own stop of each would: a running one gets
 * SIGTERM, a paused one is marked stopped here, and each stop is recorded with the same `who`.
 * The runs under it stop whatever came of the run's own stop, so a stop of a run that has ended
 * still stops the child runs it left running.
 */
export function stopRun(paths: HomePaths, runId: string, who: Who): StopResult {
  const record = needRecord(paths, runId);
  const own = stopOne(paths, record, who);
  // The runs under it are read after the run's own stop, so a child run that a step started
  // before the run got its signal is found.
  const children = runsUnder(paths, record.runId).map((child) => ({ runId: child.runId, outcome: stopOne(paths, child, who).outcome }));
  return children.length ? { ...own, children } : own;
}

/** Stop one run. A running one gets SIGTERM. A paused one is marked stopped here. */
function stopOne(paths: HomePaths, found: RunRecord, who: Who): Omit<StopResult, "children"> {
  const { runId } = found;
  let record = found;
  if (!workerAlive(record)) {
    const result = stopColdRun(paths, record);
    removeRunQuestions(paths, runId);
    if (result.outcome === "already-terminal") return { outcome: "already-ended", ...(result.state?.status ? { status: result.state.status } : {}) };
    if (result.outcome === "owned-elsewhere") return { outcome: "held-elsewhere" };
    // A trigger's run that waits for its launch would start at the next round, so its claim stops it.
    // A round that held the claim's lock may have launched it meanwhile, and then its worker gets the signal.
    if (result.outcome !== "missing" || stopWaitingClaim(paths, record)) {
      recordAction(paths, { act: "stop", ...who, runId });
      return { outcome: "stopped" };
    }
    if (!workerAlive((record = needRecord(paths, runId)))) return { outcome: "never-started" };
  }
  markClaimStopped(paths, record);
  process.kill(record.pid!, "SIGTERM");
  recordAction(paths, { act: "stop", ...who, runId });
  return { outcome: "stopping" };
}
