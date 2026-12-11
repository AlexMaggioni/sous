// The run functions that act on a run that exists (design 6.8): resume. Each changes the run's
// files under its lock, and starts a new worker when the run goes on.

import type { ResumeRequest } from "@sous-run/sdk";
import { Problem, Usage } from "./errors.js";
import type { HomePaths } from "./home.js";
import type { RunRecord } from "./record.js";
import { shownStatus, startWorker } from "./runs.js";
import { readRecord, runPaths } from "./store.js";

/** The record of run `id`, or a Problem when there is none. */
export function recordOf(home: HomePaths, id: string): RunRecord {
  const record = readRecord(runPaths(home, id));
  if (!record) throw new Problem(`There is no run ${id}.`);
  return record;
}

/**
 * Starts a worker again after a stop, a failure, a kill or a block. A blocked step gets one more
 * entry, and a turn that was cut goes on in its session with "Continue the task."
 */
export function resumeRun(home: HomePaths, id: string, request: ResumeRequest = {}): RunRecord {
  if (request.set?.length) throw new Usage("sous cannot change a setting on resume yet.");
  const record = recordOf(home, id);
  const status = shownStatus(record);
  if (status === "done") throw new Problem(`Run ${id} is done, so there is nothing to resume.`);
  if (status === "running") throw new Problem(`Run ${id} runs already.`);
  return startWorker(home, id);
}
