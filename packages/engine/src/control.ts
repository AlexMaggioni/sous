// The run functions that act on a run that exists (design 4.4, 6.5, 6.7 and 6.8): tell, approve,
// stop, resume and the hold of sous join. Each changes the run's files under its lock, and starts a
// new worker when the run goes on. A tell or a choice at an approval writes an event that the worker
// takes in, so it reaches a worker that runs, and waits in the events for the worker a resume
// starts. A resume's --set changes the model and the effort of the plan in run.json.
//
// Between a record, a worker and a stop, the rules of the old runs.ts hold. A stop signals the
// worker, which writes the stop itself. When a resume starts another worker meanwhile, the stop
// looks again and signals that one too, so the run never shows stopped with a worker alive. Of a
// stop and a resume at once, the stop wins.
//
// A hold given while no worker runs starts the held entry's count of turns with no handoff over in
// state.json, since the person speaks to the agent in the session (decision 107). A worker that
// runs does this itself when it gives the hold.
//
// An entry is named by its path in any frame (7.1), and a path whose last part has no number names
// that step's current or last entry in its frame. A helper that waits for the person's approval
// (8.3) is named by its frame path, and its exits are approve and refuse.

import type { ApproveRequest, HoldAnswer, HoldRequest, ReleaseRequest, ResumeRequest, TellRequest } from "@sous-run/sdk";
import { isEntryPath, readEntry } from "./entries.js";
import { Missing, Problem, Usage } from "./errors.js";
import { goOn, unqueue } from "./dispatch.js";
import { appendEvents, change, readEvents } from "./events.js";
import { keptEnv, type HomePaths } from "./home.js";
import { alive } from "./lock.js";
import { seatOf } from "./machine.js";
import { helperApprovals } from "./helpers.js";
import { openApprovals } from "./move.js";
import type { AgentStep, Plan } from "./plan.js";
import type { RunRecord } from "./record.js";
import { endLeftovers, shownStatus, signal } from "./runs.js";
import { checkSets, readSets, setsAsk, type Asked, type Offers, type SetTarget } from "./settings.js";
import { currentEntries, entryAt, entryPart, frameOf, inFrame, OVERSEER, stepAt, type EntryState, type RunState } from "./state.js";
import { readHold, readRecord, readState, runPaths, updateRecord, withRun, writeHold, type RunPaths } from "./store.js";

/** How long a stop waits for a worker to end on SIGTERM before it kills it. */
const STOP_MS = 10_000;
/** How long a stop waits for a starting worker to have a pid. */
const NO_PID_MS = 5_000;
/**
 * How long a hold call waits for the worker to give the hold before it answers { given: false }.
 * httpFetch, the fetch of the cli and `sous mcp`, gives up on an answer after 300 s by default, and
 * a turn may take longer to cut. Tests set a shorter time with SOUS_HOLD_MS.
 */
const HOLD_MS = 60_000;

/** How long a hold call waits: SOUS_HOLD_MS when it is a number above 0, else HOLD_MS. */
function holdMs(): number {
  const set = Number(keptEnv(["SOUS_HOLD_MS"]).SOUS_HOLD_MS);
  return set > 0 ? set : HOLD_MS;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The record of run `id`, or a Problem when there is none. */
export function recordOf(home: HomePaths, id: string): RunRecord {
  const record = readRecord(runPaths(home, id));
  if (!record) throw new Missing(`There is no run ${id}.`);
  return record;
}

/** The entries a tell may reach: each agent step's entry at work or asking, in any frame. */
function reachable(plan: Plan, state: RunState): EntryState[] {
  return currentEntries(state).filter((entry) => !entry.handed && stepAt(plan, entry.path)?.kind === "agent");
}

/** What the run is doing, for a refused tell or choice. */
function doing(run: RunPaths, record: RunRecord, state: RunState): string {
  const status = shownStatus(record);
  const start = `Run ${record.id} is ${status}`;
  const events = readEvents(run, state.seen);
  const [approval] = [...openApprovals(record.plan, state, events).map((entry) => entry.path), ...helperApprovals(state, events)];
  if (approval) return `${start}, with ${approval} waiting for sous approve.`;
  const script = currentEntries(state).find((entry) => !entry.handed && stepAt(record.plan, entry.path)?.kind === "script");
  if (script) return `${start}, with ${script.path} running its script.`;
  const [entry] = reachable(record.plan, state);
  if (!entry) return `${start}, with no step at work.`;
  return `${start}, with ${entry.path} ${entry.asked ? "asking a question" : "at work"}.`;
}

/** The entry that the path `wanted` names among `entries`. A path with no number means the step's current entry in its frame. */
function named(entries: EntryState[], wanted: string): EntryState | undefined {
  const { step, n } = entryPart(wanted);
  return entries.find((entry) => (n === undefined ? frameOf(entry.path) === frameOf(wanted) && entry.step === step : entry.path === wanted));
}

/**
 * Sends a message to the agent of an entry at work or asking. For an entry that asked, it is the
 * answer, and a run that waits for it goes on. A tell or an answer records `by`, the entry of the
 * agent that sent it, and an answer with none is the person's (decision 105). Gives the line a
 * person reads.
 */
export function tellRun(home: HomePaths, id: string, request: TellRequest): string {
  const text = request.text.trim();
  if (!text) throw new Usage("The message is empty.");
  const run = runPaths(home, id);
  recordOf(home, id);
  // The run goes on once its lock is released, so nothing waits on the dispatcher under it.
  const decided = withRun(run, () => {
    const record = recordOf(home, id);
    const status = shownStatus(record);
    if (status === "done") throw new Problem(`Run ${id} is done, so no step reads a message to it.`);
    const state = readState(run);
    const entries = reachable(record.plan, state);
    let entry: EntryState | undefined;
    if (request.entry !== undefined) {
      entry = named(entries, request.entry);
      if (!entry) throw new Problem(`${request.entry} is not at work or asking, so it reads no message. ${doing(run, record, state)}`);
    } else if (entries.length === 1) {
      entry = entries[0];
    } else if (entries.length === 0) {
      throw new Problem(`No step of run ${id} is at work or asking, so no step reads a message. ${doing(run, record, state)}`);
    } else {
      throw new Usage(`Name the entry. These are at work or asking: ${entries.map((one) => one.path).join(", ")}.`);
    }
    const path = entry!.path;
    const by = request.by === undefined ? {} : { by: request.by };
    const frame = frameOf(path);
    appendEvents(run, [entry!.asked ? { kind: "answer", frame, entry: path, text, by: request.by ?? "person" } : { kind: "tell", frame, entry: path, text, ...by }]);
    return { line: goesOn(status) ? `Sent to ${path}.` : `Sent to ${path}. Run ${id} is ${status}, so the message waits for sous resume ${id}.`, status };
  });
  if (decided.status === "waiting") goOn(home, id, true, false);
  return decided.line;
}

/** True for a run that reads a message or a choice without a resume: one that runs, waits for the person, or waits in the queue. */
const goesOn = (status: ReturnType<typeof shownStatus>): boolean => status === "running" || status === "waiting" || status === "queued";

/**
 * Picks an exit of the approval that waits, the first one when none is named, with the person's
 * note. With several waiting, such as one in each branch of a parallel step, the approval must be
 * named (6.5). Gives the line a person reads. A run that is stopped, blocked, failed or interrupted keeps
 * the choice for the worker a resume starts.
 */
export function approveRun(home: HomePaths, id: string, request: ApproveRequest): string {
  const run = runPaths(home, id);
  recordOf(home, id);
  const decided = withRun(run, () => {
    const record = recordOf(home, id);
    const status = shownStatus(record);
    if (status === "done") throw new Problem(`Run ${id} is done, so there is nothing to approve.`);
    const state = readState(run);
    const events = readEvents(run, state.seen);
    const entries = openApprovals(record.plan, state, events);
    const helpers = helperApprovals(state, events);
    let path: string | undefined;
    if (request.entry !== undefined) {
      path = helpers.includes(request.entry) ? request.entry : named(entries, request.entry)?.path;
      if (!path) throw new Problem(`${request.entry} is not an approval that waits, so there is nothing to approve. ${doing(run, record, state)}`);
    } else {
      const waiting = [...entries.map((one) => one.path), ...helpers];
      if (waiting.length > 1) throw new Usage(`Name the entry. These approvals wait: ${waiting.join(", ")}.`);
      path = waiting[0];
      if (!path) throw new Problem(`No approval of run ${id} waits, so there is nothing to approve. ${doing(run, record, state)}`);
    }
    const names = helpers.includes(path) ? ["approve", "refuse"] : stepAt(record.plan, path)!.exits.map((exit) => exit.name);
    const exit = request.exit ?? names[0]!;
    if (!names.includes(exit)) throw new Usage(`The approval ${path} has no exit named ${exit}. Its exits: ${names.join(", ")}.`);
    const note = request.note?.trim();
    // A helper's choice carries its starter's entry in entry and the helper's frame path in helper (decision 116).
    const at = helpers.includes(path) ? { frame: frameOf(frameOf(path)), entry: frameOf(path), helper: path } : { frame: frameOf(path), entry: path };
    appendEvents(run, [{ kind: "approved", ...at, exit, ...(note ? { note } : {}) }]);
    const chose = `Chose the exit ${exit} at ${path}.`;
    return { line: goesOn(status) ? chose : `${chose} Run ${id} is ${status}, so the choice waits for sous resume ${id}.`, status };
  });
  if (decided.status === "waiting") goOn(home, id, true, false);
  return decided.line;
}

/** The agent steps a --set can name, each with that name: an agent step of the run's own workflow, or an agent branch of a parallel step by the parallel step's id. */
function setSteps(plan: Plan): Array<{ name: string; step: AgentStep }> {
  return plan.steps.flatMap((step) => {
    if (step.kind === "agent") return [{ name: step.id, step }];
    if (step.kind !== "parallel") return [];
    return step.branches.flatMap((branch) => branch.plan.steps.flatMap((one) => (one.kind === "agent" ? [{ name: step.id, step: one }] : [])));
  });
}

/**
 * Checks a resume's --set values against the plan, as a run's start checks them, and gives what
 * writes them into a plan. A session cannot move to another program, so a harness is refused.
 */
async function resumeSets(plan: Plan, sets: string[], offers?: (asked: Asked) => Promise<Offers>): Promise<(plan: Plan) => void> {
  for (const text of sets) {
    if (/^(?:[^.=]+\.)?harness=/.test(text)) throw new Usage(`--set ${text}: a session cannot move to another program, so sous resume takes model and effort only.`);
  }
  const targets: SetTarget[] = setSteps(plan).map(({ name, step }) => ({ step: name, harness: step.settings.harness }));
  const { read, problems } = readSets(sets, targets);
  if (!problems.length) {
    const asked: Asked = {};
    setsAsk(read, asked);
    problems.push(...checkSets(read, offers && Object.keys(asked).length ? await offers(asked) : {}));
  }
  if (problems.length) throw new Usage(problems.join(" "));
  return (fresh) =>
    setSteps(fresh).forEach(({ step }, index) => {
      const { model, effort } = targets[index]!;
      if (model !== undefined) step.settings.model = model;
      if (effort !== undefined) step.settings.effort = effort;
    });
}

/**
 * Starts a worker again after a stop, a failure, a kill or a block, and writes the status event
 * that says the run runs again (decision 108). A blocked step gets one more entry, and a turn that
 * was cut goes on in its session with "Continue the task." The record is read again under the
 * lock: another call may have started a worker since, or stopped the run. The --set values change
 * the plan under the same lock. `offers` checks a model against what the program offers. With
 * `onlyInterrupted`, as recovery calls it, a run that is not interrupted at either read stays as it
 * is, so a sous stop that lands while recovery waits wins (design 9.5).
 */
export async function resumeRun(home: HomePaths, id: string, request: ResumeRequest = {}, offers?: (asked: Asked) => Promise<Offers>, onlyInterrupted = false): Promise<RunRecord> {
  const record = recordOf(home, id);
  const refuse = (status: ReturnType<typeof shownStatus>) => {
    if (status === "done") throw new Problem(`Run ${id} is done, so there is nothing to resume.`);
    if (status === "running") throw new Problem(`Run ${id} runs already.`);
    if (status === "queued") throw new Problem(`Run ${id} waits in the queue for a slot already.`);
    if (onlyInterrupted && status !== "interrupted") throw new Problem(`Run ${id} ${status === "stopped" ? "was stopped" : `became ${status}`} meanwhile, so sous left it as it is.`);
  };
  refuse(shownStatus(record));
  const apply = request.set?.length ? await resumeSets(record.plan, request.set, offers) : undefined;
  if (shownStatus(record) === "interrupted") await endLeftovers(home, id, record.pid);
  const run = runPaths(home, id);
  withRun(run, () => {
    const again = recordOf(home, id);
    refuse(shownStatus(again));
    if (again.status !== record.status || again.pid !== record.pid) throw new Problem(`Run ${id} became ${shownStatus(again)} meanwhile, so sous resume left it as it is. Resume it again to go on.`);
    if (apply) updateRecord(run, (now) => apply(now.plan));
  });
  // Recovery's resume goes to the front of the queue, and sous resume to the back. The log shows
  // the run running again when its worker starts (decision 108).
  return goOn(home, id, onlyInterrupted, true);
}

/**
 * Writes the run stopped, under the lock, only while its record is as `seen` left it: the same
 * status and the same worker. Gives false when another call changed it meanwhile, so the caller
 * reads the record again.
 */
function stopAsSeen(run: RunPaths, seen: RunRecord, reason: string): boolean {
  return withRun(run, () => {
    const now = readRecord(run);
    if (!now || now.status !== seen.status || now.pid !== seen.pid) return false;
    // The event goes first, so a reader that sees the record stopped finds its event.
    appendEvents(run, [{ kind: "status", frame: "", status: "stopped", reason }]);
    updateRecord(run, (record) => {
      record.status = "stopped";
      record.endedAt = new Date().toISOString();
      record.reason = reason;
      delete record.limit;
    });
    return true;
  });
}

/**
 * Stops the run and keeps its folder and its sessions, and gives its record after. A worker that
 * lives gets SIGTERM and writes the stop itself, and after STOP_MS it is killed. A run that is
 * done, failed, stopped or blocked stays as it is.
 */
export async function stopRun(home: HomePaths, id: string): Promise<RunRecord> {
  const run = runPaths(home, id);
  recordOf(home, id);
  const noPidUntil = Date.now() + NO_PID_MS;
  for (;;) {
    const record = recordOf(home, id);
    const status = shownStatus(record);
    if (status === "waiting") {
      stopAsSeen(run, record, "Stopped while it waited for the person.");
      continue;
    }
    if (status === "queued") {
      unqueue(home, id);
      stopAsSeen(run, record, "Stopped while it waited for a slot.");
      continue;
    }
    if (status === "interrupted") {
      await endLeftovers(home, id, record.pid);
      stopAsSeen(run, record, "Stopped after its worker had ended. sous stop ended the programs it left.");
      continue;
    }
    if (status !== "running") return record;
    if (record.pid === undefined) {
      // A worker is being started. One that never got a pid is no worker at all.
      if (Date.now() > noPidUntil) stopAsSeen(run, record, "Stopped before its worker started.");
      else await sleep(100);
      continue;
    }
    const worker = record.pid;
    signal(worker, "SIGTERM");
    const same = () => {
      const now = readRecord(run);
      return now?.pid === worker && shownStatus(now) === "running";
    };
    const end = Date.now() + STOP_MS;
    while (same() && Date.now() < end) await sleep(100);
    if (!same()) {
      // The worker wrote its end, and it exits next. The stop returns once it has.
      while (alive(worker) && Date.now() < end) await sleep(50);
      continue;
    }
    signal(worker, "SIGKILL");
    while (alive(worker)) await sleep(50);
    await endLeftovers(home, id, worker);
    stopAsSeen(run, { ...record, pid: worker }, `Stopped by sous stop, which killed the worker after ${STOP_MS / 1000} seconds.`);
  }
}

/** The entry `wanted` names: the path, or for a last part with no number that step's current or last entry in its frame. */
export function entryPath(state: RunState, wanted: string): string {
  const { step, n } = entryPart(wanted);
  if (n !== undefined || wanted === OVERSEER) return wanted;
  const frame = state.frames[frameOf(wanted)];
  if (frame?.current?.step === step) return frame.current.path;
  const count = frame?.counts[step];
  return count ? inFrame(frameOf(wanted), `${step}.${count}`) : wanted;
}

/**
 * The program's session id of entry `path`: from the state for a frame's current entry or the
 * overseer, else from its entry.json.
 */
export function sessionIdOf(run: RunPaths, record: RunRecord, state: RunState, path: string): string | undefined {
  if (path === OVERSEER) return state.overseer?.session.id ?? readEntry(run, path)?.session;
  if (!entryAt(state, path)) return readEntry(run, path)?.session;
  const step = stepAt(record.plan, path);
  return step?.kind === "agent" ? state.frames[frameOf(path)]?.sessions[step.session]?.id : undefined;
}

/**
 * Marks an entry's session as held by process `pid`, as sous join does before it opens the session.
 * When the entry is the one at work or the overseer, a worker that runs cuts the entry's turn,
 * closes its program, and writes the hold given. Otherwise the hold is given at once. It answers { given: true } once the hold is given, so the
 * caller may open the session: when the worker gave it, or when the worker ended, since then no
 * program has the session open. When the hold is not given within `waitMs`, it answers
 * { given: false }, the hold stays marked, and the caller asks again with the same pid. A call of
 * the process that holds the entry already keeps the hold as it is. A hold let go, or taken by
 * another process, while it waits ends the wait with a refusal. A name that is no entry path is a
 * run with no such entry, as in join.
 */
export async function holdEntry(home: HomePaths, id: string, request: HoldRequest, waitMs = holdMs()): Promise<HoldAnswer> {
  const run = runPaths(home, id);
  const record = recordOf(home, id);
  if (!isEntryPath(request.entry)) throw new Missing(`Run ${id} has no entry ${request.entry}.`);
  if (record.status === "done") throw new Problem(`Run ${id} is done, so its steps take no more turns.`);
  if (shownStatus(record) === "interrupted") await endLeftovers(home, id, record.pid);
  const path = withRun(run, () => {
    const now = recordOf(home, id);
    const state = readState(run);
    const path = entryPath(state, request.entry);
    if (!sessionIdOf(run, now, state, path)) throw new Problem(`${path} has no session yet, so there is nothing to join.`);
    const hold = readHold(run);
    if (hold && alive(hold.pid) && hold.pid !== request.pid) throw new Problem(`Process ${hold.pid} holds the session of ${hold.entry} already.`);
    if (hold?.entry === path && hold.pid === request.pid) return path;
    const worker = shownStatus(now) === "running" && seatOf(state, path) !== undefined;
    writeHold(run, { entry: path, pid: request.pid, ...(worker ? {} : { given: true as const }) });
    if (!worker) startOver(run, path);
    return path;
  });
  return { given: await heldGiven(home, id, path, request.pid, Date.now() + waitMs) };
}

/**
 * Starts the count of turns with no handoff of entry `path` over, when it is the entry at work or
 * the overseer, for a hold given while no worker runs (decision 107). Called under the run's lock.
 */
function startOver(run: RunPaths, path: string): void {
  if (seatOf(readState(run), path)?.bare === undefined) return;
  change(run, (state) => {
    delete seatOf(state, path)!.bare;
  });
}

/**
 * Waits until the hold of process `pid` on entry `path` is given, and gives true then. A worker that
 * ended gives it, as it left no program open. It refuses when the hold is let go or is another's. It
 * gives false at time `until`, and when process `pid` died, as nothing waits for the answer then.
 */
async function heldGiven(home: HomePaths, id: string, path: string, pid: number, until: number): Promise<boolean> {
  const run = runPaths(home, id);
  const mine = (hold: ReturnType<typeof readHold>) => hold?.entry === path && hold.pid === pid;
  for (;;) {
    const hold = readHold(run);
    if (!mine(hold)) throw new Problem(`The hold of ${path} was let go before the worker gave it.`);
    if (hold!.given) return true;
    if (!alive(pid)) return false;
    if (shownStatus(recordOf(home, id)) !== "running") {
      withRun(run, () => {
        const now = readHold(run);
        if (!mine(now)) return;
        writeHold(run, { ...now!, given: true });
        startOver(run, path);
      });
      continue;
    }
    if (Date.now() >= until) return false;
    await sleep(Math.min(100, until - Date.now()));
  }
}

/**
 * Lets go of the hold on an entry's session. The entry goes on in its session with "Continue the
 * task." A name that is no entry path is a run with no such entry.
 */
export function releaseHold(home: HomePaths, id: string, request: ReleaseRequest): void {
  const run = runPaths(home, id);
  recordOf(home, id);
  if (!isEntryPath(request.entry)) throw new Missing(`Run ${id} has no entry ${request.entry}.`);
  withRun(run, () => {
    const hold = readHold(run);
    if (hold && hold.entry === entryPath(readState(run), request.entry)) writeHold(run, undefined);
  });
}
