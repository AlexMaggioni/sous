// What a session may do: the script's `can` option as written, and the grant the engine resolves
// from it, the session's rooms and its parent. The engine checks every tool call, and every CLI
// call made from inside a step, against the caller's grant. These are the contract's types.
// Nothing here does I/O.

import type { SessionHandle } from "../turns/session.js";
import type { SessionRef, ToolName } from "./calls.js";

/**
 * The limits of `can.start`. `max` is the number of this session's children that run at one time.
 * `model` is the one model a child may use. `children: true` lets the children `start` too, with
 * the same limits. Left out, a child never gets `start`.
 */
export interface StartLimits {
  max?: number;
  model?: string;
  children?: boolean;
}

/**
 * The `can` option of `session()` and `agent()`, as the script writes it. Each key is a verb, and
 * a key left out keeps its default.
 *
 * - `start`: `true` sets no limit, or the limits. Left out, the session cannot `start`.
 * - `say`: handles, never labels, so a script can only grant reach to a session it holds. It is
 *   one way: the session reached cannot answer unless its own `can` says so. It adds to the reach
 *   a session has by default, inside its room turns and between a parent and its children.
 * - `stop`: handles of the sessions it may stop. A session may always stop its own children.
 * - `run`: `false`, or the names of the workflows it may start as child runs. Left out, any
 *   workflow an agent may start today.
 *
 * `sous check` reads `can` when it is written out and refuses a key it does not know. `--set` never
 * changes a grant. Asking the person stays the `ask` option of a send.
 */
export interface Can {
  start?: true | StartLimits;
  say?: SessionHandle[];
  stop?: SessionHandle[];
  run?: false | string[];
}

/** The `start` part of a resolved grant: the limits that apply, none of them meaning no limit. */
export interface StartGrant {
  max?: number;
  model?: string;
  /** Whether this session's children get `start` too, with the same limits. */
  children: boolean;
}

/**
 * A session's grant for the whole session, as the engine resolves it from the script's `can`. It
 * names sessions by `SessionRef`, since a label alone can repeat in a run. A child's grant is the defaults cut down to what its parent may do: it may `say` to its
 * parent, gets `run: false` when its parent has it, and gets `start` only when its parent's grant
 * says `children: true`. Children do not `say` to each other.
 *
 * A session always lists `report`. The program's own subagents are always allowed, and asking the
 * person follows the send's `ask`, so neither is part of the grant. The tool lists of a step still
 * decide which of the program's tools run, except the sous tools and the tool that starts a
 * subagent.
 *
 * The CLI from inside a step follows the same grant: `sous tell` on a session follows `say`, `sous
 * stop` follows `stop`, and a command on another run is refused unless the session started that
 * run. A refusal exits 66 with `outside_grant`.
 */
export interface SessionGrant {
  /** The session the grant belongs to. */
  session: SessionRef;
  /** The parent, for a child from `start`. */
  parent?: SessionRef;
  /** The children it started. It may `say` to them and stop them. */
  children: SessionRef[];
  /** The sessions `can.say` names, outside any room. Parent and children are in `parent` and `children`. */
  say: SessionRef[];
  /** The sessions `can.stop` names. Its own children are in `children`. */
  stop: SessionRef[];
  /** False when the session cannot `start`. */
  start: false | StartGrant;
  /** The workflows it may start as child runs: none, any that an agent may start today, or these names. */
  run: false | "any" | string[];
  /**
   * The ids of the child runs it started. It may run any command on those, as the person who
   * started them, and on no other run but its own. The engine reads this list from the runs'
   * `startedBySession` at each check.
   */
  runs: string[];
}

/**
 * What one turn adds to a session's grant: the room the turn is in, if any, and whether the step
 * may ask the person. A room turn's `say` reaches that room's members, and `"all"` means them. A
 * send without `in` reaches no room. The schema a `done` result must fit comes from the step, not
 * from the grant.
 */
export interface TurnGrant {
  /**
   * The room this turn is in. `members` and `decider` are labels, unique within the room. Only the
   * decider's report carries a result, so another member's result is refused with `bad_result`. A
   * room with no decider takes a result from no member.
   */
  room?: { name: string; members: string[]; decider?: string };
  /** The send's `ask`. False refuses a `question` report with `ask_off`. */
  ask: boolean;
  /**
   * Whether a step runs now. False in a session `sous join` opened on a run with no worker. Its
   * `report` is accepted with a text that says no step runs now and changes nothing, and its `say`
   * and `start` are refused with `no_step`.
   */
  step: boolean;
}

/**
 * The tools a session lists in one turn, in the order of `TOOL_DEFINITIONS`: `report` always,
 * `say` when it can reach at least one session, and `start` when its grant has it.
 */
export type ListedTools = ToolName[];
