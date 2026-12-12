// The run's worker (design 9.1): one process per run, started detached by the run functions. It
// takes the run, opens the endpoint, and loops: it takes in the tells and answers the run
// functions wrote, moves the frames, starts a turn for each seat that needs one, and steers the
// messages that came meanwhile into running turns. It ends when the run ends or can only wait,
// and writes how the run ended. A run that waits for the person gets a new worker from the call
// that answers it.
//
// Before the first step works in a new worktree, the worker runs the project's setup there (6.9).
// A script step's entry runs its script as a job, as an agent step's entry runs a turn.
//
// A step's agent whose helpers still work waits for their messages, with no "Continue" (8.3). A
// helper's new worktree runs the project's setup as a job keyed by the helper's frame path, and a
// helper that waits for the person's approval makes the run wait as an approval step does. The
// worktree of a parallel step's branch is made the same way, outside the run's lock, and its setup
// runs as a job keyed by the branch's frame path (8.2). A blocked frame holds only itself: the run
// is blocked once nothing else runs.
//
// While a live process holds an entry's session (sous join, design 6.8), the worker cuts the
// entry's turn once the program has its message, closes the program, writes the hold given, and
// starts no turn of the entry until the hold is let go. The entry then goes on in its session with
// "Continue the task." The person speaks to the agent there, so the hold starts the entry's count
// of turns with no handoff over (decision 107).

import { randomUUID } from "node:crypto";
import { createHarness, type Harness } from "@sous-run/harnesses";
import type { NewEvent } from "./events.js";
import { appendEvents, change, readEvents } from "./events.js";
import { openEndpoint } from "./endpoint.js";
import { updateEntry } from "./entries.js";
import { readConfig, type HomePaths } from "./home.js";
import { alive } from "./lock.js";
import { agentStep, seatOf, seats, settingsOf, type Ctx, type Outcome } from "./machine.js";
import { branchSetups, placeBranches } from "./branches.js";
import { helperApprovals, helperPlaces, openHelpers, placeApproved } from "./helpers.js";
import { absorb, advance, approving, forSeat, pickUpState } from "./move.js";
import type { SessionSettings } from "./plan.js";
import type { RunRecord } from "./record.js";
import { helperSetups, needsSetup, runBranchSetup, runHelperSetup, runScriptStep, runSetup } from "./script-runs.js";
import { endOut } from "./scripts.js";
import { currentEntries, entryAt, frameKind, frameOf, OVERSEER, stepAt } from "./state.js";
import { readHold, readRecord, readState, runPaths, updateRecord, withRun, writeHold, type Hold, type RunPaths } from "./store.js";
import { pause, runTurn } from "./turn.js";

/** How often the loop looks at the run's files while turns run. */
const POLL_MS = 200;
/** How long the worker waits for each program to close at its end. */
const RELEASE_MS = 10_000;

/**
 * Takes the run for this process: only a running run that no other live worker has. A resumed
 * run's overseer entry goes on, so its entry.json loses the endedAt the run's end gave it.
 */
function pickUp(run: RunPaths): RunRecord | undefined {
  return withRun(run, () => {
    const record = readRecord(run);
    if (record?.status !== "running") return undefined;
    if (record.pid !== undefined && record.pid !== process.pid && alive(record.pid)) return undefined;
    const taken = updateRecord(run, (r) => {
      r.pid = process.pid;
      delete r.limit;
    });
    change(run, (state) => pickUpState(state));
    updateEntry(run, OVERSEER, (file) => {
      delete file.endedAt;
    });
    return taken;
  });
}

/** True when a seat needs a turn, or a script step's entry its script, and no job runs for it. An approval needs none. */
function needsTurn(ctx: Ctx, key: string): boolean {
  if (ctx.jobs.has(key)) return false;
  if (key === OVERSEER) return ctx.state.overseer?.asking !== undefined;
  const entry = entryAt(ctx.state, key);
  if (!entry || entry.handed || entry.blocked) return false;
  const kind = stepAt(ctx.plan, key)?.kind;
  if (kind === "agent" && !entry.inbox.length && !entry.unsent && !entry.goOn && openHelpers(ctx.state, key).length) return false;
  return kind === "script" || (kind === "agent" && !entry.asked);
}

/** Starts a turn of the seat, or the script of a script step's entry, as a job. A job that throws fails the run. */
function startJob(ctx: Ctx, key: string): void {
  const script = key !== OVERSEER && stepAt(ctx.plan, key)?.kind === "script";
  const job = (script ? runScriptStep(ctx, key) : runTurn(ctx, key))
    .catch((error: unknown) => {
      ctx.failure ??= `${key}: ${error instanceof Error ? error.message : String(error)}`;
    })
    .finally(() => ctx.jobs.delete(key));
  ctx.jobs.set(key, job);
}

/** Runs the project's setup in a helper's or a branch's new worktree as a job, keyed by its frame path. A job that throws fails the run. */
function startSetupJob(ctx: Ctx, path: string): void {
  const job = (frameKind(path) === "branch" ? runBranchSetup(ctx, path) : runHelperSetup(ctx, path))
    .catch((error: unknown) => {
      ctx.failure ??= `${path}: ${error instanceof Error ? error.message : String(error)}`;
    })
    .finally(() => ctx.jobs.delete(path));
  ctx.jobs.set(path, job);
}

/** Sends the tells that came for the seat after its running turn started into that turn, each once. */
function steer(ctx: Ctx, key: string): void {
  const live = ctx.live.get(key);
  const seat = seatOf(ctx.state, key);
  if (!live?.send || !seat) return;
  for (const item of seat.inbox) {
    if (item.kind !== "tell" || live.tried.has(item.seq) || live.kept.includes(item.seq)) continue;
    live.tried.add(item.seq);
    live.send(item.note === undefined ? item.text : `${item.note}\n\n${item.text}`, randomUUID()).then(
      (outcome) => {
        if (outcome !== "delivered") return;
        live.steered = true;
        ctx.update((state) => {
          const now = seatOf(state, key);
          if (now) now.inbox = now.inbox.filter((one) => one.seq !== item.seq);
        });
      },
      () => {},
    );
  }
}

/** The hold of a process that lives, or undefined. */
function liveHold(ctx: Ctx): Hold | undefined {
  const hold = readHold(ctx.run);
  return hold && alive(hold.pid) ? hold : undefined;
}

/**
 * Does for a held seat what its hold asks: cuts its turn once the program has the message, or,
 * with no turn, closes the program that keeps its session open, writes the hold given and starts
 * the seat's count of turns with no handoff over. Gives true while the seat would take a turn, so
 * the worker waits for the hold instead of ending.
 */
async function holdSeat(ctx: Ctx, key: string, hold: Hold): Promise<boolean> {
  const seat = seatOf(ctx.state, key);
  const live = ctx.live.get(key);
  if (ctx.jobs.has(key)) {
    if (live?.cuttable) live.cut.abort();
    return true;
  }
  if (!hold.given) {
    const session = key === OVERSEER ? ctx.state.overseer?.session.id : ctx.state.frames[frameOf(key)]?.sessions[agentStep(ctx.plan, key).session]?.id;
    if (session) await ctx.harness(settingsOf(ctx, key).harness).release(session);
    withRun(ctx.run, () => {
      const now = readHold(ctx.run);
      if (now?.entry === hold.entry && now.pid === hold.pid) writeHold(ctx.run, { ...now, given: true });
    });
  }
  if (seat?.bare !== undefined) {
    ctx.update((state) => {
      delete seatOf(state, key)!.bare;
    });
  }
  return !!seat && !seat.handed && !seat.asked;
}

/** Cuts every running turn and waits until each has ended, with the scripts that run. */
async function cutAll(ctx: Ctx): Promise<void> {
  for (const live of ctx.live.values()) live.cut.abort();
  await Promise.all(ctx.jobs.values());
  await Promise.allSettled(ctx.scripts);
}

/** The loop. It gives how it ends: an end of the run, or idle when nothing can move. */
async function drive(ctx: Ctx): Promise<Outcome> {
  for (;;) {
    if (ctx.signal.aborted) {
      await cutAll(ctx);
      return { kind: "stopped" };
    }
    if (ctx.failure !== undefined) {
      await cutAll(ctx);
      return { kind: "failed", reason: ctx.failure };
    }
    if (needsSetup(ctx)) {
      const failed = await runSetup(ctx);
      if (failed) return failed;
      continue;
    }
    absorb(ctx);
    for (const path of helperPlaces(ctx.state)) placeApproved(ctx, path);
    const outcome = advance(ctx);
    if (outcome && outcome.kind !== "blocked") {
      await cutAll(ctx);
      return outcome;
    }
    if (placeBranches(ctx)) continue;
    const hold = liveHold(ctx);
    let holding = false;
    for (const key of seats(ctx.state)) {
      if (hold?.entry === key) holding = (await holdSeat(ctx, key, hold)) || holding;
      else if (ctx.jobs.has(key)) steer(ctx, key);
      else if (needsTurn(ctx, key)) startJob(ctx, key);
    }
    for (const path of [...helperSetups(ctx.state), ...branchSetups(ctx.state)]) if (!ctx.jobs.has(path)) startSetupJob(ctx, path);
    if (ctx.jobs.size === 0 && !holding) return outcome ?? { kind: "idle" };
    await Promise.race([...ctx.jobs.values(), pause(POLL_MS, ctx.signal)]);
  }
}

/**
 * What an idle worker does, under the run's lock: nothing when a tell, an answer or a choice came
 * meanwhile, so the loop goes on, and otherwise the run waits for the person or fails. A run waits
 * for the person when a seat asked them, or an approval waits for their choice. Gives true once it
 * wrote the run's end.
 */
function finish(ctx: Ctx): boolean {
  return withRun(ctx.run, () => {
    if (readEvents(ctx.run, readState(ctx.run).seen).some(forSeat)) return false;
    const record = readRecord(ctx.run);
    if (record?.status !== "running" || record.pid !== process.pid) return true;
    const asked = seats(ctx.state).some((key) => seatOf(ctx.state, key)?.asked?.to === "person");
    const approval = currentEntries(ctx.state).some((entry) => approving(ctx.plan, entry)) || helperApprovals(ctx.state, []).length > 0;
    if (asked || approval) {
      // The event goes first, so a reader that sees the record waiting finds its event.
      appendEvents(ctx.run, [{ kind: "status", frame: "", status: "waiting" }]);
      updateRecord(ctx.run, (r) => {
        r.status = "waiting";
        delete r.limit;
      });
      return true;
    }
    end(ctx, { kind: "failed", reason: "No step can go on, and no step waits for the person." }, undefined);
    return true;
  });
}

/**
 * Writes how the run ended to its events, the overseer's entry.json and then its record, while the
 * run is still this worker's, and removes the output folders of a run that is done. A reader that
 * sees the end in the record, such as sous wait, finds its events.
 */
function end(ctx: Ctx, outcome: Exclude<Outcome, { kind: "idle" }>, signal: string | undefined): void {
  withRun(ctx.run, () => {
    const record = readRecord(ctx.run);
    if (record?.status !== "running" || record.pid !== process.pid) return;
    const reason =
      outcome.kind === "failed" || outcome.kind === "blocked" ? outcome.reason : outcome.kind === "stopped" ? `The worker got ${signal ?? "a signal"}, from sous stop or by hand.` : undefined;
    const events: NewEvent[] = [];
    if (outcome.kind === "blocked") events.push({ kind: "blocked", frame: frameOf(outcome.entry), entry: outcome.entry, reason: outcome.reason });
    events.push({ kind: "status", frame: "", status: outcome.kind, ...(reason === undefined ? {} : { reason }) });
    change(ctx.run, (state, emit) => {
      if (outcome.kind === "blocked" && outcome.taking) state.frames[frameOf(outcome.entry)]!.blocked = outcome.taking;
      for (const event of events) emit(event);
    });
    // The overseer's entry ends with the run, when it is done or failed. A run that has no overseer
    // entry has nothing to change.
    if (outcome.kind === "done" || outcome.kind === "failed") {
      updateEntry(ctx.run, OVERSEER, (file) => {
        file.endedAt = new Date().toISOString();
      });
    }
    // The run's output folders go when it is done. A failed run keeps them, since a resume goes on there (decision 77).
    if (outcome.kind === "done") {
      endOut(ctx.record.folder, ctx.record.id);
      for (const one of [...Object.values(ctx.state.helpers ?? {}), ...Object.values(ctx.state.branches ?? {})]) if (one.worktree) endOut(one.worktree.folder, ctx.record.id);
    }
    updateRecord(ctx.run, (r) => {
      r.status = outcome.kind;
      r.endedAt = new Date().toISOString();
      delete r.limit;
      if (outcome.kind === "done") r.result = outcome.result;
      if (reason !== undefined) r.reason = reason;
    });
  });
}

/** Closes every program the worker kept open, waiting at most RELEASE_MS. */
async function closePrograms(harnesses: Map<string, Harness>): Promise<void> {
  // The wait ends with the closes, so its timer does not keep the process alive after them.
  const closed = new AbortController();
  const all = Promise.all([...harnesses.values()].map((harness) => harness.release())).finally(() => closed.abort());
  await Promise.race([all, pause(RELEASE_MS, closed.signal)]);
}

/** Runs the worker of run `id` until the run ends or can only wait. */
export async function runWorker(home: HomePaths, id: string): Promise<void> {
  const run = runPaths(home, id);
  const record = pickUp(run);
  if (!record) return;
  const controller = new AbortController();
  let signal: string | undefined;
  const onSignal = (name: string) => () => {
    signal ??= name;
    controller.abort();
  };
  process.on("SIGTERM", onSignal("SIGTERM"));
  process.on("SIGINT", onSignal("SIGINT"));

  const config = readConfig(home);
  const harnesses = new Map<string, Harness>();
  const harness = (program: SessionSettings["harness"]): Harness => {
    let made = harnesses.get(program);
    if (!made) {
      const path = program === "claude" ? config.claudePath : config.codexPath;
      made = createHarness(program, { ...(path ? { path } : {}), setting: `${program}Path in ${home.config}` });
      harnesses.set(program, made);
    }
    return made;
  };
  const ctx: Ctx = {
    home,
    run,
    record,
    plan: record.plan,
    state: readState(run),
    signal: controller.signal,
    endpoint: await openEndpoint(),
    harness,
    live: new Map(),
    places: new Map(),
    jobs: new Map(),
    scripts: new Set(),
    setups: new Map(),
    update(edit) {
      return change(run, (state, emit) => {
        const result = edit(state, emit);
        ctx.state = state;
        return result;
      });
    },
  };

  let outcome: Outcome;
  for (;;) {
    try {
      outcome = await drive(ctx);
    } catch (error) {
      await cutAll(ctx);
      outcome = { kind: "failed", reason: error instanceof Error ? error.message : String(error) };
    }
    await closePrograms(harnesses);
    if (outcome.kind !== "idle") break;
    if (finish(ctx)) {
      await ctx.endpoint.close();
      return;
    }
  }
  await ctx.endpoint.close();
  end(ctx, outcome, signal);
}
