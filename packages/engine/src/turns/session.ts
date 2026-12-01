// Session handles. session() makes a handle and starts nothing. send() runs one step on it, and
// each turn after the first goes on in the session the first one opened. agent() is one send on a
// session no later step uses.
//
// Each turn reaches the engine's agent() as a step with `session: { key, start }`. The key is the
// handle's label, and start is "fresh" on the first send and "kept" after. The engine keeps the
// map from key to the session, so a resume finds it again from the journal. A step in a worktree
// adds the worktree's folder to it, and its cwd is read under that folder.
//
// fork() makes a handle whose session starts as a copy of its parent's, as the parent's last
// finished turn left it. deps.fork copies the parent's entry in the engine's map at the fork()
// call, and the fork's first send has start "fork". Nothing the fork does reaches the parent.
//
// A step runs until its agent says "done", unless it sets `until: "turn"`. turns/loop.ts sends its
// turns. agent() gets a key no script can name, so its later turns go on in its own session.
// When a keyed step ends, deps.end closes the program its turns kept open. A step with
// `until: "turn"` sends one turn more, "Continue the task.", after a turn the person stepped into
// or the agent ended with a question, as the loop does, so its value is the agent's answer.
//
// A room watches its members' handles. watch() tells it when a member's turn waits for the person:
// the agent asked, the person stepped into the turn, or the turn waits because the person holds
// the session. The room then goes on without that member until its turn ends. Each step of a room
// turn carries the room's mark, which hears the say calls of the turn's row, and the row of its
// finished turn records where the room took its answer (room/turn-mark.ts). Each step carries the
// room too, which goes in the turn's grant (steps/step-session.ts).
//
// A handle's `can` and an agent()'s decide the grant of its session (protocol/grants.ts). Each of
// its turns carries it as `session.can`, out of the call's hash. A fork's grant is its own `can`,
// never its parent's, and --set never changes one.
//
// Each turn carries `session.inSend`: which send of its session it belongs to, and its turn within
// that send, each from 1. A send runs more than one turn when its agent reports working or sous
// asks it to report. Sends count per session key. An agent() step's key follows the order of the
// calls, which timing may change on a replay, but its one send is always send 1, so the numbers
// stay the same. A resumed run runs the script again, so its sends count the same. Its start adds
// the call index of the send's first turn (session-fields.ts), which names the send on the page.
//
// A send with `in: room` is a member's text in a room between talks, an ordinary step on its
// handle with its own schema. The rooms' gate gives its turn the room's text as its note and one
// turn, and hears the say calls of its row. While a room talks, a member's only sends are the room's turns.
//
// A handle with place "worktree" gets its worktree when session() is called, and the workflow
// that made it closes it when it returns. agent() with place "worktree" gets one for its step,
// which closes when the step ends. A run that stops or pauses keeps both, for a resume. A fork
// works in its parent's folder, or with place "worktree" in a worktree of its own, made from the
// last commit of its parent's folder.

import { AsyncLocalStorage } from "node:async_hooks";
import { resolve } from "node:path";
import { WorkflowError, WorkflowErrorCode } from "../errors.js";
import { readCan, type Can, type TurnGrant } from "../protocol/grants.js";
import type { RoomTag } from "../run-events.js";
import type { SendTurn } from "./session-fields.js";
import type { Worktree } from "../places/places.js";
import { TALK_SAYS } from "../room/options.js";
import type { TurnMark } from "../room/turn-mark.js";
import type { ChildLauncher, ChildScope } from "./children.js";
import { LOOP_KEYS, checkLoopOptions, runUntilDone, type Check, type LoopDeps } from "./loop.js";
import { CONTINUE_PROMPT, readStatus } from "./status.js";
import { isSilent, untilReported } from "./recovery.js";
import type { StepUntil, Until } from "./until.js";

type AgentFn = (prompt: string, options: Record<string, unknown>) => Promise<unknown>;

/** What names one agent() step's worktree: its prompt, and its count among the calls with the same
 *  label and prompt, which stays the same on a resume whatever order the calls come in. */
export interface StepPlace {
  prompt: string;
  occurrence: number;
}

/** The worktrees of the sessions and steps with place "worktree". The engine gives one per workflow. */
export interface SessionPlaces {
  /**
   * Makes or finds the worktree of the session `label`, or of one agent() step when `step` gives
   * its prompt and how many calls before it had the same label and prompt. It starts from the
   * workflow's folder, or from the last commit of `from`, a fork's parent's folder. Undefined when
   * there can be none, after the log says why.
   */
  open(label: string, step?: StepPlace, from?: string): Worktree | undefined;
  /** Ends a step's worktree: commits the work left in it, removes the folder and keeps a branch that moved. */
  close(tree: Worktree, label: string): void;
  /** True while the run stops or pauses. A worktree stays then, for a resume. */
  halting(): boolean;
  /** The place the agent `agentType` names in its definition. */
  placeOf(agentType: string | undefined): "worktree" | undefined;
}

export interface SessionDeps {
  /** The engine's agent step. */
  agent: AgentFn;
  /** Runs a check command as a code step that may fail, and gives { code, stdout, stderr }. */
  command: LoopDeps["command"];
  /** Waits on a join row with an agent's question, for the session or step `label`. A child's
   *  question carries its signals (ChildHooks.signals): withdrawn when the child ends, stopped when
   *  its run halts. */
  join: (message: string, label: string, child?: { withdrawn: AbortSignal; stopped: AbortSignal }) => Promise<unknown>;
  /** The label the engine gave the last turn in the session `key`, as the run's log names the step. */
  labelOf?: (key: string) => string | undefined;
  /** The label the engine gives the next unlabeled turn, in `phase` or the phase now. */
  nextLabel?: (phase: string | undefined) => string;
  /** Per-run changes to steps, by label, such as { reviewer: { model: "claude/haiku" } }. */
  stepOverrides?: Record<string, Record<string, unknown>>;
  /** A step's folder, resolved as the engine resolves a step's cwd. */
  resolveCwd: (cwd: string | undefined) => string;
  /** Closes the program the turns of a step in the session `key` kept open. */
  end?: (key: string) => Promise<void>;
  /**
   * Starts the session `key` as a copy of the session `from` as its last finished turn left it.
   * False when `from` has no session yet. Without it, fork() fails.
   */
  fork?: (from: string, key: string) => boolean;
  /** Wraps a function the script calls, as the script's globals are wrapped. */
  track?: <F extends (...args: never[]) => unknown>(fn: F) => F;
  /** Where steps with place "worktree" work. Without it, they work in the workflow's folder. */
  places?: SessionPlaces;
  /** This workflow's part of the run's children: its labels, the launcher of a child's turns, and each step's hooks. */
  children?: ChildScope;
}

/** What a handle holds for every turn. */
const SESSION_KEYS = ["label", "agentType", "model", "effort", "mode", "skills", "mcp", "mcpServers", "cwd", "place", "can"] as const;
/** What one turn may set. A model must stay on the handle's program. */
const SEND_KEYS = ["label", "schema", "until", "check", "maxTurns", "maxRepairs", "ask", "timeout", "retries", "images", "phase", "model"] as const;
const SESSION_KEY_SET = new Set<string>(SESSION_KEYS);
const SEND_KEY_SET = new Set<string>(SEND_KEYS);

/** A handle as the script sees it. Its label, folder and branch are plain strings. */
export interface SessionHandle {
  readonly label: string;
  readonly cwd: string;
  /** The branch of the handle's worktree, when it has one. */
  readonly branch?: string;
  send(prompt: string, options?: Record<string, unknown>): Promise<unknown>;
  /** A new handle whose session starts as a copy of this one's. It takes session options. */
  fork(options?: Record<string, unknown>): SessionHandle;
}

/** What a handle holds: its options for every turn, its place, and the model a --set gives it. */
interface HandleState {
  label: string;
  held: Record<string, unknown>;
  /** The cwd the handle was given, as written. */
  cwdOption: unknown;
  tree?: Worktree;
  /** The handle's folder: its cwd under its worktree, else resolved as a step's. */
  cwd: string;
  placed: { place?: "worktree"; worktree?: string };
  changed?: string;
  /** The start of the handle's first turn: "fresh", or "fork" for a fork. */
  first: "fresh" | "fork";
  /** The handle's own `can`, as readCan read it. */
  can?: Can;
}

function fail(message: string): never {
  throw new WorkflowError(message, WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, { recoverable: false });
}

function optionsOf(value: unknown, where: string): Record<string, unknown> {
  if (value === undefined) return {};
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(`${where} takes an options object`);
  return value as Record<string, unknown>;
}

/** The program a model spec names before its first "/", such as claude in "claude/haiku". */
const programOf = (model: unknown): string | undefined =>
  typeof model === "string" && model.includes("/") ? model.slice(0, model.indexOf("/")) : undefined;

/** Two models on one program. A model with no program named passes here: the engine checks it when it routes the turn. */
const sameProgram = (left: unknown, right: unknown): boolean => {
  const [a, b] = [programOf(left), programOf(right)];
  return a === undefined || b === undefined || a === b;
};

/** The place a step asked for, else the one its agent's definition names. */
function placeOf(options: Record<string, unknown>, where: string, places: SessionPlaces | undefined): "worktree" | undefined {
  if (options.place !== undefined && options.place !== "worktree") fail(`${where}: place is "worktree"`);
  return (options.place as "worktree" | undefined) ?? places?.placeOf(typeof options.agentType === "string" ? options.agentType : undefined);
}

/** What a step's session says of its place: the place it asked for, and its worktree's folder when sous made one. */
function placeFields(place: "worktree" | undefined, tree: Worktree | undefined): { place?: "worktree"; worktree?: string } {
  if (place === undefined) return {};
  return tree ? { place, worktree: tree.dir } : { place };
}

/** A step's folder in its worktree: its cwd under the worktree's folder. */
const cwdIn = (tree: Worktree, cwd: unknown): string => resolve(tree.dir, typeof cwd === "string" ? cwd : ".");

/**
 * A one-turn step's value when the turn did not finish: the steps module's row for a turn the
 * person stepped into ("working"), or for a question the agent asked. Both have exactly the keys
 * status, result and message, with result null, and refusedStops when the stop hook refused any.
 * A schema whose own answers look like this would read as one too, so such a step should run
 * until done.
 */
function unfinished(value: unknown): { status: "working" | "question"; message: string | null } | undefined {
  const status = readStatus(value);
  if (!status || (status.status !== "working" && status.status !== "question") || status.result !== null) return undefined;
  const keys = Object.keys(value as object).sort().join(",");
  return keys === "message,result,status" || keys === "message,refusedStops,result,status" ? { status: status.status, message: status.message ?? null } : undefined;
}

/**
 * The prompt a one-turn step goes on with after a turn that did not finish, or undefined for one
 * that did. The watchers hear that the turn waits for the person. A question waits on `join` for
 * the person's answer first.
 */
async function continueAfter(value: unknown, waits: { away(): void; join(message: string): Promise<unknown> }): Promise<string | undefined> {
  const stopped = unfinished(value);
  if (!stopped) return undefined;
  waits.away();
  if (stopped.status === "question") await waits.join(stopped.message ?? "The agent has a question.");
  return CONTINUE_PROMPT;
}

/** A step's options without the ones the loop reads, which never reach the engine. */
function engineOptions(options: Record<string, unknown>): Record<string, unknown> {
  const { ask: _ask, until: _until, ...rest } = options;
  for (const key of LOOP_KEYS) delete rest[key];
  return rest;
}

/** The room a turn is in, which goes in its grant: `talk` for a turn of the room's talk, absent for a send with `in`. */
export type InRoom = NonNullable<TurnGrant["room"]> & { talk?: true };

/** A send with `in`, as the room it enters takes it. It is an ordinary step on the member's handle, so its step records no room tag. */
export interface RoomEntry {
  /** The room's text for the member, the note of the send's turn. */
  note: string;
  /** What the script wrote for the room. The send's hash takes it with the prompt. */
  hashed: string;
  /** The room the send's turns are in, with no talk. */
  grant: InRoom;
  /** Hears the say calls of each of the send's rows. */
  mark: TurnMark;
  /** Ends the send: `ok` is false when it failed. */
  end(ok: boolean): void;
}

/** A send with `in` the room let in: the call that enters the room as the send runs. */
export interface RoomDoor {
  /** Counts the send in the room and gives its note. Called once every check passed, so a refused send leaves the room as it was. */
  open(): RoomEntry;
}

/** What a send reads of the rooms. */
export interface RoomGate {
  /**
   * Checks a send with `in` from the member `label`, and gives the call that enters the room once
   * the send runs. Fails for what is not a room, for a handle that is not a member,
   * and while the room talks.
   */
  enter(room: unknown, label: string, where: string): RoomDoor;
  /** Fails while a room of the member `label` talks. Every send other than a room's turns asks. */
  outside(label: string, where: string): void;
}

/**
 * The room turn a send runs in: the room's tag, which its steps record, the note of its first
 * turn, what the script wrote for the room, which each turn's hash takes in place of sous's
 * prompt, the room's mark, and the room its turns' grant holds.
 */
export interface RoomTurn {
  tag: RoomTag;
  note: string;
  hashed: string;
  mark?: TurnMark;
  grant: InRoom;
}

/**
 * Reads a send's options. A send with `in` takes no until, and the gate checks it now
 * and gives the call that enters the room once the send runs. A send without it, outside a room's
 * turn, asks the gate whether its room talks.
 */
function readSend(sent: unknown, label: string, gate: RoomGate | undefined, turn: RoomTurn | undefined) {
  const where = `session "${label}"`;
  const { in: into, ...written } = optionsOf(sent, `${where}: send()`);
  for (const key of Object.keys(written)) {
    if (key === "session") fail(`${where}: send() takes no session option`);
    if (!SEND_KEY_SET.has(key) && SESSION_KEY_SET.has(key)) fail(`${where}: ${key} belongs to the session. Set it in session().`);
  }
  if (!(sent !== null && typeof sent === "object" && "in" in sent)) {
    if (!turn) gate?.outside(label, where);
    return { written };
  }
  if (written.until !== undefined) fail(`${where}: ${TALK_SAYS.until}`);
  if (!gate) fail(`${where}: ${TALK_SAYS.room}`);
  return { written, enter: gate.enter(into, label, where) };
}

/**
 * The room fields of each turn of a send: the room tag of the turn it runs in, the room its grant
 * holds, the note, with its first turn only, the mark, which hears each row's calls but only of a
 * turn that finished, and what the turn's hash takes. A room turn's prompt is sous's words, so its
 * hash takes only what the script wrote for the room. A send with `in` hashes its own prompt with it.
 */
function roomFields(turn: RoomTurn | undefined, entry: RoomEntry | undefined): (text: string) => Record<string, unknown> {
  let note = entry?.note ?? turn?.note;
  const mark = turn?.mark ?? entry?.mark;
  const inRoom = turn?.grant ?? entry?.grant;
  const marked = mark ? { mark: { ended: (result: unknown) => (unfinished(result) || isSilent(result) ? undefined : mark.ended(result)), replayed: mark.replayed, ...(mark.heard ? { heard: mark.heard } : {}) } } : {};
  return (text) => {
    const hashed = entry ? JSON.stringify({ prompt: text, room: entry.hashed }) : turn?.hashed;
    const fields = { ...(turn ? { room: turn.tag } : {}), ...(inRoom ? { inRoom } : {}), ...marked, ...(note === undefined ? {} : { note }), ...(hashed === undefined ? {} : { hashed }) };
    note = undefined;
    return fields;
  };
}

/** The room turn each send of a workflow runs in, and the rooms' gate once room() is made. */
function roomTurns() {
  const turn = new AsyncLocalStorage<RoomTurn>();
  let gate: RoomGate | undefined;
  return {
    current: () => turn.getStore(),
    gate: () => gate,
    /** Runs `fn` as the room turn `given`: each step its sends start records the room, hashes what the script wrote and carries the mark, and its first turn goes with the note. */
    inRoom: <T>(given: RoomTurn, fn: () => T): T => turn.run(given, fn),
    /** Gives the sends the rooms' gate, once room() is made. */
    useRooms: (given: RoomGate) => void (gate = given),
  };
}

/** What a room reads of a handle: its label and the model its turns run on. */
export interface HandleInfo {
  label: string;
  model?: string;
}

/**
 * The model a --set change gives the steps of a session's label. It may change only the model,
 * and only to one on the session's program, so never the session's grant.
 */
function changedModelOf(overrides: SessionDeps["stepOverrides"], label: string, sessionLabel: string, model: unknown): string | undefined {
  const change = overrides?.[label];
  if (!change) return undefined;
  for (const key of Object.keys(change)) {
    if (key !== "model") fail(`--set ${label}.${key}: a turn of session "${sessionLabel}" may change only its model. Set ${key} in session() instead.`);
  }
  if (change.model === undefined) return undefined;
  if (typeof change.model !== "string") fail(`--set ${label}.model takes a model name`);
  if (!sameProgram(change.model, model)) {
    fail(`--set ${label}.model: ${change.model} is on another program than session "${sessionLabel}" (${String(model)}). A session stays on one program.`);
  }
  return change.model;
}

/** The options a handle holds for every turn: its session options without its label, place and can. */
function heldOf(options: Record<string, unknown>): Record<string, unknown> {
  const held: Record<string, unknown> = {};
  for (const key of SESSION_KEYS) if (options[key] !== undefined && key !== "label" && key !== "place" && key !== "can") held[key] = options[key];
  return held;
}

/** One step for runStep: the step's prompt and options, its label, the session a question waits
 *  on, the folder of its check commands, its session key, and the call that sends one turn. */
interface StepRun {
  prompt: string;
  options: Record<string, unknown>;
  label: string;
  /** Names the session a question waits on, or gives that name once a turn has run. */
  joinLabel: string | (() => string);
  cwd: unknown;
  /** The session the turns go on in, whose program closes when the step ends. */
  key: string | undefined;
  turn: (prompt: string, until: Until) => Promise<unknown>;
}

/**
 * Runs one step: its one turn with `until: "turn"`, else the loop's turns until "done". `away`
 * tells the session's watchers that a turn waits for the person. The session's children (turns/
 * children.ts) hold its working report until its queue holds something, hold its done until they
 * finish, and end with the step.
 */
async function runStep(deps: SessionDeps, away: (key: string) => void, step: StepRun): Promise<unknown> {
  const { prompt, options, label, joinLabel, cwd, key, turn } = step;
  const end = key === undefined || !deps.end ? undefined : () => deps.end!(key);
  const hooks = key === undefined ? undefined : deps.children?.of(key);
  const asker = () => (typeof joinLabel === "string" ? joinLabel : joinLabel());
  // A child's parent hears that it asks the person.
  const join = async (message: string) => {
    const answered = hooks?.asked();
    try {
      return await deps.join(message, asker(), hooks?.signals());
    } finally {
      answered?.();
    }
  };
  const maxTurns = options.maxTurns as number | undefined;
  const maxRepairs = options.maxRepairs as number | undefined;
  try {
    if (options.until === "turn") {
      if (options.check !== undefined) fail(`step "${label}": check runs when the agent says done. A step with until "turn" has no check.`);
      const limits: StepUntil = { end: "turn", ...(options.ask === false ? { ask: false } : {}), ...(maxRepairs === undefined ? {} : { maxRepairs, repairsLeft: maxRepairs }), ...(maxTurns === undefined ? {} : { maxTurns, turnsLeft: maxTurns }) };
      const until = Object.keys(limits).length > 1 ? limits : "turn";
      try {
        const goOn = (value: unknown) => continueAfter(value, { away: () => key !== undefined && away(key), join: async (message) => (await end?.(), await join(message)) });
        const ask = (next: string, sent: number, repairsLeft: number | undefined, asked: boolean) => {
          const marked = asked ? { statusQuestion: true as const } : {};
          return turn(next, maxTurns === undefined && repairsLeft === undefined && !asked ? until : { ...limits, ...(maxTurns === undefined ? {} : { turnsLeft: Math.max(0, maxTurns - sent) }), ...(repairsLeft === undefined ? {} : { repairsLeft }), ...marked });
        };
        const value = await untilReported(await turn(prompt, until), { label, maxRepairs, maxTurns }, ask, goOn);
        await hooks?.settled();
        return value;
      } finally {
        await end?.();
      }
    }
    return await runUntilDone(
      prompt,
      {
        label,
        ...(options.check === undefined ? {} : { check: options.check as Check }),
        ...(maxTurns === undefined ? {} : { maxTurns }),
        ...(maxRepairs === undefined ? {} : { maxRepairs }),
        ...(options.ask === undefined ? {} : { ask: options.ask as boolean }),
        ...(typeof cwd === "string" ? { cwd } : {}),
        ...(typeof options.phase === "string" ? { phase: options.phase } : {}),
      },
      { send: turn, command: deps.command, join, ...(end ? { end } : {}), ...(hooks ? { waitQueue: hooks.waitQueue, settled: hooks.settled } : {}) },
    );
  } finally {
    await hooks?.end();
  }
}

/** Counts the sends of each session key from 1. Each send gives the numbers of its next turn. */
function sendCounter(): (key: string) => () => SendTurn {
  const sends = new Map<string, number>();
  return (key) => {
    const send = (sends.get(key) ?? 0) + 1;
    sends.set(key, send);
    let turn = 0;
    return () => ({ send, turn: ++turn });
  };
}

export function createSessions(deps: SessionDeps) {
  const sendOf = sendCounter();
  const changedModel = (label: string, sessionLabel: string, model: unknown) => changedModelOf(deps.stepOverrides, label, sessionLabel, model);
  const labels = new Set<string>();
  /** The labels of this workflow's agent() steps. A handle may not share one, so sous join, which
   *  takes either, never has to guess which session a name means. */
  const stepLabels = new Set<string>();
  /** The handles of this workflow, for describe(). */
  const handles = new WeakMap<object, HandleInfo>();
  /** What watches each session key, for watch(). */
  const watchers = new Map<string, Set<() => void>>();
  /** Tells the watchers of the session `key` that its turn waits for the person. */
  const away = (key: string) => {
    for (const watcher of [...(watchers.get(key) ?? [])]) watcher();
  };
  /** The room whose turn a send runs in, so the step records it, and the turn's note. */
  const rooms = roomTurns();
  const track = deps.track ?? (<F>(fn: F) => fn);
  let agents = 0;
  /** How many agent() calls with place "worktree" each label and prompt had. */
  const occurrences = new Map<string, number>();

  /** Checks a handle's options: only session options, and a label no handle of this workflow has. */
  const checkHandle = (options: Record<string, unknown>, where: string): string => {
    for (const key of Object.keys(options)) {
      if (!SESSION_KEY_SET.has(key)) fail(`${where}: ${key} is not a session option. A session takes ${SESSION_KEYS.join(", ")}. A turn's options go on send().`);
    }
    const label = typeof options.label === "string" ? options.label.trim() : "";
    if (!label) fail(`${where} needs a label`);
    if (labels.has(label)) fail(`${where}: the label "${label}" is in use by another session of this workflow`);
    if (stepLabels.has(label)) fail(`${where}: the label "${label}" is in use by an agent() step of this workflow, so sous join could not tell them apart`);
    if (deps.children && !deps.children.claim(label)) fail(`${where}: the label "${label}" is in use by a helper agent of this run`);
    if (options.cwd !== undefined && typeof options.cwd !== "string") fail(`session "${label}": cwd must be a string`);
    return label;
  };

  /** The `can` of a handle or an agent() step: its own, read with this workflow's handles. */
  const canOf = (value: unknown, where: string): { can?: Can } => {
    const read = readCan(value, (item) => describe(item) !== undefined);
    if ("problem" in read) fail(`${where}: ${read.problem}`);
    return read.can === undefined ? {} : { can: read.can };
  };

  /** Makes a handle. Its label is unique among this workflow's handles. */
  const session = (given?: unknown): SessionHandle => {
    const options = optionsOf(given, "session()");
    const label = checkHandle(options, "session()");
    const place = placeOf(options, `session "${label}"`, deps.places);
    const held = heldOf(options);
    const can = canOf(options.can, `session "${label}"`);
    const changed = changedModel(label, label, held.model);
    labels.add(label);
    const tree = place === undefined ? undefined : deps.places?.open(label);
    const cwd = tree ? cwdIn(tree, options.cwd) : deps.resolveCwd(options.cwd as string | undefined);
    return handle({ label, held, cwdOption: options.cwd, ...(tree ? { tree } : {}), cwd, placed: placeFields(place, tree), ...(changed ? { changed } : {}), first: "fresh", ...can });
  };

  /** A handle on its state. Its first send starts the session, fresh or as a fork. */
  const handle = (state: HandleState): SessionHandle => {
    const { label, held, tree, cwd, placed, changed, can } = state;
    let turns = 0;
    let running = false;

    const send = async (prompt: string, sent?: unknown): Promise<unknown> => {
      const store = rooms.current();
      const { written, enter } = readSend(sent, label, rooms.gate(), store);
      if (running) fail(`session "${label}" runs one turn at a time. Wait for its send() to finish before the next.`);
      checkLoopOptions(written, `session "${label}": send()`);
      const options = enter ? { ...written, until: "turn" } : written;
      if (options.model !== undefined && !sameProgram(options.model, held.model)) {
        fail(`session "${label}": send() asks for ${String(options.model)}, which is on another program than the session's ${String(held.model)}`);
      }
      const turn = engineOptions(options);
      const stepLabel = typeof turn.label === "string" && turn.label.trim() ? turn.label : label;
      const model = (stepLabel === label ? undefined : changedModel(stepLabel, label, held.model)) ?? changed ?? turn.model ?? held.model;
      const step = { ...held, ...turn, label: stepLabel, ...(model === undefined ? {} : { model }) };
      let entry: RoomEntry | undefined;
      let ended = false;
      running = true;
      try {
        // The room counts the send only now, once every check passed.
        entry = enter?.open();
        const fields = roomFields(store, entry);
        const next = sendOf(label);
        const answer = await runStep(deps, away, { prompt, options, label: stepLabel, joinLabel: label, cwd: tree ? cwd : held.cwd, key: label, turn: (text, until) => {
          const start = turns === 0 ? state.first : "kept";
          turns++;
          return deps.agent(text, { ...step, until, session: { key: label, start, ...placed, waits: () => away(label), ...fields(text), ...(can ? { can } : {}), inSend: next() } });
        } });
        ended = true;
        return answer;
      } finally {
        running = false;
        entry?.end(ended);
      }
    };

    /**
     * A handle whose session starts as a copy of this one's. Its options are a session's, over
     * this handle's. Without its own place or cwd it works in this handle's folder. Its label is
     * new, and its model stays on this handle's program.
     */
    const fork = (given?: unknown): SessionHandle => {
      const where = `session "${label}": fork()`;
      const options = optionsOf(given, where);
      const forkLabel = checkHandle(options, where);
      if (options.model !== undefined && !sameProgram(options.model, held.model)) {
        fail(`${where} asks for ${String(options.model)}, which is on another program than the session's ${String(held.model)}. A fork stays on its parent's program.`);
      }
      if (running) fail(`${where}: the session runs a turn. Fork it once its send() finishes, so the fork starts from a finished turn.`);
      const place = placeOf(options, `session "${forkLabel}"`, deps.places);
      const forkHeld = { ...held, ...heldOf(options) };
      const forkCan = canOf(options.can, `session "${forkLabel}"`);
      const forkChanged = changedModel(forkLabel, forkLabel, forkHeld.model);
      if (!deps.fork || turns === 0 || !deps.fork(label, forkLabel)) fail(`${where}: the session has no finished turn yet, so there is nothing to fork`);
      labels.add(forkLabel);
      // With place "worktree", a worktree of its own from the parent's folder. Else the parent's
      // folder, with the fork's own cwd under it when it gives one.
      const ownTree = place === undefined ? undefined : deps.places?.open(forkLabel, undefined, tree?.dir ?? cwd);
      const forkTree = place === undefined ? tree : ownTree;
      const cwdOption = options.cwd ?? state.cwdOption;
      const forkCwd = forkTree ? cwdIn(forkTree, cwdOption) : options.cwd === undefined ? cwd : deps.resolveCwd(options.cwd as string);
      const forkPlaced = place === undefined ? placed : placeFields(place, ownTree);
      return handle({ label: forkLabel, held: forkHeld, cwdOption, ...(forkTree ? { tree: forkTree } : {}), cwd: forkCwd, placed: forkPlaced, ...(forkChanged ? { changed: forkChanged } : {}), first: "fork", ...forkCan });
    };

    const made = Object.freeze({ label, cwd, ...(tree ? { branch: tree.branch } : {}), send: track(send), fork: track(fork) });
    const model = changed ?? held.model;
    handles.set(made, { label, ...(typeof model === "string" ? { model } : {}) });
    return made;
  };

  /** One send on a session no later step uses. It takes a session's options and a turn's. */
  const agent = async (prompt: string, given?: unknown): Promise<unknown> => {
    const written = optionsOf(given, "agent()");
    if (written.session !== undefined) fail("agent() takes no session option. Make a session with session() and send() each turn on it.");
    if ("in" in written) fail(TALK_SAYS.agent);
    const label = typeof written.label === "string" ? written.label : undefined;
    if (label !== undefined && labels.has(label.trim())) {
      fail(`agent(): the label "${label}" is in use by a session of this workflow, so sous join could not tell them apart. Give the step another label.`);
    }
    if (label !== undefined && deps.children && !deps.children.claim(label.trim())) fail(`agent(): the label "${label}" is in use by a helper agent of this run. Give the step another label.`);
    if (label !== undefined) stepLabels.add(label.trim());
    const change = label ? deps.stepOverrides?.[label] : undefined;
    // The label names the step in sous log and sous join, so --set may not change it.
    if (change?.label !== undefined) fail(`--set ${label}.label: a step's label cannot be changed. Change it in the workflow.`);
    if (change?.can !== undefined) fail(`--set ${label}.can: --set never changes a grant. Change can in the workflow.`);
    const options: Record<string, unknown> = change ? { ...written, ...change } : written;
    checkLoopOptions(options, "agent()");
    const place = placeOf(options, "agent()", deps.places);
    const { place: _place, can: writtenCan, ...rest } = options;
    const { can } = canOf(writtenCan, label === undefined ? "agent()" : `agent "${label}"`);
    const step = engineOptions(rest);
    const name = label ?? "agent";
    let tree: Worktree | undefined;
    if (place !== undefined) {
      const same = `${name}\n${prompt}`;
      const occurrence = (occurrences.get(same) ?? 0) + 1;
      occurrences.set(same, occurrence);
      tree = deps.places?.open(name, { prompt, occurrence });
    }
    const placed = placeFields(place, tree);
    // A key no script can name: a session label is trimmed, and this one starts with a space. A
    // one-turn step has one too, for the turn after a person steps in. A one-turn step with a
    // schema keeps its program until it ends, so the status question after a silent turn goes on
    // in the same program. A Codex thread whose command ran no turn, such as /goal alone, has no
    // rollout that a new program could resume.
    const key = ` agent ${++agents}`;
    const once = options.until === "turn" && options.schema === undefined;
    let turns = 0;
    const next = sendOf(key);
    try {
      // An unlabeled step asks as the log names it, such as "agent 3", which the engine picks.
      const asker = label ?? (() => deps.labelOf?.(key) ?? name);
      return await runStep(deps, away, { prompt, options, label: name, joinLabel: asker, cwd: tree ? cwdIn(tree, rest.cwd) : rest.cwd, key, turn: (text, until) => {
        const start = turns++ === 0 ? "fresh" : "kept";
        // The run names an unlabeled step as its first turn starts. The step takes that name, so no
        // child gets it, and fails as a repeated label does when a child has it.
        const named = label === undefined && turns === 1 ? deps.nextLabel?.(typeof step.phase === "string" ? step.phase : undefined) : undefined;
        if (named !== undefined && deps.children && !deps.children.claim(named)) fail(`agent(): the name "${named}" the run gives this step is in use by a helper agent of this run. Give the step a label.`);
        return deps.agent(text, { ...step, until, session: { key, start, ...(once ? { once: true } : {}), ...placed, ...(can ? { can } : {}), inSend: next() } });
      } });
    } finally {
      // The step's worktree ends with the step, unless the run stops or pauses.
      if (tree && !deps.places!.halting()) deps.places!.close(tree, name);
    }
  };

  /** The label and model of a handle this workflow made, else undefined. */
  const describe = (value: unknown): HandleInfo | undefined =>
    value !== null && typeof value === "object" ? handles.get(value) : undefined;

  /** Calls `fn` each time a turn of the session `label` waits for the person. Gives the call that stops it. */
  const watch = (label: string, fn: () => void): (() => void) => {
    const set = watchers.get(label) ?? new Set();
    watchers.set(label, set);
    set.add(fn);
    return () => {
      set.delete(fn);
      if (set.size === 0) watchers.delete(label);
    };
  };

  /** Runs a child's turns as a session of the run: its name for a label, its parent's program,
   *  folder and effort, the line's model, and its loop until it reports done. */
  const launchChild: ChildLauncher = (child) => {
    let turns = 0;
    const next = sendOf(child.key);
    const step = { label: child.name, model: child.model, ...(child.effort ? { effort: child.effort } : {}), ...(child.cwd ? { cwd: child.cwd } : {}) };
    return runStep(deps, away, { prompt: child.prompt, options: {}, label: child.name, joinLabel: child.name, cwd: child.cwd, key: child.key, turn: (text, until) => {
      const start = child.first && turns++ === 0 ? "fresh" : "kept";
      return deps.agent(text, { ...step, until, session: { key: child.key, start, hashed: JSON.stringify({ prompt: text, child: child.name }), inSend: next() } });
    } });
  };
  deps.children?.attach(launchChild);

  return { session, agent, describe, watch, inRoom: rooms.inRoom, useRooms: rooms.useRooms };
}
