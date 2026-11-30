// What a session may do: the script's `can` option as written, and the grant the engine resolves
// from it, the session's rooms and its parent. The engine checks every tool call, and every CLI
// call made from inside a step, against the caller's grant. These are the contract's types.
// Nothing here does I/O.

import type { SessionHandle } from "../turns/session.js";
import type { CallReply, ChildLine, SayArgs, SessionRef, StartArgs, ToolName } from "./calls.js";
import { checkStartLimits, type StartState } from "./children.js";
import { defaultGrant } from "./reach.js";
import { reachLine, WORDS } from "./words.js";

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
   * The room this turn is in. `members` and `decider` are labels, unique within the room. In a turn
   * of the room's talk only the decider's report carries a result, so another member's result is
   * refused with `bad_result`, and a room with no decider takes a result from no member. A send
   * with `in` is in the room too, and its report is an ordinary step's. `talk` is true in a turn of
   * the room's talk, which is a room turn: its grant has no `start`, since the room's order ends
   * the turn and a helper's result would reach nobody. A send with `in` has no `talk`.
   */
  room?: { name: string; members: string[]; decider?: string; talk?: true };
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

/** A refused say or start: the reply the call gets. */
export type GrantRefusal = Extract<CallReply, { accepted: false }>;

/** The keys `can` takes, in the order its words name them. */
export const CAN_KEYS = ["start", "say", "stop", "run"] as const;

/** The limits `can.start` takes. */
export const START_KEYS = ["max", "model", "children"];

/** What `can` refuses, in the words of the run and of `sous check`. Each fails the script with SCRIPT_VALIDATION_ERROR. */
export const CAN_SAYS = {
  options: "can takes an object with start, say, stop and run.",
  key: (key: string) => `${key} is not a can key. can takes start, say, stop and run.`,
  start: "can.start takes true, or limits: { max, model, children }.",
  startKey: (key: string) => `${key} is not a can.start limit. can.start takes max, model and children.`,
  max: "can.start.max takes a whole number of 1 or more.",
  model: "can.start.model takes a model name.",
  children: "can.start.children takes true or false.",
  handles: (key: "say" | "stop") => `can.${key} takes a list of session handles.`,
  label: (key: "say" | "stop", label: string) => `can.${key} takes session handles, not labels. Pass the handle session() gave for "${label}".`,
  run: "can.run takes false, or a list of saved workflow names.",
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/** The problem of a `can.start` limit's value, else undefined. */
export function startLimitProblem(key: string, value: unknown): string | undefined {
  if (key === "max") return typeof value === "number" && Number.isInteger(value) && value >= 1 ? undefined : CAN_SAYS.max;
  if (key === "model") return typeof value === "string" && value.trim() !== "" ? undefined : CAN_SAYS.model;
  return typeof value === "boolean" ? undefined : CAN_SAYS.children;
}

/**
 * Reads the script's `can` as session(), fork() and agent() take it. Undefined reads as no `can`.
 * It refuses what is not an object, a key `can` does not take, a `start` that is not true or
 * limits, a `say` or `stop` item that is not a handle (a label is refused by name), and a `run`
 * that is not false or a list of names. `isHandle` says whether a value is a handle of the
 * workflow. The problem is one of CAN_SAYS. The `can` given back is a copy, so the script changing
 * its object later changes nothing.
 */
export function readCan(value: unknown, isHandle: (value: unknown) => boolean): { can: Can | undefined } | { problem: string } {
  if (value === undefined) return { can: undefined };
  if (!isRecord(value)) return { problem: CAN_SAYS.options };
  const can: Can = {};
  for (const key of Object.keys(value)) if (!(CAN_KEYS as readonly string[]).includes(key)) return { problem: CAN_SAYS.key(key) };
  const { start, run } = value;
  if (start === true) can.start = true;
  else if (isRecord(start)) {
    const limits: StartLimits = {};
    for (const [key, limit] of Object.entries(start)) {
      if (!START_KEYS.includes(key)) return { problem: CAN_SAYS.startKey(key) };
      if (limit === undefined) continue;
      const problem = startLimitProblem(key, limit);
      if (problem) return { problem };
      Object.assign(limits, { [key]: limit });
    }
    can.start = limits;
  } else if (start !== undefined) return { problem: CAN_SAYS.start };
  for (const key of ["say", "stop"] as const) {
    const handles = value[key];
    if (handles === undefined) continue;
    if (!Array.isArray(handles)) return { problem: CAN_SAYS.handles(key) };
    for (const item of handles) {
      if (typeof item === "string") return { problem: CAN_SAYS.label(key, item) };
      if (!isHandle(item)) return { problem: CAN_SAYS.handles(key) };
    }
    can[key] = [...(handles as SessionHandle[])];
  }
  if (run === false) can.run = false;
  else if (Array.isArray(run) && run.every((name) => typeof name === "string" && name.trim() !== "")) can.run = [...(run as string[])];
  else if (run !== undefined) return { problem: CAN_SAYS.run };
  return { can };
}

/**
 * The grant of the session `self` from its `can`. A handle in `say` or `stop` names a session of
 * the same workflow, so it has `self`'s scope, and its key and label are the handle's label. A key
 * left out keeps its default: no `say` or `stop` beyond the defaults, no `start`, and `run` "any".
 * No `can` gives the default grant (reach.ts). A fork's `can` is its own, never its parent's.
 */
export function resolveGrant(can: Can | undefined, self: SessionRef): SessionGrant {
  const grant = defaultGrant(self);
  if (!can) return grant;
  const refs = (handles: SessionHandle[] | undefined) => (handles ?? []).map((handle): SessionRef => ({ scope: self.scope, key: handle.label, label: handle.label }));
  const start = can.start === undefined ? false : can.start === true ? { children: false } : { ...can.start, children: can.start.children === true };
  return { ...grant, say: refs(can.say), stop: refs(can.stop), start, ...(can.run === undefined ? {} : { run: can.run === false ? false : [...can.run] }) };
}

const same = (a: SessionRef, b: SessionRef) => a.scope === b.scope && a.key === b.key;

/**
 * The sessions a turn may `say` to: the room's members in a room turn, then the parent, the
 * children and `can.say`, each once, and never the session itself. A room member is named by its
 * label, which is its key, in the session's scope.
 */
export function reach(grant: SessionGrant, turn: TurnGrant): SessionRef[] {
  const scope = grant.session.scope;
  const members = (turn.room?.members ?? []).map((label): SessionRef => ({ scope, key: label, label }));
  const found: SessionRef[] = [];
  for (const ref of [...members, ...(grant.parent ? [grant.parent] : []), ...grant.children, ...grant.say]) {
    if (!same(ref, grant.session) && !found.some((one) => same(one, ref))) found.push(ref);
  }
  return found;
}

/** The tools a session lists for a turn: `report`, `say` when it reaches a session or its grant has `start`, and `start` when its grant has it. */
export function listedTools(grant: SessionGrant, turn: TurnGrant): ListedTools {
  const tools: ListedTools = ["report"];
  if (grant.start !== false || reach(grant, turn).length > 0) tools.push("say");
  if (grant.start !== false) tools.push("start");
  return tools;
}

/** A refusal with `code`, its added sentence, and the labels in reach. */
const refusal = (code: "outside_grant" | "no_step" | "bad_arguments" | "name_taken" | "limit", added: string, grant: SessionGrant, turn: TurnGrant): { ok: false; reply: GrantRefusal } => ({
  ok: false,
  reply: { accepted: false, code, text: [WORDS.refusals[code], added, reachLine(reach(grant, turn).map((ref) => ref.label))].filter(Boolean).join(" ") },
});

/**
 * Checks a `say` against the grant and the turn. Each label in `to` must be among the labels in
 * reach, and `"all"` means the room's members, so it is refused outside a room turn. In a session
 * where no step runs it is refused with `no_step`. A refusal is `outside_grant`, and its text names
 * what was out of reach and ends with the labels in reach (reachLine). An accepted call gives the
 * sessions it goes to, each once.
 */
export function checkSay(grant: SessionGrant, turn: TurnGrant, args: SayArgs): { ok: true; to: SessionRef[] } | { ok: false; reply: GrantRefusal } {
  if (!turn.step) return refusal("no_step", "", grant, turn);
  const reached = reach(grant, turn);
  if (args.to === "all") {
    if (!turn.room) return refusal("outside_grant", WORDS.grant.allOutsideRoom, grant, turn);
    return { ok: true, to: reached.filter((ref) => turn.room!.members.includes(ref.label)) };
  }
  const out = args.to.filter((label) => !reached.some((ref) => ref.label === label));
  if (out.length > 0) return refusal("outside_grant", WORDS.grant.outOfReach([...new Set(out)]), grant, turn);
  return { ok: true, to: reached.filter((ref) => args.to.includes(ref.label)) };
}

/** An accepted start's reply, which names the child. */
export type StartReply = { accepted: true; text: string; name: string };

/**
 * What checkStart says of a start with its arguments: launch the child on `model`, give back the
 * child of `line` and launch nothing, or refuse.
 */
export type StartVerdict =
  | { ok: true; launch: true; model: string; reply: StartReply }
  | { ok: true; launch: false; line: ChildLine; reply: StartReply }
  | { ok: false; reply: GrantRefusal };

/**
 * Checks a `start` against the grant: with no `start` in it the call is refused with
 * `outside_grant`. In a session where no step runs it is refused with `no_step`. In a turn of a
 * room's talk it is refused with `outside_grant` and WORDS.grant.roomTurn, since a room turn's
 * grant has no `start`: the room's order ends the turn, so a helper's result would reach nobody.
 * Given the call's arguments and what the run holds, it checks the limits too (children.ts,
 * checkStartLimits): an empty or padded name is refused with `bad_arguments`, a name with a line
 * under this parent gives that child back, a name the run has is refused with
 * `name_taken`, and a model or a count past the grant with `limit`. Each refusal's text ends with
 * the labels in reach (reachLine). An accepted start's reply names the child (WORDS.started), and a
 * give-back's says that sous started nothing new (WORDS.givenBack).
 */
export function checkStart(grant: SessionGrant, turn: TurnGrant): { ok: true } | { ok: false; reply: GrantRefusal };
export function checkStart(grant: SessionGrant, turn: TurnGrant, args: StartArgs, state: StartState): StartVerdict;
export function checkStart(grant: SessionGrant, turn: TurnGrant, args?: StartArgs, state?: StartState): { ok: true } | StartVerdict {
  if (!turn.step) return refusal("no_step", "", grant, turn);
  if (turn.room?.talk) return refusal("outside_grant", WORDS.grant.roomTurn, grant, turn);
  if (!args || !state) return grant.start === false ? refusal("outside_grant", WORDS.grant.noStart, grant, turn) : { ok: true };
  const limits = checkStartLimits(grant, args, state);
  if (limits.verdict === "refused") return refusal(limits.code, limits.added, grant, turn);
  if (limits.verdict === "give-back") return { ok: true, launch: false, line: limits.line, reply: { accepted: true, text: WORDS.givenBack(args.name), name: args.name } };
  return { ok: true, launch: true, model: limits.model, reply: { accepted: true, text: WORDS.started(args.name), name: args.name } };
}
