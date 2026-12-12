// How the root frame moves (design 6.2, 6.3, 6.5, 6.6 and 6.8): it enters its first step, takes the
// exit of an entry whose handoff went through once its turn has ended, and ends at an exit to done.
// An exit that would pass a step's cap blocks the run instead, and so does a script step that
// failed with no on_fail. An approval step waits for the person's choice. The messages that the run
// functions write as events, a tell or the person's answer, go into the inbox of the entry they are
// for, and the person's choice at an approval becomes the approval's exit. An agent step's or a
// script step's entry starts with an empty output folder (7.2).

import type { EventView } from "@sous-run/sdk";
import { createEntry, updateEntry, writeMessage } from "./entries.js";
import { readEvents, type Emit } from "./events.js";
import { currentEntry, type Ctx, type Outcome } from "./machine.js";
import type { Plan, PlanStep } from "./plan.js";
import { startOut } from "./scripts.js";
import { emptyFrame, stepOf, type EntryState, type RunState, type Taking } from "./state.js";
import { answered, capReason, notYet, type Received } from "./words.js";

/**
 * A tell, an answer sent by a tell, or the person's choice at an approval: the events a worker takes
 * in for an entry. The overseer's answers are the worker's own, so it takes them in as it writes them.
 */
export const forSeat = (event: EventView): event is Extract<EventView, { kind: "tell" | "answer" | "approved" }> =>
  event.kind === "tell" || event.kind === "approved" || (event.kind === "answer" && event.by !== "overseer");

/** True when the entry is an approval step's that waits for the person's choice. */
export const approving = (plan: Plan, entry: EntryState | undefined): entry is EntryState => !!entry && !entry.handed && stepOf(plan, entry.step)?.kind === "approval";

/**
 * The approval that waits for the person's choice: the current entry's, unless a choice for it is in
 * the events already and the worker has not taken it in yet.
 */
export function openApproval(plan: Plan, state: RunState, events: EventView[]): EntryState | undefined {
  const current = state.frames[""]?.current;
  if (!approving(plan, current)) return undefined;
  return events.some((event) => event.kind === "approved" && event.entry === current.path && event.seq > state.seen) ? undefined : current;
}

/** Takes the person's choice at the current approval as its exit, with the note as its message. */
function approved(ctx: Ctx, entry: EntryState | undefined, event: Extract<EventView, { kind: "approved" }>, emit: Emit): void {
  const waits = approving(ctx.plan, entry) && entry.path === event.entry;
  const exit = waits ? stepOf(ctx.plan, entry.step)!.exits.find((one) => one.name === event.exit) : undefined;
  if (!waits || !exit) {
    emit({ kind: "note", frame: "", text: `The choice of ${event.exit} at ${event.entry} came when no such approval waited, so no step takes it.` });
    return;
  }
  const note = event.note === undefined ? {} : { note: event.note };
  entry.handed = { exit: exit.name, to: exit.to, message: event.note ?? "", ...note };
  if (event.note !== undefined) writeMessage(ctx.run, entry.path, event.note);
}

/**
 * Takes the tells, the answers sent by a tell and the choices the worker has not seen into their
 * entry. A tell or an answer starts the entry's count of turns with no handoff over (decision 107).
 */
export function absorb(ctx: Ctx): void {
  const events = readEvents(ctx.run, ctx.state.seen).filter(forSeat);
  if (!events.length) return;
  ctx.update((state, emit) => {
    for (const event of events) {
      if (event.seq <= state.seen) continue;
      state.seen = event.seq;
      const entry = currentEntry(state);
      if (event.kind === "approved") {
        approved(ctx, entry, event, emit);
        continue;
      }
      if (entry?.path !== event.entry || entry.handed) {
        emit({ kind: "note", frame: "", text: `The message for ${event.entry} came after it handed off, so no step reads it.` });
        continue;
      }
      // A tell or an answer starts the count of turns with no handoff over (decision 107).
      delete entry.bare;
      if (!entry.asked) {
        entry.inbox.push({ seq: event.seq, kind: "tell", text: event.text });
        continue;
      }
      if (entry.asked.to === "overseer" && state.overseer) delete state.overseer.asking;
      delete entry.asked;
      entry.inbox.push({ seq: event.seq, kind: "answer", text: answered(event.by ?? "person", event.text) });
    }
  });
}

/**
 * Moves the root frame when it can: enters the first step, or takes the exit of the current entry
 * once its handoff went through and its turn has ended. Gives how the loop ends, or undefined
 * while the run goes on.
 */
export function advance(ctx: Ctx): Outcome | undefined {
  const frame = ctx.state.frames[""] ?? emptyFrame();
  if (frame.ended) return { kind: "done", result: frame.ended.message };
  const current = frame.current;
  if (!current) return enter(ctx, ctx.plan.steps[0]!, undefined);
  if (ctx.jobs.has(current.path)) return undefined;
  if (current.blocked) return { kind: "blocked", reason: current.blocked, entry: current.path };
  if (!current.handed) return undefined;
  const { exit, to, message, code, problems, note } = current.handed;
  const taking: Taking = { from: current.path, step: current.step, exit, to, message, ...(code === undefined ? {} : { code }), ...(problems ? { problems } : {}), ...(note === undefined ? {} : { note }) };
  if (to === "done") {
    ctx.update((state) => {
      const root = state.frames[""]!;
      root.ended = { message, entry: current.path };
      delete root.current;
      ended(ctx, taking);
    });
    return { kind: "done", result: message };
  }
  const step = stepOf(ctx.plan, to);
  if (!step) return { kind: "failed", reason: `The step ${current.step} took the exit ${exit} to ${to}, a step the plan lacks.` };
  return enter(ctx, step, taking);
}

/** Writes the end of the entry that takes the exit to its entry.json. Called under the run's lock. */
function ended(ctx: Ctx, taking: Taking): void {
  updateEntry(ctx.run, taking.from, (file) => {
    file.endedAt = new Date().toISOString();
    file.exit = taking.exit;
    file.to = taking.to;
  });
}

/** What an entry receives by the exit it came by, after the kind of step that took it (5.2). */
function receivedOf(plan: Plan, taking: Taking): Received {
  const kind = stepOf(plan, taking.step)?.kind;
  if (kind === "script") return { kind: "script", step: taking.step, code: taking.code ?? 0, output: taking.message, ...(taking.problems ? { problems: taking.problems } : {}) };
  if (kind === "approval") return { kind: "approval", step: taking.step, exit: taking.exit, ...(taking.note === undefined ? {} : { note: taking.note }) };
  return { kind: "handoff", step: taking.step, message: taking.message };
}

/** Enters `step` as a new entry, unless the step is of a kind this engine cannot run yet or its cap is reached. */
function enter(ctx: Ctx, step: PlanStep, taking: Taking | undefined): Outcome | undefined {
  if (step.kind === "workflow" || step.kind === "parallel") return { kind: "failed", reason: notYet(step.kind) };
  const frame = ctx.state.frames[""] ?? emptyFrame();
  const count = frame.counts[step.id] ?? 0;
  if (taking && step.maxEntries !== undefined && count >= step.maxEntries + (frame.extra[step.id] ?? 0)) {
    return { kind: "blocked", reason: capReason(step.id, count), entry: taking.from, taking };
  }
  let dropped: string | undefined;
  ctx.update((state, emit) => {
    const root = (state.frames[""] ??= emptyFrame());
    const n = (root.counts[step.id] ?? 0) + 1;
    root.counts[step.id] = n;
    const path = `${step.id}.${n}`;
    if (step.kind === "agent" && step.fresh) {
      dropped = root.sessions[step.session]?.id;
      root.sessions[step.session] = {};
    }
    const from = taking ? { from: taking.from, exit: taking.exit } : {};
    root.current = { path, step: step.id, n, ...(step.kind === "agent" ? { unsent: "all" as const } : {}), inbox: [], turn: 0, ...from, ...(taking ? { received: receivedOf(ctx.plan, taking) } : {}) };
    if (taking) ended(ctx, taking);
    createEntry(ctx.run, path, { kind: step.kind, startedAt: new Date().toISOString(), ...(taking ? { from: taking.from } : {}), turns: 0 });
    // A script step's output folder is made empty at each start of its command instead (decision 74).
    if (step.kind === "agent") startOut(ctx.record.folder, ctx.record.id, path);
    emit({ kind: "entered", frame: "", entry: path, step: step.id, stepKind: step.kind, ...from });
    if (step.kind === "approval") emit({ kind: "approval", frame: "", entry: path, text: step.text, exits: step.exits.map((exit) => exit.name), inputs: step.inputs });
  });
  if (dropped && step.kind === "agent") void ctx.harness(step.settings.harness).release(dropped);
  return undefined;
}

/**
 * What a new worker does to the state before its loop: a seat whose turn ran when the last worker
 * ended goes on with "Continue the task.", a blocked exit gets one more entry of its step, and a
 * script step that blocked runs again.
 */
export function pickUpState(state: RunState): void {
  const root = state.frames[""];
  const current = root?.current;
  delete current?.blocked;
  if (current?.running) {
    delete current.running;
    if (!current.handed) current.goOn = true;
  }
  if (state.overseer?.running) {
    delete state.overseer.running;
    if (state.overseer.asking) state.overseer.goOn = true;
  }
  if (root?.blocked) {
    root.extra[root.blocked.to] = (root.extra[root.blocked.to] ?? 0) + 1;
    delete root.blocked;
  }
}
