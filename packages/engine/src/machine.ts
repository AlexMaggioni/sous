// What the worker's parts share while a run moves: the context of one worker, what each running
// turn holds in memory, and how a part finds a seat in the state. A seat is the current entry of a
// frame, by its path, or the overseer, by OVERSEER. state.json holds each seat between turns, and
// a Live holds what only a running turn has, such as its steer and the handoff it took.

import type { Harness } from "@sous-run/harnesses";
import type { Endpoint } from "./endpoint.js";
import type { Emit } from "./events.js";
import type { HomePaths } from "./home.js";
import type { AgentStep, Plan, SessionSettings } from "./plan.js";
import type { RunRecord } from "./record.js";
import { OVERSEER, stepOf, type EntryState, type RunState, type Seat, type SessionState, type Taking } from "./state.js";
import type { RunPaths } from "./store.js";

/** The steer the harness gives a running turn. */
export type Steer = NonNullable<Parameters<NonNullable<NonNullable<Parameters<Harness["run"]>[1]>["steer"]>>[0]>;

/** What a running turn of a seat holds in memory. */
export interface Live {
  /** True while the turn runs. A tool call with no turn is refused. */
  turn: boolean;
  /** True once a handoff of the seat went through, in this turn or before. */
  handed: boolean;
  /** True while a handoff call is being checked. */
  checking: boolean;
  /** True once the program has the turn's message, so a cut loses nothing. */
  cuttable: boolean;
  /** Cuts the turn, for the hold or for the end of the run. */
  cut: AbortController;
  /** The harness's steer, while the turn takes messages. */
  send?: Steer;
  /** The inbox items this turn tried to steer in, by seq. */
  tried: Set<number>;
  /** The inbox items, by seq, that waited when this turn started: its message and the next turns'. None is steered in. */
  kept: number[];
  /** True once the turn read a steered tell, so it is the first of a new count (decision 107). */
  steered?: true;
}

/** How a worker's loop ends. */
export type Outcome =
  | { kind: "done"; result: string }
  | { kind: "failed"; reason: string }
  | { kind: "stopped" }
  | { kind: "blocked"; reason: string; entry: string; taking?: Taking }
  | { kind: "idle" };

/** One worker's context. */
export interface Ctx {
  home: HomePaths;
  run: RunPaths;
  record: RunRecord;
  plan: Plan;
  /** The state as this worker last wrote it. A part reads a seat from it by key, never keeps one. */
  state: RunState;
  /** Aborts on SIGTERM and SIGINT. */
  signal: AbortSignal;
  endpoint: Endpoint;
  /** The harness of a program, made once per worker. */
  harness(id: SessionSettings["harness"]): Harness;
  /** The running turns, by seat key. */
  live: Map<string, Live>;
  /** Each session's place on the endpoint, by `<frame>\n<session key>`, or OVERSEER. */
  places: Map<string, { url: string; token: string }>;
  /** The running turns' jobs, by seat key. */
  jobs: Map<string, Promise<void>>;
  /** The scripts that run: the setup, a script step's, and the handoff scripts a call runs. */
  scripts: Set<Promise<unknown>>;
  /** Why the run fails, once a job failed. */
  failure?: string;
  /** Changes the state under the run's lock with the events the change makes, and keeps the new state. */
  update<T>(edit: (state: RunState, emit: Emit) => T): T;
}

/** The seat of key `key` in `state`: the root frame's current entry of that path, or the overseer. */
export function seatOf(state: RunState, key: string): Seat | undefined {
  if (key === OVERSEER) return state.overseer;
  const current = state.frames[""]?.current;
  return current?.path === key ? current : undefined;
}

/** The root frame's current entry. */
export const currentEntry = (state: RunState): EntryState | undefined => state.frames[""]?.current;

/** The agent step of an entry. */
export function agentStep(plan: Plan, id: string): AgentStep {
  const step = stepOf(plan, id);
  if (step?.kind !== "agent") throw new Error(`The plan has no agent step ${id}.`);
  return step;
}

/** The settings of a seat's session. */
export function settingsOf(ctx: Ctx, key: string): SessionSettings {
  if (key === OVERSEER) return ctx.record.overseer!;
  return agentStep(ctx.plan, currentEntry(ctx.state)!.step).settings;
}

/** The session of a seat in `state`, made when the frame has none for its key. */
export function sessionOf(ctx: Ctx, state: RunState, key: string): SessionState {
  if (key === OVERSEER) return state.overseer!.session;
  const frame = state.frames[""]!;
  const step = agentStep(ctx.plan, frame.current!.step);
  return (frame.sessions[step.session] ??= {});
}

/** The seats that may take a turn, in order: the current entry, then the overseer. */
export function seats(state: RunState): string[] {
  const keys: string[] = [];
  const current = currentEntry(state);
  if (current) keys.push(current.path);
  if (state.overseer) keys.push(OVERSEER);
  return keys;
}
