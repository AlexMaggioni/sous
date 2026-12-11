// How the root frame moves (design 6.2, 6.3, 6.6 and 6.8): it enters its first step, takes the exit
// of an entry whose handoff went through once its turn has ended, and ends at an exit to done. An
// exit that would pass a step's cap blocks the run instead. The messages that the run functions
// write as events, a tell or the person's answer, go into the inbox of the entry they are for.

import type { EventView } from "@sous-run/sdk";
import { createEntry, updateEntry } from "./entries.js";
import { readEvents } from "./events.js";
import { currentEntry, type Ctx, type Outcome } from "./machine.js";
import type { PlanStep } from "./plan.js";
import { emptyFrame, stepOf, type RunState, type Taking } from "./state.js";
import { answered, capReason, notYet } from "./words.js";

/** A tell, or the person's answer: the events a worker takes into an inbox. */
export const forSeat = (event: EventView): event is Extract<EventView, { kind: "tell" | "answer" }> =>
  event.kind === "tell" || (event.kind === "answer" && event.by === "person");

/** Takes the tells and the person's answers the worker has not seen into the inbox of their entry. */
export function absorb(ctx: Ctx): void {
  const events = readEvents(ctx.run, ctx.state.seen).filter(forSeat);
  if (!events.length) return;
  ctx.update((state, emit) => {
    for (const event of events) {
      if (event.seq <= state.seen) continue;
      state.seen = event.seq;
      const entry = currentEntry(state);
      if (entry?.path !== event.entry || entry.handed) {
        emit({ kind: "note", frame: "", text: `The message for ${event.entry} came after it handed off, so no step reads it.` });
        continue;
      }
      if (!entry.asked) {
        entry.inbox.push({ seq: event.seq, kind: "tell", text: event.text });
        continue;
      }
      if (entry.asked.to === "overseer" && state.overseer) delete state.overseer.asking;
      delete entry.asked;
      entry.inbox.push({ seq: event.seq, kind: "answer", text: answered("person", event.text) });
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
  if (!current.handed || ctx.jobs.has(current.path)) return undefined;
  const { exit, to, message } = current.handed;
  const taking: Taking = { from: current.path, step: current.step, exit, to, message };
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

/** Enters `step` as a new entry, unless the step is of a kind this engine cannot run yet or its cap is reached. */
function enter(ctx: Ctx, step: PlanStep, taking: Taking | undefined): Outcome | undefined {
  if (step.kind !== "agent") return { kind: "failed", reason: notYet(step.kind) };
  const frame = ctx.state.frames[""] ?? emptyFrame();
  const count = frame.counts[step.id] ?? 0;
  if (taking && step.maxEntries !== undefined && count >= step.maxEntries + (frame.extra[step.id] ?? 0)) {
    return { kind: "blocked", reason: capReason(step.id, count), taking };
  }
  let dropped: string | undefined;
  ctx.update((state, emit) => {
    const root = (state.frames[""] ??= emptyFrame());
    const n = (root.counts[step.id] ?? 0) + 1;
    root.counts[step.id] = n;
    const path = `${step.id}.${n}`;
    if (step.fresh) {
      dropped = root.sessions[step.session]?.id;
      root.sessions[step.session] = {};
    }
    const from = taking ? { from: taking.from, exit: taking.exit } : {};
    root.current = { path, step: step.id, n, unsent: "all", inbox: [], turn: 0, ...from, ...(taking ? { received: { step: taking.step, message: taking.message } } : {}) };
    if (taking) ended(ctx, taking);
    createEntry(ctx.run, path, { kind: step.kind, startedAt: new Date().toISOString(), ...(taking ? { from: taking.from } : {}), turns: 0 });
    emit({ kind: "entered", frame: "", entry: path, step: step.id, stepKind: step.kind, ...from });
  });
  if (dropped) void ctx.harness(step.settings.harness).release(dropped);
  return undefined;
}

/**
 * What a new worker does to the state before its loop: a seat whose turn ran when the last worker
 * ended goes on with "Continue the task.", and a blocked exit gets one more entry of its step.
 */
export function pickUpState(state: RunState): void {
  const root = state.frames[""];
  const current = root?.current;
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
