// The three tools sous gives a session, report, say and start: their arguments, a call as the
// engine records it, the engine's reply, and what a turn's journal row counts of them. These are
// the contract's types. Nothing here does I/O.
//
// The engine answers every call. A refused call comes back as the tool's error, names what is
// allowed or what did not fit, and never fails the step: the agent can fix it in the same turn.

import type { TOOL_DEFINITIONS, WORDS } from "./words.js";

/**
 * One session of a run, as the engine names it. A label alone can repeat in a run: each nested
 * workflow() call has its own scope, every agent() step with no label is "agent", and labeled ones
 * may repeat. The scope and the key together name one session.
 */
export interface SessionRef {
  /** The engine run the session belongs to: the runId a journal row's `scope` holds. */
  scope: string;
  /** The engine's session key, as turns/session.ts makes it: the label of a session() handle, or the key of an agent() step. */
  key: string;
  /** The label the run's log and the page show. The agents use it in `say` and `start`. */
  label: string;
}

/** A tool's name: "report", "say" or "start". */
export type ToolName = (typeof TOOL_DEFINITIONS)[number]["name"];

/** One tool as sous lists it to MCP in `tools/list`: its name, its description and its input as JSON Schema data. */
export type ToolDefinition = (typeof TOOL_DEFINITIONS)[number];

/**
 * A prompt sous writes itself, byte for byte as `WORDS` has it: the continuation, the status
 * question, "You have new messages." and "The room opens.". sous writes one only when nobody else
 * gave the turn any text, and it never counts in a call's hash.
 */
export type SousPrompt = (typeof WORDS)["continuation" | "statusQuestion" | "newMessages" | "roomOpens"];

/** Where a task stands, as `report` says it. */
export type ReportStatus = "done" | "working" | "question";

/**
 * `report`'s arguments. Every session lists `report`.
 *
 * - `done` runs the step's checks, and the step ends with `result` once they pass. With a step
 *   schema, `result` must fit it, and a misfit is refused with `bad_result` in the same turn. A
 *   room member's `done` means it has nothing more to add and accepts where the room stands.
 * - `working` says, in `message`, what is left. It gets a continuation at once, except in a room
 *   turn, where the room's order decides, and in a session whose children still run, which gets
 *   its next turn when its queue holds something.
 * - `question` waits for the person, with the question in `message`. With `ask: false` it is
 *   refused with `ask_off`.
 *
 * In a session `sous join` opened on a run with no worker, no step runs: `report` is accepted, its
 * reply says that no step runs now, and it changes nothing.
 *
 * The last report of a turn is the one that counts, so an agent may report done and keep working.
 * The decider of a room reports `result: { decision, next }`, where `decision` fits the room's
 * schema or is null, and `next` names who speaks next in a "moderated" room or is null. No other
 * room member's report carries a result.
 */
export interface ReportArgs {
  status: ReportStatus;
  /** Any JSON. */
  result?: unknown;
  message?: string;
}

/**
 * `say`'s arguments. `to` holds labels, or "all", which means the members of the room whose turn
 * this is. The engine resolves each label within the caller's reach, where labels are unique:
 * room members and `can.say` targets are handles of one workflow, and child names are unique in
 * the run. A session lists `say` when it can reach at least one session: inside a room turn the
 * room's members, a parent and its children both ways, and the sessions its `can.say` names.
 * Every label of `to` must be reachable, else the call is refused with `outside_grant`. A label of
 * a session that has ended is refused with `session_ended`. The message waits in each recipient's
 * queue for the start of its next turn.
 */
export interface SayArgs {
  to: string[] | "all";
  text: string;
}

/**
 * `start`'s arguments. A session lists `start` only when its grant has it. `name` becomes the
 * child's label, and a name another session of the run has is refused with `name_taken`, unless a
 * child of that name already has its line under this parent's turn, which gives that child back and
 * launches nothing. `prompt` goes to the child as typed. `model` must be the grant's model when the
 * grant names one. Left out, the child runs on the grant's model, else its parent's.
 */
export interface StartArgs {
  name: string;
  prompt: string;
  model?: string;
}

/** A tool's arguments by its name. */
export interface ToolArgs {
  report: ReportArgs;
  say: SayArgs;
  start: StartArgs;
}

/**
 * Why the engine refused a call. The agent reads the reply's text, and the journal counts each
 * refused call.
 *
 * - `outside_grant`: the session's grant does not allow it, such as a `say` to a session it cannot
 *   reach, or a call to a tool the session does not list. The same word as a refused CLI call.
 * - `bad_arguments`: the arguments do not fit the tool's own input schema.
 * - `bad_result`: a `done` report's `result` does not fit the step's schema, or a room member
 *   other than the decider sent a result.
 * - `ask_off`: a `question` report on a step with `ask: false`.
 * - `no_step`: a `say` when no step runs, as in a session `sous join` opened on a run with no
 *   worker. That session's `report` is accepted with a text that says no step runs now.
 * - `session_ended`: a `say` to a session that has ended.
 * - `subagent`: a `report` or `start` from one of the program's own subagents. The text tells it to
 *   give its result to the agent that started it.
 * - `name_taken`: a `start` with a name another session of the run has.
 * - `limit`: a `start` past the grant's `max` children running at one time, or with a model other
 *   than the one the grant names.
 * - `unknown_tool`: a name that is none of the three tools.
 */
export type RefusalCode =
  | "outside_grant"
  | "bad_arguments"
  | "bad_result"
  | "ask_off"
  | "no_step"
  | "session_ended"
  | "subagent"
  | "name_taken"
  | "limit"
  | "unknown_tool";

/**
 * The engine's reply to a call. An accepted call answers with a short text, and an accepted
 * `start` with the child's name. A refused call is the tool's error, which the endpoint sends as
 * an MCP result with `isError: true` and the text as its content. The text names what is allowed or
 * what did not fit.
 */
export type CallReply = { accepted: true; text: string; name?: string } | { accepted: false; code: RefusalCode; text: string };

/**
 * One call as the engine records it, accepted or refused, in the journal row of the turn it came
 * in. A row's calls keep the order they came in, and replay applies the accepted ones' effects in
 * that order without calling a program.
 */
export interface RecordedCall {
  /** One of the three, or the unknown name a refused call gave. */
  tool: ToolName | (string & {});
  /** The arguments as the call sent them, before any check. */
  args: unknown;
  /** The session the call came from. Its token and path name it. */
  session: SessionRef;
  /** The turn the call came in: the `index` of that turn's journal row, in the session's scope. */
  turn: number;
  /** The program's own id for the call, when it gave one: a tool use id on Claude Code, a call id on Codex. */
  id?: string;
  /** The id of the program's own subagent that made the call, when one did. Its `say` counts as its session's. */
  subagent?: string;
  reply: CallReply;
}

/**
 * How a turn ended, from its last accepted report. A turn with no report is silent, and a silent
 * turn is never read as done.
 */
export type TurnEnd = { status: ReportStatus; result?: unknown; message?: string } | { status: "silent" };

/**
 * What one turn did to get a report, as its journal row counts it. The page shows the counts, so a
 * model that skips the protocol is visible.
 *
 * - `refusedStops`: each stop the stop hook refused in this turn. It refuses once per turn the
 *   program ran, its own turns included.
 * - `statusQuestions`: 1 on the row of a status question. The status question is a turn of its
 *   own, with its own row, sent once at most after a silent turn.
 * - `refusedCalls`: each call the engine refused in this turn.
 *
 * Each count goes on the row of the turn it happened in.
 * `maxRepairs` counts refused stops and status questions. `maxTurns` counts the status question
 * too, as a turn sous sent.
 */
export interface Recoveries {
  refusedStops: number;
  statusQuestions: number;
  refusedCalls: number;
}

/**
 * One of the program's own subagents, as a turn's journal row records it under that turn. The
 * subagents are always allowed, and sous stops one only by stopping its session. A turn is not over
 * while one runs. A turn the program starts by itself when a background subagent finishes belongs
 * to the step that started it.
 */
export interface SubagentRecord {
  /** The program's id for it: the task id on Claude Code, which its hooks call agent_id, and its own thread id on Codex. */
  id: string;
  /** The kind of agent, when the program names one. */
  type?: string;
  /** What it was asked to do, when the program says. */
  description?: string;
  /** How it ended. Absent while it runs, or when the turn's program closed first. */
  ended?: "completed" | "failed" | "stopped";
}

/**
 * The line sous writes for a child before it launches it, under its parent's turn. A `start` whose
 * name already has a line gives that child back and launches nothing, so a parent's turn that a
 * crash cut off, and that runs again, finds its children. The child runs on its parent's program,
 * in its parent's folder, at its parent's effort. Each of its turns gets a journal row with
 * `parent` set to this line's parent and turn.
 */
export interface ChildLine {
  /** The call's `name`: the child's label, unique in the run. */
  name: string;
  /** The session whose `start` made the child. */
  parent: SessionRef;
  /** The `index` of the parent's turn that made the call, in the parent's scope. */
  turn: number;
  /** The call's `prompt`, as typed. */
  prompt: string;
  /** The model the child runs on: the call's, else the grant's, else its parent's. */
  model: string;
}
