// How frames move (design 6.2, 6.3, 6.5, 6.6, 6.8 and 8.1). A frame enters its first step, takes
// the exit of an entry whose handoff went through once its turn has ended, and ends at an exit to
// done. The root frame's end ends the run. Entering a workflow step starts a child frame on the
// nested workflow, and the child's end is the workflow step's handoff, with the last step's
// message and artifacts. An exit that would pass a step's cap blocks the run instead, and so does
// a script step that failed with no on_fail. An approval step waits for the person's choice. The
// messages that the run functions write as events, a tell or the person's answer, go into the
// inbox of the entry they are for, and the person's choice at an approval becomes the approval's
// exit. An agent step's or a script step's entry starts with an empty output folder (7.2). A
// helper's frame (8.3) starts once its helper does, and its end sends its message to its starter.
// Entering a parallel step adds its branches (8.2), whose frames start once their worktrees are made
// (branches.ts), and the end of the last branch's frame is the parallel step's handoff. A frame that
// is blocked holds only itself, so the other frames go on, and the run is blocked once none moves.

import type { EventView } from "@sous-run/sdk";
import { artifactNames } from "./artifacts.js";
import { addBranches, branchEnded } from "./branches.js";
import { createEntry, recordEndedWith, updateEntry, writeMessage } from "./entries.js";
import { readEvents, type Emit } from "./events.js";
import { helperApproved, helperDone, starterName } from "./helpers.js";
import type { Ctx, Outcome } from "./machine.js";
import type { Plan, PlanStep } from "./plan.js";
import { startOut } from "./scripts.js";
import { currentEntries, emptyFrame, entryAt, folderOf, frameKind, frameOf, helperOf, inFrame, planOf, runnerOf, stepAt, stepOf, type EntryState, type RunState, type Taking } from "./state.js";
import { answered, capReason, helperWords, type Received } from "./words.js";

/**
 * A tell, an answer sent by a tell, or the person's choice at an approval: the events a worker takes
 * in for an entry. The overseer's answers are the worker's own, so it takes them in as it writes them.
 */
export const forSeat = (event: EventView): event is Extract<EventView, { kind: "tell" | "answer" | "approved" }> =>
  event.kind === "tell" || event.kind === "approved" || (event.kind === "answer" && event.by !== "overseer");

/** True when the entry is an approval step's that waits for the person's choice. */
export const approving = (plan: Plan, entry: EntryState | undefined): entry is EntryState => !!entry && !entry.handed && stepAt(plan, entry.path)?.kind === "approval";

/**
 * The approvals that wait for the person's choice, one per frame at most: each frame's current
 * entry that is an approval's, unless a choice for it is in the events already and the worker has
 * not taken it in yet.
 */
export function openApprovals(plan: Plan, state: RunState, events: EventView[]): EntryState[] {
  const chosen = (entry: EntryState) => events.some((event) => event.kind === "approved" && event.helper === undefined && event.entry === entry.path && event.seq > state.seen);
  return currentEntries(state).filter((entry) => approving(plan, entry) && !chosen(entry));
}

/** Takes the person's choice at an approval that waits as its exit, with the note as its message. */
function approved(ctx: Ctx, entry: EntryState | undefined, event: Extract<EventView, { kind: "approved" }>, emit: Emit): void {
  const waits = approving(ctx.plan, entry) && entry.path === event.entry;
  const exit = waits ? stepAt(ctx.plan, entry.path)!.exits.find((one) => one.name === event.exit) : undefined;
  if (!waits || !exit) {
    emit({ kind: "note", frame: frameOf(event.entry), text: `The choice of ${event.exit} at ${event.entry} came when no such approval waited, so no step takes it.` });
    return;
  }
  const note = event.note === undefined ? {} : { note: event.note };
  entry.handed = { exit: exit.name, to: exit.to, message: event.note ?? "", ...note };
  if (event.note !== undefined) writeMessage(ctx.run, entry.path, event.note);
}

/**
 * Takes the tells, the answers sent by a tell and the choices the worker has not seen into their
 * entry. The tell that answers the question sous asks goes in as a message, as a tell to an entry at
 * rest does (decision 107).
 */
export function absorb(ctx: Ctx): void {
  const events = readEvents(ctx.run, ctx.state.seen).filter(forSeat);
  if (!events.length) return;
  ctx.update((state, emit) => {
    for (const event of events) {
      if (event.seq <= state.seen) continue;
      state.seen = event.seq;
      const entry = entryAt(state, event.entry);
      if (event.kind === "approved") {
        if (event.helper !== undefined) helperApproved(state, emit, event);
        else approved(ctx, entry, event, emit);
        continue;
      }
      if (!entry || entry.handed) {
        emit({ kind: "note", frame: frameOf(event.entry), text: `The message for ${event.entry} came after it handed off, so no step reads it.` });
        continue;
      }
      const asked = entry.asked;
      if (!asked || asked.from === "sous") {
        delete entry.asked;
        entry.inbox.push({ seq: event.seq, kind: "tell", text: event.text });
        continue;
      }
      if (asked.to === "overseer" && state.overseer) delete state.overseer.asking;
      delete entry.asked;
      entry.inbox.push({ seq: event.seq, kind: "answer", text: answerText(ctx.plan, event.entry, event.by, event.text) });
      // The question a helper's entry asked its starter leaves the starter's inbox once it has its answer (5.4).
      if (asked.to === "starter") dropQuestion(state, event.entry);
    }
  });
}

/**
 * The words of the answer to `entry`'s question: its starter's, named as the helper's steps name it
 * (decision 116), when `by` names the entry that started its helper, else answered's.
 */
function answerText(plan: Plan, entry: string, by: string | undefined, text: string): string {
  const helper = helperOf(entry);
  if (helper && by === frameOf(helper)) return helperWords.answered(starterName(plan, helper), text);
  return answered(by ?? "person", text);
}

/** Takes the question of the helper entry `entry` out of its starter's inbox. */
function dropQuestion(state: RunState, entry: string): void {
  const helper = helperOf(entry);
  const starter = helper && entryAt(state, frameOf(helper));
  if (starter) starter.inbox = starter.inbox.filter((item) => item.asks !== entry);
}

/**
 * Moves each frame that can move, the root's first, until none can: a frame that has not started
 * enters its first step, and a frame whose current entry handed off and whose turn has ended takes
 * that exit. Gives how the loop ends, or undefined while the run goes on. A blocked frame keeps no
 * other frame from moving, so the first block comes only once no frame moves, and the worker ends
 * the run with it once nothing else runs (8.2).
 */
export function advance(ctx: Ctx): Outcome | undefined {
  for (;;) {
    const root = ctx.state.frames[""];
    if (root?.ended) return { kind: "done", result: root.ended.message };
    let moved = false;
    let blocked: Outcome | undefined;
    for (const frame of ["", ...Object.keys(ctx.state.frames).filter(Boolean).sort()]) {
      const outcome = moveFrame(ctx, frame);
      if (outcome === "moved") {
        moved = true;
        break;
      }
      if (outcome?.kind === "blocked") blocked ??= outcome;
      else if (outcome) return outcome;
    }
    if (!moved) return blocked;
  }
}

/** Moves one frame when it can. Gives "moved" when it did, how the loop ends, or undefined. */
function moveFrame(ctx: Ctx, path: string): Outcome | "moved" | undefined {
  const frame = ctx.state.frames[path] ?? emptyFrame();
  const plan = planOf(ctx.plan, path);
  if (frame.ended || !plan) return undefined;
  const current = frame.current;
  if (!current) {
    if (Object.keys(frame.counts).length) return undefined;
    // The first step of a workflow's or a branch's frame receives what the entry that runs the
    // frame received (8.1), and a helper's first step what its starter wrote to it (8.3).
    const received = frameKind(path) === "helper" ? ctx.state.helpers?.[path]?.received : path ? entryAt(ctx.state, runnerOf(path))?.received : undefined;
    return enter(ctx, path, plan.steps[0]!, undefined, received) ?? "moved";
  }
  if (ctx.jobs.has(current.path)) return undefined;
  if (current.blocked) return { kind: "blocked", reason: current.blocked, entry: current.path };
  if (!current.handed) return undefined;
  const { exit, to, message, code, problems, note } = current.handed;
  const taking: Taking = { from: current.path, step: current.step, exit, to, message, ...(code === undefined ? {} : { code }), ...(problems ? { problems } : {}), ...(note === undefined ? {} : { note }) };
  if (to === "done") return endFrame(ctx, path, taking);
  const step = stepOf(plan, to);
  if (!step) return { kind: "failed", reason: `The step ${current.step} took the exit ${exit} to ${to}, a step the plan lacks.` };
  return enter(ctx, path, step, taking) ?? "moved";
}

/**
 * Ends a frame at the exit to done that `taking` takes. The root's end is the run's. A workflow
 * step's child frame ends with the last step's message as the workflow step's handoff, by the
 * step's one exit, and the entry that ended it gives the workflow step's artifacts (7.3). A branch's
 * frame ends the parallel step's entry once every branch of it has ended.
 */
function endFrame(ctx: Ctx, path: string, taking: Taking): Outcome | "moved" {
  ctx.update((state, emit) => {
    const frame = state.frames[path]!;
    frame.ended = { message: taking.message, entry: taking.from };
    delete frame.current;
    ended(ctx, taking);
    if (frameKind(path) === "helper") helperDone(state, emit, path, taking.message);
    if (frameKind(path) === "branch") branchEnded(ctx, state, emit, path);
    if (frameKind(path) !== "workflow") return;
    const runner = entryAt(state, path)!;
    const exit = stepAt(ctx.plan, path)!.exits[0]!;
    recordEndedWith(ctx.run, path, [taking.from]);
    writeMessage(ctx.run, path, taking.message);
    runner.handed = { exit: exit.name, to: exit.to, message: taking.message };
    emit({ kind: "handoff", frame: frameOf(path), entry: path, exit: exit.name, to: exit.to, message: taking.message, artifacts: artifactNames(ctx.run, path) });
  });
  return path ? "moved" : { kind: "done", result: taking.message };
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
function receivedOf(plan: Plan | undefined, taking: Taking): Received {
  const kind = plan && stepOf(plan, taking.step)?.kind;
  if (kind === "script") return { kind: "script", step: taking.step, code: taking.code ?? 0, output: taking.message, ...(taking.problems ? { problems: taking.problems } : {}) };
  if (kind === "approval") return { kind: "approval", step: taking.step, exit: taking.exit, ...(taking.note === undefined ? {} : { note: taking.note }) };
  if (kind === "workflow" || kind === "parallel") return { kind, step: taking.step, message: taking.message };
  return { kind: "handoff", step: taking.step, message: taking.message };
}

/**
 * Enters `step` as a new entry of the frame `frame`, unless its cap in the frame is reached. The
 * first entry of a frame comes by no exit and gets `received`, what the entry that runs the frame
 * received. A workflow step's entry starts its child frame, whose path is the entry's, and a
 * parallel step's entry adds its branches.
 */
function enter(ctx: Ctx, frame: string, step: PlanStep, taking: Taking | undefined, received?: Received): Outcome | undefined {
  const at = ctx.state.frames[frame] ?? emptyFrame();
  const count = at.counts[step.id] ?? 0;
  if (taking && step.maxEntries !== undefined && count >= step.maxEntries + (at.extra[step.id] ?? 0)) {
    // The frame keeps the exit it could not take at once, so the views show it blocked while other frames go on.
    if (!at.blocked) {
      ctx.update((state) => {
        state.frames[frame]!.blocked = taking;
      });
    }
    return { kind: "blocked", reason: capReason(step.id, count), entry: taking.from, taking };
  }
  let dropped: string | undefined;
  ctx.update((state, emit) => {
    const own = (state.frames[frame] ??= emptyFrame());
    const n = (own.counts[step.id] ?? 0) + 1;
    own.counts[step.id] = n;
    const path = inFrame(frame, `${step.id}.${n}`);
    if (step.kind === "agent" && step.fresh) {
      dropped = own.sessions[step.session]?.id;
      own.sessions[step.session] = {};
    }
    const from = taking ? { from: taking.from, exit: taking.exit } : {};
    const got = taking ? receivedOf(planOf(ctx.plan, frame), taking) : received;
    own.current = { path, step: step.id, n, ...(step.kind === "agent" ? { unsent: "all" as const } : {}), inbox: [], turn: 0, ...from, ...(got ? { received: got } : {}) };
    if (taking) ended(ctx, taking);
    createEntry(ctx.run, path, { kind: step.kind, startedAt: new Date().toISOString(), ...(taking ? { from: taking.from } : {}), turns: 0 });
    // A script step's output folder is made empty at each start of its command instead (decision 74).
    if (step.kind === "agent") startOut(folderOf(ctx.record.folder, state, path), ctx.record.id, path);
    emit({ kind: "entered", frame, entry: path, step: step.id, stepKind: step.kind, ...from });
    if (step.kind === "approval") emit({ kind: "approval", frame, entry: path, text: step.text, exits: step.exits.map((exit) => exit.name), inputs: step.inputs });
    // Each entry of a workflow step is a new child frame, with caps and sessions that start over (8.1).
    if (step.kind === "workflow") state.frames[path] = emptyFrame();
    if (step.kind === "parallel") addBranches(state, step, path);
  });
  if (dropped && step.kind === "agent") void ctx.harness(step.settings.harness).release(dropped);
  return undefined;
}

/**
 * What a new worker does to the state before its loop, in every frame: a seat whose turn ran when
 * the last worker ended goes on with "Continue the task.", a blocked exit gets one more entry of its
 * step, and a script step that blocked runs again.
 */
export function pickUpState(state: RunState): void {
  for (const frame of Object.values(state.frames)) {
    const current = frame.current;
    delete current?.blocked;
    if (current?.running) {
      delete current.running;
      if (!current.handed) current.goOn = true;
    }
    if (frame.blocked) {
      frame.extra[frame.blocked.to] = (frame.extra[frame.blocked.to] ?? 0) + 1;
      delete frame.blocked;
    }
  }
  if (state.overseer?.running) {
    delete state.overseer.running;
    if (state.overseer.asking) state.overseer.goOn = true;
  }
}
