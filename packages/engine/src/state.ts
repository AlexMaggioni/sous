// The run's state.json (design 17.2): where each frame is. Only the worker writes it, and the views
// read it. It holds each frame's current entry, its entry counts, the extra entries a resume
// allowed, its sessions with the last cost each one reported, and what a cut turn goes on with. The
// overseer's session is apart, since it is no step.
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
  asked?: { seq: number; text: string; to: "person" | "overseer"; from?: "sous" };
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

/** The session key of a frame's agent step. */
export const sessionKey = (step: AgentStep): string => step.session;

/** The key of the overseer's session in the root frame. */
export const OVERSEER = "~overseer";
