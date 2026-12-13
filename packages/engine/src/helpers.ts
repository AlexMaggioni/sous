// Helpers (design 8.3): a step's agent starts one with the tool start, for a side task, and writes
// to it with the tool tell. A helper is a frame of the run under the entry that started it, at
// `<entry>/~<name>`, and runs a saved workflow, an agent, a workflow file or a plain session. Its
// plan goes into the run's plan, in `helpers`, by its frame path, so every reader of the record
// finds it. The step's `helpers` sets the mode, off, on or ask, and the caps: how many helpers one
// entry starts, and how many levels of helpers may be below the step.
//
// A helper's last message reaches its starter, as a message with a note that counts the helpers
// still at work. A helper's question goes to its starter, which answers with tell, unless the person
// answers first. A starter's handoff stops its helpers that still work, and theirs. Under `ask`, a
// start waits for the person's approval, with the exits approve and refuse. With `place: worktree`,
// a helper works in a worktree of its own, made from the starter's last commit, where the project's
// setup runs first (script-runs.ts). The worktree is made outside the run's lock: at the start, or
// by the worker once the person approves. Under ask, the record's line holds the worktree's name
// from the moment the approval is asked.

import type { EventView } from "@sous-run/sdk";
import { isAbsolute, join } from "node:path";
import { findAgent } from "./agents.js";
import { joined } from "./errors.js";
import { appendEvents, type Emit } from "./events.js";
import { agentStep, type Ctx } from "./machine.js";
import { copyInto, createNotes, hasBranch, hasCommit, newWorktree, takeWorktree } from "./place.js";
import type { AgentStep, Plan } from "./plan.js";
import { offersOf } from "./programs.js";
import { findWorkflow, isFile, isPath, workflowNames } from "./project.js";
import type { RunRecord } from "./record.js";
import { resolvePlan, type Resolved } from "./resolve.js";
import { addCopies, planScripts } from "./scripts.js";
import { PROGRAM_NAMES } from "./settings.js";
import { emptyFrame, entryAt, entryPart, folderOf, frameKind, frameOf, hasParallel, helperOf, OVERSEER, planOf, runnerOf, stepAt, type HelperState, type InboxItem, type RunState } from "./state.js";
import { updateRecord } from "./store.js";
import { FILE_NAME, helperCount, helperReplies, helperWords, PARALLEL_NO_COMMIT, replies, type Received, type Reply } from "./words.js";

/** A helper's name, and a part of a workflow file's name a helper takes. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** The inputs of start. */
const START_KEYS = ["name", "prompt", "inputs", "set", "place", "why"];

/** The name of the helper whose frame is `path`. */
export const helperName = (path: string): string => path.slice(path.lastIndexOf("/~") + 2);

/**
 * How the steps of the helper whose frame is `path` name its starter (decision 116): the starter's
 * step, and the frame that step is in when it is not the run's own workflow, such as "main of the
 * helper scout" or "correctness of the parallel step review".
 */
export function starterName(plan: Plan, path: string): string {
  const starter = frameOf(path);
  const step = entryPart(starter).step;
  const frame = frameOf(starter);
  if (!frame) return step;
  const kind = frameKind(frame);
  if (kind === "helper") return `${step} of the helper ${helperName(frame)}`;
  if (kind === "branch") return `${step} of the parallel step ${entryPart(runnerOf(frame)).step}`;
  return `${step} of the workflow ${planOf(plan, frame)?.name ?? frame}`;
}

/** The helpers an entry started, by frame path, those the person refused left out. */
function helpersOf(state: RunState, entry: string): Array<[string, HelperState]> {
  return Object.entries(state.helpers ?? {}).filter(([path, helper]) => frameOf(path) === entry && helper.over !== "refused");
}

/** The frame paths of the helpers of an entry that have not ended: at work, or waiting to start. */
export const openHelpers = (state: RunState, entry: string): string[] => helpersOf(state, entry).flatMap(([path, helper]) => (helper.over ? [] : [path]));

/** The count of an entry's helpers still at work, as a note says it. */
const countOf = (state: RunState, entry: string): string => helperCount(openHelpers(state, entry).map(helperName), helpersOf(state, entry).length);

/** The helpers that wait for the person's approval, by frame path, unless a choice for one is in `events` and the worker has not taken it in. */
export function helperApprovals(state: RunState, events: EventView[]): string[] {
  const chosen = (path: string) => events.some((event) => event.kind === "approved" && event.helper === path && event.seq > state.seen);
  return Object.entries(state.helpers ?? {}).flatMap(([path, helper]) => (helper.waits === "approval" && !helper.over && !chosen(path) ? [path] : []));
}

/**
 * The step whose `depth` a helper of the entry `entry` would pass, with the levels of helpers it
 * would be below that step: the entry's own step first, then each step that started a helper the
 * entry is in. Undefined when every cap allows it.
 */
function pastDepth(plan: Plan, entry: string): { step: string; levels: number; depth: number } | undefined {
  let levels = 1;
  for (let at: string | undefined = entry; at; levels++) {
    const depth = agentStep(plan, at).helpers.depth;
    if (levels > depth) return { step: entryPart(at).step, levels, depth };
    const helper = helperOf(at);
    at = helper && frameOf(helper);
  }
  return undefined;
}

/** Part 6 of an entry's note (5.2): the helpers its step allows, when it may start one at all. */
export function helpersPart(plan: Plan, entry: string): { max: number; ask: boolean } | undefined {
  const { mode, max } = agentStep(plan, entry).helpers;
  if (mode === "off" || max < 1 || pastDepth(plan, entry)) return undefined;
  return { max, ask: mode === "ask" };
}

/** The settings of a helper's first step, as a start's reply names them. */
function settingsText(step: AgentStep): string {
  const { harness, model, effort } = step.settings;
  return [PROGRAM_NAMES[harness], model, effort].filter(Boolean).join(", ");
}

/** How many steps a workflow helper has, and their ids. */
const stepsText = (plan: Plan): string => `${plan.steps.length} ${plan.steps.length === 1 ? "step" : "steps"}, ${joined(plan.steps.map((step) => step.id))}`;

/** A resolved helper: its plan, its name, what its start's reply says it is, and what its first step receives. */
interface Shaped {
  plan: Plan;
  name: string;
  shape: string;
  received?: Received;
}

/** The checked inputs of a start. */
interface StartArgs {
  asked: string;
  prompt: string;
  inputs?: Record<string, string>;
  sets: string[];
  place: "worktree" | "folder";
  why?: string;
}

/** The inputs of a start, or the reply that refuses them. */
function startArgs(args: Record<string, unknown>): StartArgs | Reply {
  const unknown = Object.keys(args).find((key) => !START_KEYS.includes(key));
  if (unknown !== undefined) return helperReplies.startUnknown(unknown);
  const asked = typeof args.name === "string" ? args.name.trim() : "";
  if (args.prompt !== undefined && typeof args.prompt !== "string") return helperReplies.startArgs();
  const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
  if (!(isPath(asked) ? /\.ya?ml$/.test(asked) : NAME.test(asked))) return helperReplies.startArgs();
  const inputs = args.inputs;
  if (inputs !== undefined && (typeof inputs !== "object" || inputs === null || Array.isArray(inputs) || Object.values(inputs).some((value) => typeof value !== "string"))) {
    return helperReplies.startInputs();
  }
  const sets = args.set ?? [];
  if (!Array.isArray(sets) || sets.some((set) => typeof set !== "string" || !set.includes("="))) return helperReplies.startSet();
  const place = args.place ?? "folder";
  if (place !== "worktree" && place !== "folder") return helperReplies.startPlace();
  const why = args.why;
  if (why !== undefined && (typeof why !== "string" || why.includes("\n"))) return helperReplies.startWhy();
  return {
    asked,
    prompt,
    ...(inputs === undefined ? {} : { inputs: inputs as Record<string, string> }),
    sets: sets as string[],
    place,
    ...(typeof why === "string" && why.trim() ? { why: why.trim() } : {}),
  };
}

/** The plan of the helper `start` asks for, by what its name names, or the reply that refuses it. */
async function shapeHelper(ctx: Ctx, key: string, args: StartArgs): Promise<Shaped | Reply> {
  const { asked, prompt, inputs, sets } = args;
  const project = ctx.record.projectDir;
  const base = { project, home: ctx.home, sets, offers: offersOf(ctx.home) };
  const starter = entryPart(key).step;
  const fromStarter = prompt ? { received: { kind: "helper" as const, step: starter, message: prompt } } : {};
  const problems = (name: string, resolved: Resolved) => helperReplies.startFailed(name, resolved.problems.map((problem) => problem.replace(/^--set /, "set ")).join(" "));
  if (isPath(asked)) {
    const file = isAbsolute(asked) ? asked : join(folderOf(ctx.record.folder, ctx.state, key), asked);
    if (!isFile(file)) return helperReplies.startNoFile(asked);
    const resolved = await resolvePlan({ ...base, workflow: file, inputs: inputs ?? {} });
    if (!resolved.plan) return problems(asked, resolved);
    if (!NAME.test(resolved.plan.name)) return helperReplies.startFailed(asked, FILE_NAME);
    return { plan: resolved.plan, name: resolved.plan.name, shape: `the workflow file ${asked} with ${stepsText(resolved.plan)}.`, ...fromStarter };
  }
  if (findWorkflow(asked, project, ctx.home)) {
    const resolved = await resolvePlan({ ...base, workflow: asked, inputs: inputs ?? {} });
    if (!resolved.plan) return problems(asked, resolved);
    return { plan: resolved.plan, name: asked, shape: `the workflow ${asked} with ${stepsText(resolved.plan)}.`, ...fromStarter };
  }
  if (inputs !== undefined) return helperReplies.startNoWorkflow(asked, workflowNames(project, ctx.home));
  if (!prompt) return helperReplies.startArgs();
  const agent = findAgent(asked, project, ctx.home) ? asked : undefined;
  const resolved = await resolvePlan({ ...base, prompt, ...(agent ? { agent } : {}) });
  if (!resolved.plan) return problems(asked, resolved);
  const plan = { ...resolved.plan, name: asked };
  const settings = settingsText(plan.steps[0] as AgentStep);
  const shape = agent ? `the agent ${asked} on ${settings}.` : `a plain session on ${settings}, since no workflow or agent is named ${asked}.`;
  return { plan, name: asked, shape };
}

/** The refusal of a start or a tell before its inputs: by the overseer, with no turn, or in a step that allows no helpers. */
function refusedFirst(ctx: Ctx, key: string | undefined, noTurn: () => Reply): Reply | undefined {
  if (key === OVERSEER) return replies.noHelpers();
  if (key === undefined) return noTurn();
  if (agentStep(ctx.plan, key).helpers.mode === "off") return replies.noHelpers();
  if (!ctx.live.get(key)?.turn) return noTurn();
  return undefined;
}

/** The refusal of a start that the entry's state or a cap gives, checked again after the plan is read. */
function refusedNow(ctx: Ctx, key: string, name: string): Reply | undefined {
  if (ctx.live.get(key)?.handed || entryAt(ctx.state, key)?.handed) return helperReplies.startAfterHandoff();
  if (!ctx.live.get(key)?.turn) return helperReplies.startNoTurn();
  const step = agentStep(ctx.plan, key);
  const started = helpersOf(ctx.state, key).length;
  if (started >= step.helpers.max) return helperReplies.startMax(started, step.id, name);
  const past = pastDepth(ctx.plan, key);
  if (past) return helperReplies.startDepth(past.levels, past.step, past.depth, name);
  return undefined;
}

/** The name a new helper of the entry takes: its own, or with -2, -3 and on when the entry has a helper of that name. */
function freeName(state: RunState, key: string, name: string): string {
  let free = name;
  for (let n = 2; state.helpers?.[`${key}/~${free}`]; n++) free = `${name}-${n}`;
  return free;
}

/** A line of the record's worktrees. */
type Line = RunRecord["worktrees"][number];

/**
 * A free name for the worktree of the helper or the parallel step's branch whose frame is `path`, and
 * for its git branch after `sous/` (8.2, 8.3, decisions 122 and 124): the run, the entry that starts
 * the frame and the helper's name or the branch's id. It takes the first of that name with -2, -3
 * and on that no line of `lines` holds and no git branch of the repository of `from` has, since ids
 * may hold dashes, so two frames can get one name, and a branch the run did not make holds its name.
 */
function freeWorktree(ctx: Ctx, lines: Line[], path: string, from: string): string {
  const base = `${ctx.record.id}-${frameOf(path).replace(/[^A-Za-z0-9_-]/g, "-")}-${path.slice(path.lastIndexOf("/") + 1).replace(/^~/, "")}`;
  let id = base;
  for (let n = 2; lines.some((one) => one.branch === `sous/${id}`) || hasBranch(from, `sous/${id}`); n++) id = `${base}-${n}`;
  return id;
}

/** Puts the line in place of the line of the same frame, or at the end when there is none. */
function setLine(lines: Line[], line: Line): void {
  const at = lines.findIndex((one) => one.frame === line.frame);
  if (at >= 0) lines[at] = line;
  else lines.push(line);
}

/**
 * Writes the record's line of the frame `path`, so discard finds its worktree and no other frame
 * takes its name, and gives the name. The frame keeps the name of the line it has while no git
 * branch of that name is there, as when a helper's approval named it (decision 124), or takes a free
 * name. With `unmade`, the line holds the name only, and nothing is made until a line without the
 * mark takes its place.
 */
function holdName(ctx: Ctx, path: string, from: string, unmade: boolean): string {
  const own = ctx.record.worktrees.find((one) => one.frame === path);
  const id = own && !hasBranch(from, own.branch) ? own.branch.slice("sous/".length) : freeWorktree(ctx, ctx.record.worktrees.filter((one) => one !== own), path, from);
  const line: Line = { folder: join(ctx.home.worktrees, id), branch: `sous/${id}`, frame: path, ...(unmade ? { unmade: true as const } : {}) };
  setLine(ctx.record.worktrees, line);
  updateRecord(ctx.run, (record) => setLine(record.worktrees, line));
  return id;
}

/**
 * Makes the worktree of a helper or a parallel step's branch, `owner` as an error names it, from the
 * last commit of the folder of the entry that starts its frame, with the project's copied files and
 * a notes file. It first writes the record's line, which names the frame, so discard finds the
 * worktree and no other frame takes its name. A frame whose line says the make began takes up what
 * a worker killed while it made the worktree left, the git branch and the folder (decision 122). A
 * new make never takes up a git branch: when one of its name is there first, which the run did not
 * make, the make takes the next free name (decision 124).
 */
export function makeWorktree(ctx: Ctx, path: string, owner: string): { folder: string; branch: string } {
  const from = folderOf(ctx.record.folder, ctx.state, frameOf(path));
  const own = ctx.record.worktrees.find((one) => one.frame === path);
  let made = own && !own.unmade ? takeWorktree(own.branch.slice("sous/".length), from, ctx.home.worktrees) : undefined;
  while (made === undefined) made = newWorktree(holdName(ctx, path, from, false), from, ctx.home.worktrees);
  if (made.place !== "worktree" || made.branch === undefined) throw new Error(`Could not make a worktree for ${owner}.`);
  copyInto(ctx.record.projectDir, made.folder, ctx.record.copy ?? []);
  createNotes(made.folder);
  return { folder: made.folder, branch: made.branch };
}

/** Puts a message into the inbox of the entry `entry`, while it has not handed off. */
function deliver(state: RunState, entry: string, item: InboxItem): void {
  const current = entryAt(state, entry);
  if (current && !current.handed) current.inbox.push(item);
}

/** Starts a helper whose frame does not exist yet: makes its frame, which the worker then enters. Called in a change of the state. */
export function beginHelper(state: RunState, emit: Emit, path: string): void {
  const helper = state.helpers![path]!;
  delete helper.waits;
  state.frames[path] = emptyFrame();
  const starter = frameOf(path);
  emit({ kind: "helper", frame: frameOf(starter), entry: starter, name: helperName(path), what: "started", ...(helper.why === undefined ? {} : { why: helper.why }) });
}

/** Ends a helper that did not start, with a message to its starter. Called in a change of the state. */
export function helperFailed(state: RunState, emit: Emit, path: string, reason: string): void {
  const helper = state.helpers![path]!;
  delete helper.waits;
  helper.over = "ended";
  const starter = frameOf(path);
  const event = emit({ kind: "helper", frame: frameOf(starter), entry: starter, name: helperName(path), what: "ended" });
  deliver(state, starter, { seq: event.seq, kind: "tell", text: helperWords.setupFailed(helperName(path), reason) });
}

/** The frame paths of the approved helpers that wait for their worktree. */
export const helperPlaces = (state: RunState): string[] => Object.entries(state.helpers ?? {}).flatMap(([path, helper]) => (helper.waits === "worktree" && !helper.over ? [path] : []));

/**
 * Makes the worktree of an approved helper outside the run's lock, then starts the helper, or makes
 * it wait for the project's setup there. A worktree that cannot be made ends the helper, with a
 * message to its starter.
 */
export function placeApproved(ctx: Ctx, path: string): void {
  let worktree: { folder: string; branch: string } | undefined;
  let failed: string | undefined;
  try {
    worktree = makeWorktree(ctx, path, `the helper ${helperName(path)}`);
  } catch (error) {
    failed = error instanceof Error ? error.message : String(error);
  }
  ctx.update((state, emit) => {
    const helper = state.helpers?.[path];
    if (helper?.waits !== "worktree" || helper.over) return;
    if (!worktree) return helperFailed(state, emit, path, failed!);
    helper.worktree = worktree;
    if (ctx.record.setup !== undefined) helper.waits = "setup";
    else beginHelper(state, emit, path);
  });
}

/** The tool start of the seat `key` (8.3). */
export async function startHelper(ctx: Ctx, key: string | undefined, input: Record<string, unknown>): Promise<Reply> {
  const first = refusedFirst(ctx, key, helperReplies.startNoTurn);
  if (first) return first;
  const seat = key!;
  const args = startArgs(input);
  if ("accepted" in args) return args;
  const starterFolder = folderOf(ctx.record.folder, ctx.state, seat);
  if (args.place === "worktree" && !hasCommit(starterFolder)) return helperReplies.startNoCommit(starterFolder);
  const early = refusedNow(ctx, seat, args.asked);
  if (early) return early;
  let shaped: Shaped | Reply;
  try {
    shaped = await shapeHelper(ctx, seat, args);
  } catch (error) {
    shaped = helperReplies.startFailed(args.asked, error instanceof Error ? error.message : String(error));
  }
  if ("accepted" in shaped) return shaped;
  // Each branch of a parallel step gets a worktree made from the starter's last commit (decision 123).
  if (hasParallel(shaped.plan) && !hasCommit(starterFolder)) return helperReplies.startFailed(shaped.name, PARALLEL_NO_COMMIT);
  const late = refusedNow(ctx, seat, shaped.name);
  if (late) return late;
  const name = freeName(ctx.state, seat, shaped.name);
  const path = `${seat}/~${name}`;
  const plan = { ...shaped.plan, name: shaped.plan.name === shaped.name ? name : shaped.plan.name };
  try {
    addCopies(ctx.record.projectDir, ctx.run.scripts, planScripts(plan), ctx.record.from ? ctx.record.startCommit : undefined);
  } catch (error) {
    return helperReplies.startFailed(name, error instanceof Error ? error.message : String(error));
  }
  (ctx.plan.helpers ??= {})[path] = plan;
  updateRecord(ctx.run, (record) => {
    (record.plan.helpers ??= {})[path] = plan;
  });
  const ask = agentStep(ctx.plan, seat).helpers.mode === "ask";
  const helper: HelperState = {
    ...(args.why === undefined ? {} : { why: args.why }),
    ...(shaped.received ? { received: shaped.received } : {}),
    ...(args.place === "worktree" ? { wantsWorktree: true as const } : {}),
  };
  // Under ask, the worktree is made once the person approves. Its line holds its name from the ask,
  // so the approval names the worktree the helper gets (decision 124).
  const held = ask && helper.wantsWorktree ? holdName(ctx, path, starterFolder, true) : undefined;
  if (!ask && helper.wantsWorktree) {
    try {
      helper.worktree = makeWorktree(ctx, path, `the helper ${name}`);
    } catch (error) {
      return helperReplies.startFailed(name, error instanceof Error ? error.message : String(error));
    }
  }
  return ctx.update((state, emit) => {
    (state.helpers ??= {})[path] = helper;
    if (ask) {
      helper.waits = "approval";
      const worktree = held === undefined ? undefined : { branch: `sous/${held}`, from: starterFolder, setup: ctx.record.setup !== undefined };
      const text = helperWords.approval(seat, name, shaped.shape, args.why, args.prompt, worktree);
      emit({ kind: "approval", frame: frameOf(seat), entry: seat, text, exits: ["approve", "refuse"], inputs: [], helper: path });
      return helperReplies.askedApproval(name);
    }
    if (helper.worktree && ctx.record.setup !== undefined) helper.waits = "setup";
    else beginHelper(state, emit, path);
    const where = helper.worktree ? helperWords.place(helper.worktree.folder, helper.worktree.branch, ctx.record.setup !== undefined) : helperWords.place(starterFolder, undefined, false);
    return helperReplies.started(name, shaped.shape, where);
  });
}

/**
 * Takes the person's choice at a helper's approval: approve starts it, or makes it wait for the
 * worktree the worker makes, and refuse tells the starter. Called in a change of the state.
 */
export function helperApproved(state: RunState, emit: Emit, event: Extract<EventView, { kind: "approved" }>): void {
  const path = event.helper!;
  const helper = state.helpers?.[path];
  if (helper?.waits !== "approval" || helper.over || !["approve", "refuse"].includes(event.exit)) {
    emit({ kind: "note", frame: frameOf(path), text: `The choice of ${event.exit} at ${path} came when no such approval waited, so no step takes it.` });
    return;
  }
  delete helper.waits;
  if (event.exit === "approve") {
    if (helper.wantsWorktree && !helper.worktree) helper.waits = "worktree";
    else beginHelper(state, emit, path);
    return;
  }
  helper.over = "refused";
  const starter = frameOf(path);
  const name = helperName(path);
  emit({ kind: "helper", frame: frameOf(starter), entry: starter, name, what: "refused" });
  deliver(state, starter, { seq: event.seq, kind: "tell", text: helperWords.refused(name, event.note) });
}

/** Ends a helper whose frame reached done: its last message goes to its starter. Called in a change of the state. */
export function helperDone(state: RunState, emit: Emit, path: string, message: string): void {
  const helper = state.helpers?.[path];
  if (!helper || helper.over) return;
  helper.over = "ended";
  const starter = frameOf(path);
  const name = helperName(path);
  const event = emit({ kind: "helper", frame: frameOf(starter), entry: starter, name, what: "ended" });
  deliver(state, starter, { seq: event.seq, kind: "tell", text: message, note: helperWords.done(name, countOf(state, starter), helper.worktree) });
}

/**
 * Stops the helpers of an entry that hands off, and the helpers below them: each frame of theirs
 * ends with no entry at work, and their running turns are cut. A helper or a parallel step's branch
 * below the entry that still waits for its worktree or its setup never starts, and a setup that
 * runs for it is cut, as a stop cuts it.
 */
export function stopHelpers(ctx: Ctx, entry: string): void {
  const cut: string[] = [];
  const unstarted: string[] = [];
  ctx.update((state, emit) => {
    for (const [path, helper] of Object.entries(state.helpers ?? {})) {
      if (helper.over || !path.startsWith(`${entry}/`)) continue;
      helper.over = "stopped";
      delete helper.waits;
      unstarted.push(path);
      const starter = frameOf(path);
      emit({ kind: "helper", frame: frameOf(starter), entry: starter, name: helperName(path), what: "stopped" });
    }
    // A branch that waits has no frame yet, so only its wait keeps it from starting.
    for (const [path, branch] of Object.entries(state.branches ?? {})) {
      if (branch.waits === undefined || !path.startsWith(`${entry}/`)) continue;
      delete branch.waits;
      unstarted.push(path);
    }
    for (const [path, frame] of Object.entries(state.frames)) {
      if (!path.startsWith(`${entry}/`) || frame.ended) continue;
      frame.ended = { message: "", entry: frame.current?.path ?? "" };
      if (frame.current) cut.push(frame.current.path);
      delete frame.current;
    }
  });
  for (const path of cut) ctx.live.get(path)?.cut.abort();
  for (const path of unstarted) ctx.setups.get(path)?.abort();
}

/**
 * A question of an entry in a helper goes to the helper's starter, as a message with a note, and
 * the entry waits for the answer (5.4). Gives the reply.
 */
export function askStarter(ctx: Ctx, key: string, helper: string, question: string): Reply {
  const starter = frameOf(helper);
  ctx.update((state, emit) => {
    const event = emit({ kind: "question", frame: frameOf(key), entry: key, text: question, to: "starter" });
    entryAt(state, key)!.asked = { seq: event.seq, text: question, to: "starter" };
    const note = helperWords.asks(helperName(helper), !!ctx.record.handsOff, countOf(state, starter));
    deliver(state, starter, { seq: event.seq, kind: "tell", text: question, note, asks: key });
  });
  return helperReplies.askedStarter(starterName(ctx.plan, helper));
}

/** The entry of a helper that a tell reaches: the one that asked its starter, else the agent entry at work in its frame. */
function tellTarget(ctx: Ctx, path: string): { entry: string; asked: boolean } | undefined {
  for (const [frame, at] of Object.entries(ctx.state.frames)) {
    const current = at.current;
    if ((frame === path || frame.startsWith(`${path}/`)) && current?.asked?.to === "starter" && helperOf(current.path) === path) return { entry: current.path, asked: true };
  }
  const current = ctx.state.frames[path]?.current;
  if (current && !current.handed && stepAt(ctx.plan, current.path)?.kind === "agent") return { entry: current.path, asked: false };
  return undefined;
}

/**
 * The tool tell of the seat `key`: a message to a helper it started, the answer to its question when
 * it asked one. The message is an event the worker takes in, as a tell of the run functions is.
 */
export function tellHelper(ctx: Ctx, key: string | undefined, args: Record<string, unknown>): Reply {
  const first = refusedFirst(ctx, key, helperReplies.tellNoTurn);
  if (first) return first;
  const seat = key!;
  const name = typeof args.helper === "string" ? args.helper.trim() : "";
  const text = typeof args.message === "string" ? args.message.trim() : "";
  if (!text) return helperReplies.tellEmpty();
  const path = `${seat}/~${name}`;
  const helper = ctx.state.helpers?.[path];
  if (!helper || helper.over === "refused") return helperReplies.noHelper(name, helpersOf(ctx.state, seat).map(([one]) => helperName(one)));
  if (helper.over) return helperReplies.helperEnded(name);
  if (helper.waits) return helperReplies.notStarted(name);
  const target = tellTarget(ctx, path);
  if (!target) return helperReplies.noStep(name);
  const frame = frameOf(target.entry);
  appendEvents(ctx.run, [target.asked ? { kind: "answer", frame, entry: target.entry, text, by: seat } : { kind: "tell", frame, entry: target.entry, text, by: seat }]);
  return helperReplies.told(name);
}
