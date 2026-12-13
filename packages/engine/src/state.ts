// The run's state.json (design 17.2): where each frame is. Only the worker writes it, and the views
// read it. It holds each frame's current entry, its entry counts, the extra entries a resume
// allowed, its sessions with the last cost each one reported, and what a cut turn goes on with. The
// overseer's session is apart, since it is no step. A frame is the root, "", or a child frame by
// its path (7.1), and the functions at the end find a frame's plan, and an entry's step and its
// state, by path.
//
// A change to the state and the events it makes are one step: the state takes the events in its
// outbox, and the events file gets them after. A worker killed between the two leaves them in the
// outbox, and the next change appends them first (events.ts).

import type { EventView } from "@sous-run/sdk";
import type { AgentStep, Plan, PlanStep } from "./plan.js";
import type { Received } from "./words.js";

/** A run's state.json. */
export interface RunState {
  /** The last event the worker has taken in, so a tell or an answer of the run functions counts once. */
  seen: number;
  /** By frame path, "" for the root. */
  frames: Record<string, FrameState>;
  /** The events of the last change, which events.jsonl may not hold yet. */
  outbox?: EventView[];
  /** The overseer's session, for a run with --overseer. */
  overseer?: OverseerState;
  /** True once the project's setup script passed in the run's worktree. */
  setup?: true;
  /** The helpers the run's agents started or asked to start, by the helper's frame path (8.3). */
  helpers?: Record<string, HelperState>;
  /** The branches of the parallel steps entered, by the branch's frame path (8.2). */
  branches?: Record<string, BranchState>;
}

/**
 * A branch of a parallel step's entry (8.2). Its frame is made once its worktree is made and the
 * project's setup passed there.
 */
export interface BranchState {
  /** Its worktree, once made. */
  worktree?: { folder: string; branch: string };
  /** What it waits for before it starts: its worktree, or the project's setup there. */
  waits?: "worktree" | "setup";
}

/**
 * A helper of an entry (8.3). Its frame is made once it starts: at the call, after the person's
 * approval under `ask`, or after the project's setup in its worktree.
 */
export interface HelperState {
  /** The starter's reason. */
  why?: string;
  /** What its first step receives: the starter's message, for a helper that runs a workflow. */
  received?: Received;
  /** True when it works in a worktree of its own. */
  wantsWorktree?: true;
  /** Its worktree, once made. */
  worktree?: { folder: string; branch: string };
  /** What it waits for before it starts: the person's approval, its worktree once approved, or the project's setup there. */
  waits?: "approval" | "worktree" | "setup";
  /** How it ended, once it did. */
  over?: "ended" | "stopped" | "refused";
}

/** Where one frame is. */
export interface FrameState {
  /** How many times each step was entered, by step id. */
  counts: Record<string, number>;
  /** The entries a resume allowed past a step's cap, by step id. */
  extra: Record<string, number>;
  /** The frame's sessions, by session key: a step's `session` name, or its id. */
  sessions: Record<string, SessionState>;
  /** The entry at work, or that waits. None before the first and after the last. */
  current?: EntryState;
  /** An exit the cap kept the run from taking. A resume takes it. */
  blocked?: Taking;
  /** Set when an exit to done ended the frame: the last step's message and entry. */
  ended?: { message: string; entry: string };
}

/** A session of a frame. */
export interface SessionState {
  /** The program's session id, once a program has a message of it. */
  id?: string;
  /** True once the session has had the run's context. */
  context?: true;
  /** The last cost the program reported for the session: its cost so far, in US dollars (6.10). */
  cost?: number;
}

/** An exit an entry takes: from the entry, by the exit's name, to a step id or "done". */
export interface Taking {
  from: string;
  step: string;
  exit: string;
  to: string;
  /** The entry's message: an agent's handoff, a script step's output, or the person's note at an approval. */
  message: string;
  /** A script step's exit code. */
  code?: number;
  /** A script step's problems with its outputs, a sentence each (7.4). */
  problems?: string[];
  /** The note the person wrote at an approval. */
  note?: string;
}

/** What one session's turns go on with. An entry has these, and so does the overseer. */
export interface Seat {
  /** What of the first message the program does not have yet: the note and the prompt, or the prompt alone. */
  unsent?: "all" | "prompt";
  /** The messages that wait for the next turn, or for the running turn. */
  inbox: InboxItem[];
  /** A turn was cut, by a stop, a kill, a usage limit or a hold, so the next one is "Continue the task." */
  goOn?: true;
  /** A turn runs, or ran when its worker ended. */
  running?: true;
  /** How many turns started. */
  turn: number;
  /**
   * How many turns in a row ended with no accepted handoff and no question, or for the overseer with
   * no answer. A turn whose prompt held the task, a message or an answer, or that read a steered
   * tell, is the first of a new count, and a join of the session starts the count over (decision 107).
   */
  bare?: number;
  /** The question it asked, or the one sous asks about it (from "sous", decision 107), until the answer comes. */
  asked?: { seq: number; text: string; to: "person" | "overseer" | "starter"; from?: "sous" };
  /** The handoff that went through, or the exit a script step's outcome or the person took. */
  handed?: { exit: string; to: string; message: string; turnId?: string; code?: number; problems?: string[]; note?: string };
}

/** A message for a session: a tell, or the answer to its question. */
export interface InboxItem {
  /** The seq of its event. */
  seq: number;
  kind: "tell" | "answer";
  /** The text as the program gets it. */
  text: string;
  /** What sous says before the text, such as which helper the message is from (8.3). */
  note?: string;
  /** The entry of a helper whose question this is. It leaves the inbox once the question has its answer, if no turn took it yet. */
  asks?: string;
}

/** An entry of a step: one time the run entered it. */
export interface EntryState extends Seat {
  /** The entry path, such as implement.2. */
  path: string;
  step: string;
  /** The entry's number in its step, from 1. */
  n: number;
  /** The entry that handed off to this one. */
  from?: string;
  /** The exit it came by. */
  exit?: string;
  /** What the entry received from the step before it. */
  received?: Received;
  /** Why the run blocked at this entry: a script step that failed with no on_fail. A resume runs the step again. */
  blocked?: string;
}

/** The overseer: one session that answers the questions in the person's place. */
export interface OverseerState extends Seat {
  session: SessionState;
  /** The question it answers now. */
  asking?: { entry: string; step: string; seq: number; text: string };
}

/** The state of a run that has not entered a step. */
export const emptyState = (): RunState => ({ seen: 0, frames: { "": emptyFrame() } });

/** A frame with no entry. */
export const emptyFrame = (): FrameState => ({ counts: {}, extra: {}, sessions: {} });

/** A frame path, the entry path without its last part. */
export const frameOf = (path: string): string => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** The step id and the number of an entry path's last part, such as implement.2. The number is undefined for a bare step id. */
export function entryPart(path: string): { step: string; n?: number } {
  const last = path.slice(path.lastIndexOf("/") + 1);
  const match = /^(.+)\.(\d+)$/.exec(last);
  return match ? { step: match[1]!, n: Number(match[2]) } : { step: last };
}

/** The plan's step with this id. */
export const stepOf = (plan: Plan, id: string): PlanStep | undefined => plan.steps.find((step) => step.id === id);

/** The path of the part `part` in the frame `frame`. */
export const inFrame = (frame: string, part: string): string => (frame ? `${frame}/${part}` : part);

/**
 * The kind of a frame, by its path (7.1): the root, a workflow step's child, whose last part is an
 * entry, a helper's, whose last part starts with `~`, or a parallel step's branch, whose last part
 * is a bare branch id.
 */
export function frameKind(frame: string): "root" | "workflow" | "branch" | "helper" {
  if (!frame) return "root";
  const last = frame.slice(frame.lastIndexOf("/") + 1);
  if (last.startsWith("~")) return "helper";
  return /\.\d+$/.test(last) ? "workflow" : "branch";
}

/**
 * The entry that runs a child frame: the workflow step's entry that is the frame, the parallel
 * step's entry of a branch, or the entry that started a helper.
 */
export const runnerOf = (frame: string): string => (frameKind(frame) === "workflow" ? frame : frameOf(frame));

/**
 * The plan of a frame: the run's, a nested workflow's, a branch's, or a helper's. The run's plan
 * keeps each helper's plan in `helpers`, by the helper's frame path.
 */
export function planOf(plan: Plan, frame: string): Plan | undefined {
  if (!frame) return plan;
  const parts = frame.split("/");
  let current: Plan | undefined = plan;
  for (let i = 0; i < parts.length && current; i++) {
    if (parts[i + 1]?.startsWith("~")) {
      current = plan.helpers?.[parts.slice(0, i + 2).join("/")];
      i++;
      continue;
    }
    const step = stepOf(current, entryPart(parts[i]!).step);
    if (step?.kind === "workflow") current = step.plan;
    else if (step?.kind === "parallel") {
      const id = parts[++i];
      current = step.branches.find((branch) => branch.id === id)?.plan;
    }
    else return undefined;
  }
  return current;
}

/** True when the plan has a parallel step, also inside a nested workflow. */
export const hasParallel = (plan: Plan): boolean => plan.steps.some((step) => step.kind === "parallel" || (step.kind === "workflow" && hasParallel(step.plan)));

/** The step of the entry path `path`, in the plan of its frame. A root step's bare id names that step too. */
export function stepAt(plan: Plan, path: string): PlanStep | undefined {
  const framePlan = planOf(plan, frameOf(path));
  return framePlan && stepOf(framePlan, entryPart(path).step);
}

/** The current entry of the frame of `path`, when that entry is `path`. */
export function entryAt(state: RunState, path: string): EntryState | undefined {
  const current = state.frames[frameOf(path)]?.current;
  return current?.path === path ? current : undefined;
}

/** Each frame's current entry, by the frames' paths, so the root's comes first. */
export const currentEntries = (state: RunState): EntryState[] =>
  Object.keys(state.frames)
    .sort()
    .flatMap((frame) => {
      const current = state.frames[frame]!.current;
      return current ? [current] : [];
    });

/** The helper frame that `path` is in, the nearest one, or undefined outside any helper. */
export function helperOf(path: string): string | undefined {
  const parts = path.split("/");
  // A helper's part is never the first, so the overseer's path, which starts with ~, is in none.
  for (let i = parts.length - 1; i > 0; i--) if (parts[i]!.startsWith("~")) return parts.slice(0, i + 1).join("/");
  return undefined;
}

/**
 * The folder an entry works in: the worktree of the nearest helper or branch it is in that has one,
 * or `base`, the run's folder.
 */
export function folderOf(base: string, state: RunState, path: string): string {
  for (let frame = path; frame; frame = frameOf(frame)) {
    const kind = frameKind(frame);
    const worktree = kind === "helper" ? state.helpers?.[frame]?.worktree : kind === "branch" ? state.branches?.[frame]?.worktree : undefined;
    if (worktree) return worktree.folder;
  }
  return base;
}

/** The session key of a frame's agent step. */
export const sessionKey = (step: AgentStep): string => step.session;

/** The overseer's entry path, and the key of its seat. */
export const OVERSEER = "~overseer";
