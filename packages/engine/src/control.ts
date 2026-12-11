// The run functions that act on a run that exists (design 6.7 and 6.8): tell and resume. Each
// changes the run's files under its lock, and starts a new worker when the run goes on. A tell
// writes an event that the worker takes into the entry's inbox, so a tell reaches a worker that
// runs, and waits in the events for the worker a resume starts.

import type { ResumeRequest, TellRequest } from "@sous-run/sdk";
import { Problem, Usage } from "./errors.js";
import { appendEvents } from "./events.js";
import type { HomePaths } from "./home.js";
import type { RunRecord } from "./record.js";
import { shownStatus, startWorker } from "./runs.js";
import { entryPart, type EntryState, type RunState } from "./state.js";
import { readRecord, readState, runPaths, withRun } from "./store.js";

/** The record of run `id`, or a Problem when there is none. */
export function recordOf(home: HomePaths, id: string): RunRecord {
  const record = readRecord(runPaths(home, id));
  if (!record) throw new Problem(`There is no run ${id}.`);
  return record;
}

/** The entries a tell may reach: each one at work or asking. */
function reachable(state: RunState): EntryState[] {
  const current = state.frames[""]?.current;
  return current && !current.handed ? [current] : [];
}

/** What the run is doing, for a refused tell. */
function doing(record: RunRecord, state: RunState): string {
  const status = shownStatus(record);
  const [entry] = reachable(state);
  if (!entry) return `Run ${record.id} is ${status}, with no step at work.`;
  return `Run ${record.id} is ${status}, with ${entry.path} ${entry.asked ? "asking a question" : "at work"}.`;
}

/** The entry that the path `wanted` names among `entries`. A path with no number means the step's current entry. */
function named(entries: EntryState[], wanted: string): EntryState | undefined {
  const { n } = entryPart(wanted);
  return entries.find((entry) => (n === undefined ? entry.step === wanted : entry.path === wanted));
}

/**
 * Sends a message to the agent of an entry at work or asking. For an entry that asked, it is the
 * answer, and a run that waits for it goes on. Gives the line a person reads.
 */
export function tellRun(home: HomePaths, id: string, request: TellRequest): string {
  const text = request.text.trim();
  if (!text) throw new Usage("The message is empty.");
  const run = runPaths(home, id);
  recordOf(home, id);
  return withRun(run, () => {
    const record = recordOf(home, id);
    const status = shownStatus(record);
    if (status === "done") throw new Problem(`Run ${id} is done, so no step reads a message to it.`);
    const state = readState(run);
    const entries = reachable(state);
    let entry: EntryState | undefined;
    if (request.entry !== undefined) {
      entry = named(entries, request.entry);
      if (!entry) throw new Problem(`${request.entry} is not at work or asking, so it reads no message. ${doing(record, state)}`);
    } else if (entries.length === 1) {
      entry = entries[0];
    } else if (entries.length === 0) {
      throw new Problem(`No step of run ${id} is at work or asking, so no step reads a message. ${doing(record, state)}`);
    } else {
      throw new Usage(`Name the entry. These are at work or asking: ${entries.map((one) => one.path).join(", ")}.`);
    }
    const path = entry!.path;
    appendEvents(run, [entry!.asked ? { kind: "answer", frame: "", entry: path, text, by: "person" } : { kind: "tell", frame: "", entry: path, text }]);
    if (status === "waiting") startWorker(home, id);
    if (status === "running" || status === "waiting") return `Sent to ${path}.`;
    return `Sent to ${path}. Run ${id} is ${status}, so the message waits for sous resume ${id}.`;
  });
}

/**
 * Starts a worker again after a stop, a failure, a kill or a block. A blocked step gets one more
 * entry, and a turn that was cut goes on in its session with "Continue the task."
 */
export function resumeRun(home: HomePaths, id: string, request: ResumeRequest = {}): RunRecord {
  if (request.set?.length) throw new Usage("sous cannot change a setting on resume yet.");
  recordOf(home, id);
  return withRun(runPaths(home, id), () => {
    const status = shownStatus(recordOf(home, id));
    if (status === "done") throw new Problem(`Run ${id} is done, so there is nothing to resume.`);
    if (status === "running") throw new Problem(`Run ${id} runs already.`);
    return startWorker(home, id);
  });
}
