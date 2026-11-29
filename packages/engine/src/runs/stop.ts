// The stop of a whole run: the run itself, then each run under it that a step started with
// `sous run`, and the runs those started in turn.

import type { RunStatus } from "./persistence/run-persistence.js";
import type { Who } from "./actions.js";
import type { HomePaths } from "./home.js";
import { needRecord } from "./records.js";
import { stopOneRun, stopRunsUnder } from "./worker.js";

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
  const own = stopOneRun(paths, record, who);
  // The runs under it are read after the run's own stop, so a child run that a step started
  // before the run got its signal is found.
  const children = stopRunsUnder(paths, record.runId, who);
  return children.length ? { ...own, children } : own;
}
