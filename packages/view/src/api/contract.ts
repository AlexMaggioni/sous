// What `sous serve` sends the page, and what the page sends back. The server in packages/cli
// imports these types from "@sous-run/view", so a change here fails the server's typecheck until the
// server follows. Types only: this file has no imports and no values.
//
// Every read is a GET under /api that answers JSON. Every write is a POST, except the removal of a
// run, which is a DELETE. A route that takes a project reads it from ?project=<dir>, and uses the
// project `sous serve` started in without one.

// ── Shared ──

/** The status every page shows, each with one icon (DESIGN.md, "Status icons"). "needs" is a
 *  run or step that waits on the person: a question, an approval or a breakpoint. "silent" is a
 *  step call whose turn ended with no report to sous, which is never done. */
export type Status = "queued" | "running" | "done" | "silent" | "paused" | "stopped" | "skipped" | "failed" | "needs";

export type Harness = "claude" | "codex";

export interface Project {
  /** The absolute folder. */
  dir: string;
  /** The folder's own name, such as "orchestrator". */
  name: string;
}

/** A refusal or a failure, as sous gives it: what happened, what to change, and the call to make
 *  instead when there is one. Every non-2xx answer of the API has this body under `error`. */
export interface ApiError {
  code: string;
  message: string;
  change: string;
  call: string | null;
  /** The calls to make instead, in the order to try them, when there is more than one. The first is `call`. */
  next?: NextCall[];
}

/** A call a refusal offers, and what it does. */
export interface NextCall {
  call: string;
  does: string;
}

// ── GET /api/overview: what the shell needs on every page ──

export interface Overview {
  /** The sous home folder, ~/.sous or $SOUS_HOME. */
  home: string;
  /** The project `sous serve` started in: the default for workflows, agents, skills and MCP. */
  project: Project;
  /** Every project sous knows, the one above included, for the "Seen from" menu. */
  projects: Project[];
  service: { running: boolean };
  /** Runs with a question, an approval or a breakpoint waiting, for the rail badge. */
  needsYou: number;
  /** The sous version that serves the page. */
  version: string;
}

// ── GET /api/runs: every run, newest first ──

/** Who started a run. "view" is the person on this page, "cli" the person in a terminal. */
export type RunOrigin = "cli" | "view" | "schedule" | "rerun" | "agent" | "check" | "event";

export interface RunRow {
  id: string;
  workflow: string;
  /** What the run is about: its first input that is a short string, else the workflow name. */
  title: string;
  project: Project;
  status: Status;
  /** The status in words, such as "Running", "Needs you" or "Paused, budget". */
  statusText: string;
  startedAt: string;
  /** Set once the run ended: completed, failed or stopped. */
  endedAt?: string;
  /** When its state last changed. */
  changedAt?: string;
  tokens: number;
  /** In US dollars, when its steps reported a cost. */
  cost?: number;
  durationMs?: number;
  /** Open questions, approvals and breakpoints. */
  waiting: number;
  origin: RunOrigin;
}

// ── GET /api/runs/:id: one run with its steps, questions and graph ──

export interface RunPage extends RunRow {
  cwd: string;
  place: "worktree" | "folder" | "none";
  branch?: string;
  worktree?: string;
  args: Record<string, unknown>;
  model?: string;
  budget?: number;
  /** Why it paused: "budget", "time_limit", "usage_limit", "login", "interrupted", "step_failed"
   *  and others sous may add. */
  pauseReason?: string;
  /** When the service resumes a run paused at a usage limit. */
  resumesAt?: string;
  failure?: { step?: string; message: string };
  /** What the run returned, once it completed. */
  result?: unknown;
  questions: Question[];
  /** Every step call, in the order they started, nested runs' steps included. */
  steps: Step[];
  /** Every room() call, nested runs' included. */
  rooms?: Room[];
  /** The workflows this run started inside itself. */
  nested: NestedRun[];
  /** The graph of the workflow text the run started with. Unset when sous can't read the text. */
  flow?: Flow;
  /** The graphs of the nested workflows, by workflow name, from the texts the run started with. */
  flows: Record<string, Flow>;
  /** Which actions fit the run's state now. */
  can: RunActions;
  rerunOf?: string;
  /** The Claude Code and Codex versions its steps ran on. */
  programs?: Partial<Record<Harness, { version?: string }>>;
  /** The runs that its steps started with `sous run`, oldest first. */
  childRuns?: ChildRun[];
  /** Set on a run a step of another run started: that run, and the label of the session whose step started it, when its record names one. */
  startedBy?: { run: string; session?: string };
}

/** A run that a step of this run started with `sous run`. */
export interface ChildRun {
  id: string;
  workflow: string;
  status: Status;
  /** The status in words, as the run's row has it. */
  statusText: string;
  /** The label of the session whose step started it. Unset when its record names none. */
  startedBy?: string;
}

export interface RunActions {
  stop: boolean;
  pause: boolean;
  resume: boolean;
  /** The workflow changed since the run started, so a resume needs --latest or --same. */
  resumeChoice: boolean;
  rerun: boolean;
  /** A run that ended may be removed from the list and the home. */
  remove: boolean;
}

export interface NestedRun {
  id: string;
  /** The run that started it: the root run or another nested run. */
  parent: string;
  workflow: string;
  /** What the script called it, such as the ticket it builds. */
  label?: string;
  branch?: string;
}

export interface Step {
  /** Unique in the run, stable across reads: "<scope>:<id>". Pages put it in ?step=. */
  key: string;
  label: string;
  /** The name `sous log` gives it, such as "ticket A: implementer". Actions on a step take it. */
  name: string;
  /** The run it ran in: the root run's id or a nested run's. */
  scope: string;
  phase?: string;
  /** Which call of this name, from 1, as `sous step --call` counts them. */
  call: number;
  kind: "agent" | "exec";
  status: Status;
  model?: string;
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
  tokens?: number;
  usage?: Usage;
  error?: string;
  /** The start of its result. */
  preview?: string;
  /** How many tries it took, when more than one. */
  tries?: number;
  /** The room whose turn this step is. */
  room?: RoomTag;
  /** What the call's turn did to get a report, once its call ended. Unset when it took nothing. */
  recoveries?: StepRecoveries;
  /**
   * Set on a turn of a helper another session started with start(): the label of that session, the
   * engine's index of its turn that started the helper, and the key of that turn's call in this
   * run's steps, when the run has it. A helper's own helpers name the helper.
   */
  parent?: { session: string; turn: number; key?: string };
  /**
   * Which send of its session this turn belongs to, from 1, its turn within that send, from 1, and
   * the engine's index of the send's first turn. The scope and first name one send, and the page
   * draws its turns as one node. Unset on an older run.
   */
  inSend?: { send: number; turn: number; first: number };
}

/** What a call's turn did to get a report: each stop sous refused, each status question it sent, and each call to sous it refused. */
export interface StepRecoveries {
  refusedStops: number;
  statusQuestions: number;
  refusedCalls: number;
}

/** Which room a step is a turn of: its name, which room() call of that name, from 1, in its run, and which talk() of the room. */
export interface RoomTag {
  name: string;
  call: number;
  /** Which talk() of the room, from 1. */
  talk?: number;
}

/** One room() call of a run, as it stands: who talks, every message so far, and how it ended. */
export interface Room extends RoomTag {
  /** The run it ran in: the root run's id or a nested run's. */
  scope: string;
  goal: string;
  /** Each member's label, in order. */
  members: string[];
  turns: "together" | "in order" | "moderated";
  hears: "all" | "addressed";
  decider?: string;
  /** The rounds of every talk so far. */
  rounds: number;
  transcript: RoomMessage[];
  /** How its last talk ended, once it has. */
  ended?: RoomEnded;
  /** The decision of its last talk, when the decider gave one. */
  decision?: unknown;
  /** Each talk so far, in order. A turn's tag names its talk by its place here, from 1. */
  talks?: RoomTalk[];
}

/** Why a talk of a room ended. "paused" is a talk that ran the rounds it was given. */
export type RoomEnded = "decided" | "agreed" | "quiet" | "limit" | "paused";

/** One talk() of a room. */
export interface RoomTalk {
  /** The rounds it ran. */
  rounds: number;
  /** How it ended, once it has. */
  ended?: RoomEnded;
  /** Its decision, when the decider gave one. */
  decision?: unknown;
  /** The goal it ran with: the room's goal, or the last goal a talk gave. Absent on a record saved before talks kept it. */
  goal?: string;
}

/** One message of a room. The opening messages have round 0. */
export interface RoomMessage {
  round: number;
  from: string;
  /** A member's label, or "all". */
  to: string;
  text: string;
}

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** US dollars. */
  cost: number;
}

// ── GET /api/runs/:id/step?name=<name>&call=<n>: one step call, whole ──

export interface StepDetail {
  name: string;
  scope: string;
  call: number;
  calls: number;
  kind: "agent" | "exec";
  status: Status;
  model?: string;
  startedAt?: string;
  durationMs?: number;
  tokens?: number;
  /** An agent step's whole prompt. */
  prompt?: string;
  /** A code step's command and the end of what it printed. */
  command?: string;
  output?: string;
  result?: unknown;
  failure?: string;
  /** An agent step's session, once its program opened one: its id, its program, the folder it
   *  works in, and the command that steps into it. A turn of a session() handle names the handle. */
  session?: StepSession;
  /** Everything the step did, oldest first, with secrets hidden. */
  activity: Activity[];
  /** Each call its agent made to sous's tools, accepted or refused, in the order it came, then
   *  each call of a session the person stepped into. Unset when it made none. */
  sousCalls?: SousCall[];
  /** The program's own subagents seen in the call's turn, in the order they started. Unset when it
   *  started none. */
  subagents?: Subagent[];
  /** Each message its turn read at its start, in the order it was delivered. Unset when it read none. */
  deliveries?: Delivery[];
  /** The messages sent to the step's session that no turn read and none can read any more, in the
   *  order the run's store keeps them. None can once the run is over, with no worker and an end
   *  status, and a child's message its parent had not read when the parent's step ended, without a
   *  pause or a stop of the run, never reaches a turn. Only the session's last call has them. Unset
   *  when there are none. */
  unread?: Delivery[];
  /** The messages sent to the step's session that no turn has read yet and a later turn may still
   *  read, in the order the run's store keeps them: each one not under `unread`, whatever the step's
   *  status, since the session's next send may read it. A resumed run shows them here again. Only
   *  the session's last call has them. Unset when there are none. */
  waiting?: Delivery[];
}

/** A message a step call's turn read at its start, from its session's queue. */
export interface Delivery {
  /** Unique in the run. */
  id: string;
  from: Sender;
  /** The text as the sender wrote it, or the line sous writes for a child that failed or asked. */
  text: string;
  /** A child's result, when it reported done. */
  result?: unknown;
}

/** Who sent a message: the person with `sous tell`, another agent's session with `say`, and the
 *  subagent of its program that made the call with its type when a record of the session names
 *  one, or a child session that reported done, failed or asked the person. A session goes by its
 *  label. */
export type Sender = { kind: "person" } | { kind: "agent"; session: string; subagent?: string; subagentType?: string } | { kind: "child"; session: string; event: "done" | "failed" | "asked" };

/** A subagent the agent's program started by itself in a turn. */
export interface Subagent {
  /** The task id on Claude Code, the thread id on Codex. */
  id: string;
  /** Its kind, such as "Explore" or "general-purpose", when the program named one. */
  type?: string;
  /** What it was asked. */
  description?: string;
  /** How it ended. Unset while it runs, or when the turn's program closed before it ended. */
  ended?: "completed" | "failed" | "stopped";
}

/** One call to sous's tools, report, say or start, as the engine recorded it with its reply. */
export interface SousCall {
  /** The tool's name, or the unknown name a refused call gave. */
  tool: string;
  /** The arguments as the call sent them. */
  args: unknown;
  /** The index of the turn the call came in. */
  turn: number;
  accepted: boolean;
  /** Why sous refused it, such as "outside_grant". Set on a refused call. */
  code?: string;
  /** sous's reply. */
  text: string;
  /** Set on a call of a session the person stepped into with `sous join`. */
  joined?: true;
  /** The id of the program's own subagent that made the call. */
  subagent?: string;
  /** Whom a `say` went to, or would have gone to when refused: the labels it named, each once, or
   *  "all", the members of the room whose turn it is. */
  to?: string[] | "all";
}

export interface StepSession {
  id: string;
  /** The program's name, such as Claude Code. */
  program: string;
  folder: string;
  /** The command that steps into the session, such as `sous join r-1 impl`. */
  join: string;
  handle?: string;
}

export interface Activity {
  seq: number;
  at: string;
  kind: "prompt" | "text" | "tool" | "tool-result" | "command" | "output" | "error" | "note";
  text: string;
  /** The tool's name, for a tool entry, such as "Read" or "Bash". */
  tool?: string;
  /** The id of the program's own subagent the line came from. Unset on the step's own lines. */
  subagent?: string;
}

// ── GET /api/questions: every open question, oldest first ──

export interface Question {
  id: string;
  runId: string;
  /** The run that asks: the root run or a nested one. */
  scope: string;
  workflow: string;
  /** The step that asks, for an agent's question. */
  step?: string;
  /** For an agent's question, the step `sous join` takes: the step, after its nested run's name. */
  join?: string;
  prompt: string;
  kind: "confirm" | "input" | "select";
  choices?: string[];
  /** A breakpoint takes approve, stop, or send back with a note. */
  breakpoint: boolean;
  /** A breakpoint's title, and the markdown it shows when it shows some. The prompt packs both,
   *  with a hint for the terminal. */
  title?: string;
  show?: string;
  /** "join" is an agent's question in its turn. The person answers it in the agent's session,
   *  with sous join, so the page's answer box refuses it. */
  answeredBy: "people" | "anyone" | "join";
  askedAt: string;
}

// ── GET /api/requests: an agent's requests to turn a trigger on, oldest first ──

/** An agent asked to turn a trigger on. Only the person does it: in a terminal, or with the
 *  page's button, which calls `argv` as the person. */
export interface TriggerAsk {
  /** The trigger's id, such as fix-1a2b3c4d5e6f7a8b. */
  trigger: string;
  workflow: string;
  /** The workflow's file and its project's folder. */
  file: string;
  project: string;
  /** The source and what it watches, from the workflow's meta.on as the file says now, which is
   *  what Turn on turns on. */
  source: string;
  /** The source's file when sous does not ship it, so the person sees whose code polls. */
  sourceFile?: string;
  watch: Record<string, unknown>;
  /** The kinds of event that start a run: the entry's events, else the source's own. */
  events?: string[];
  /** Whose items start a run: "me", "members", "anyone" or a list of names. */
  from?: string | string[];
  /** The values the entry gives each run's other inputs, when it gives any. */
  inputs?: Record<string, unknown>;
  /** The workflows whose text Turn on approves: this one and each it starts by name. */
  approves?: string[];
  /** How often sous polls the source, when the entry sets it. One minute otherwise. */
  every?: string;
  /** The limits the entry sets, such as maxActive or perDay. Empty when it sets none. */
  limits: Record<string, unknown>;
  /** The agent's program, when it named one. */
  program?: string;
  /** Why the terms are not what the agent asked for: the entry changed in the file, or is gone.
   *  Unset when they are what the agent asked for. */
  changed?: string;
  at: string;
  /** The command the person types in a terminal. Unset when the entry or its source is gone. */
  command?: string;
  /** The same command, as the words of a call to POST /api/call, with the hash of the terms shown
   *  here. Unset when the entry the agent asked for is gone from the file, so Turn on is not offered. */
  argv?: string[];
}

// ── The graph of a workflow's text, for a saved workflow and for a run ──

export interface Flow {
  nodes: FlowNode[];
  /** What the reader could not place, such as a label made at run time. Shown as a quiet note. */
  notes: string[];
}

export type FlowNode = FlowStep | FlowLoop | FlowIf | FlowEnd | FlowParallel | FlowPipeline;

export type StepKind = "agent" | "sh" | "js" | "py" | "run" | "wait" | "ask" | "breakpoint" | "workflow" | "choose" | "room";

interface FlowBase {
  /** Unique in the flow, stable while the text does not change. */
  id: string;
  /** The 1-based line of the text it starts on, for "show in source". */
  line: number;
}

export interface FlowStep extends FlowBase {
  t: "step";
  kind: StepKind;
  /** The literal label, else the title of an ask or a breakpoint, else the kind. */
  label: string;
  /** The literal agentType of an agent step. */
  agent?: string;
  model?: string;
  /** The literal `retries` option. */
  retries?: number;
  /** The saved workflow a workflow() step starts. */
  workflow?: string;
  /** The step a breakpoint runs before it waits for the person. */
  body?: FlowNode[];
  /** A room's members, in order: each one's label, or {source} for one the text makes at run time. */
  members?: string[];
  /** The label was made at run time, so a run's steps can't be matched to it by name. */
  dynamic?: true;
  /** The phase it runs in: its own `phase` option, else the last phase() call before it in the text. */
  phase?: string;
  /** An agent's or a choose's prompt, or a room's goal, as the text writes it, with each expression as {source}. */
  prompt?: string;
  /**
   * A code step's text as the text writes it, with each expression as {source}: the command of
   * sh and waitUntil, the source of js and py, the file of run.
   */
  code?: string;
  /** The name the text keeps its result under, such as "review" in `const review = await agent(...)`. */
  result?: string;
  /**
   * What it reads, in the order the text names them: the result names of earlier steps, the
   * inputs as "args.<name>", and the parameters of the callback it sits in, such as "feedback".
   */
  reads?: string[];
  /** The options the text gives it literally. One the text makes at run time is left out. */
  options?: StepOptions;
}

/** The options of a step that shape what it does, as the text writes them. */
export interface StepOptions {
  timeout?: string;
  effort?: string;
  /** The harness's permission mode. */
  mode?: string;
  skills?: string[];
  mcp?: string[];
  /** The label of the session() or fork() handle a send() runs on. */
  session?: string;
  /** The label of the step whose session it goes on from: the handle's send before it, or for a
   *  fork's first send, the parent's last send before the fork() call. */
  continues?: string;
  /** The room a send with `in` speaks in: its name, "room" for a room with none, or {source} for
   *  one the text makes at run time. */
  room?: string;
  /** When an agent step ends: when the agent reports done, or when its one turn ends. */
  until?: "done" | "turn";
  /** `ask: true`: the agent may stop with a question for the person. */
  asks?: true;
  /** The checks that run when the agent says done: each command as the text writes it, or
   *  "function" for a function. */
  check?: string[];
  /** The most turns sous sends in the step. */
  maxTurns?: number;
  /** The most stops sous refuses for want of a report, status questions included. */
  maxRepairs?: number;
  /** Who may answer an ask(). */
  answeredBy?: "people" | "anyone";
  /** The field names of its schema, when the text writes them. A room's schema is its decision's. */
  schema?: string[];
  allowFail?: true;
  /** The choices of an ask. */
  choices?: string[];
  /** How many times a breakpoint's step can be sent back. */
  max?: number;
  /** How often waitUntil checks. */
  every?: string;
  /** The inputs a workflow() step passes, each as the text writes it. */
  inputs?: Record<string, string>;
  /** Where a workflow() step's run works, or "worktree" for an agent step that works in a worktree of its own. */
  place?: string;
  /** What a choose may pick from. */
  steps?: string[];
  workflows?: string[];
  any?: true;
  /** A room's order of turns. */
  turns?: "together" | "in order" | "moderated";
  /** Which messages a room's members read. */
  hears?: "all" | "addressed";
  /** The label of a room's decider. */
  decider?: string;
  /** The most rounds a room runs. */
  maxRounds?: number;
  /** The rounds a talk() runs before it pauses. */
  rounds?: number;
}

/** A for or a while loop repeats its body. */
export interface FlowLoop extends FlowBase {
  t: "loop";
  loop: "for" | "while";
  /** What a for or a while loop goes over, or its condition, as the text writes it. */
  label?: string;
  /**
   * How many rounds a counted for loop runs, as the text gives them, such as "3" or "args.rounds":
   * the bound of `for (let i = 0; i < N; i++)`, or of `for (let i = 1; i <= N; i++)`.
   */
  limit?: string;
  body: FlowNode[];
}

export interface FlowIf extends FlowBase {
  t: "if";
  /** The condition as the text writes it, such as "!review.ok". */
  cond: string;
  then: FlowNode[];
  else?: FlowNode[];
}

/** A return before the end of the text: the workflow ends here. */
export interface FlowEnd extends FlowBase {
  t: "end";
}

export interface FlowParallel extends FlowBase {
  t: "parallel";
  branches: FlowNode[][];
}

export interface FlowPipeline extends FlowBase {
  t: "pipeline";
  /** The items it runs over, as the text writes them, such as "tickets". */
  over: string;
  /** Each stage's steps, in order. Each item goes through every stage. */
  stages: FlowNode[][];
}

// ── GET /api/workflows: the saved workflows of the project and the home ──

export interface WorkflowRow {
  name: string;
  file: string;
  from: "project" | "home";
  description?: string;
  /** The text changed since the person's last yes. */
  changed: boolean;
  /** Problems the check finds, such as an agent that does not exist. */
  problems: number;
  startedBy: "anyone" | "people";
  lastRun?: { id: string; status: Status; startedAt: string };
}

// ── GET /api/workflows/:name ──

export interface WorkflowPage {
  name: string;
  file: string;
  from: "project" | "home" | "path";
  description?: string;
  inputs: Input[];
  place?: string;
  startedBy: "anyone" | "people";
  /** The cron and its inputs, when the meta has a schedule. */
  schedule?: { cron: string; inputs?: Record<string, unknown> };
  timeout?: string;
  approved: { by: "person" | "agent" | "sous"; at: string; changedSince: boolean; seeded?: true } | null;
  problems: string[];
  notes: string[];
  lastRuns: Array<{ id: string; status: Status; startedAt: string; durationMs?: number; tokens: number }>;
  /** The saved workflows this one starts by name. */
  calls: string[];
  /** The saved workflows that start this one. */
  usedBy: string[];
  /** Saved workflows it starts whose text has no yes yet. */
  waitsOn: string[];
  /** The whole text of the file. */
  source: string;
  flow?: Flow;
}

export interface Input {
  name: string;
  type: "string" | "number" | "boolean" | "json";
  description?: string;
  required: boolean;
  default?: unknown;
  choices?: string[];
}

// ── GET /api/workflows/:name/diff: what changed since the person's yes ──

export interface WorkflowDiff {
  /** True when the person never approved any text of this file. */
  isNew: boolean;
  lines: Array<{ op: " " | "-" | "+"; text: string }>;
  /** Set when the diff was cut at 200 lines. */
  cut?: true;
}

// ── GET /api/agents, GET /api/agents/:name ──

export interface AgentRow {
  name: string;
  description?: string;
  harness: Harness;
  /** Set when it lives in one harness's own folder, so it runs only there. */
  only?: Harness;
  model?: string;
  file: string;
  /** Why a step can't use it as it is. */
  problem?: string;
}

export interface AgentSettings {
  harness: Harness;
  model?: string;
  effort?: string;
  /** Claude Code's permission mode. */
  mode?: string;
  /** "all" when it has no allow list. */
  tools: string[] | "all";
  disallowedTools?: string[];
  skills?: string[];
  mcp?: string[];
}

export interface AgentPage {
  name: string;
  description?: string;
  /** The body of the file, the agent's prompt, in markdown. */
  prompt: string;
  /** The whole file. */
  raw: string;
  file: string;
  from: "rulesync" | Harness;
  scope: "project" | "global";
  /** The harness a step runs it on when the step names none. */
  harness: Harness;
  /** One entry per harness it can run on, the default harness first. */
  settings: AgentSettings[];
  /** Where it works: "worktree" for a worktree of its own. */
  place?: "worktree";
  timeout?: string;
  /** The workflow steps that name it. */
  usedBy: Array<{ workflow: string; step: string }>;
  /** Files with the same name that lose to this one. */
  copies: Array<{ file: string; from: "rulesync" | Harness; scope: "project" | "global" }>;
  problem?: string;
}

// ── GET /api/skills, GET /api/skills/:name ──

export interface SkillRow {
  name: string;
  description?: string;
  /** The harnesses that find it. */
  harnesses: Harness[];
  file: string;
}

export interface SkillPage {
  name: string;
  description?: string;
  /** SKILL.md without its front matter. */
  body: string;
  raw: string;
  file: string;
  /** Where each copy lives, one row per folder that has it. */
  copies: Array<{ harness: Harness | "rulesync"; scope: "project" | "global"; file: string }>;
  /** Harnesses that don't find it. */
  missing: Harness[];
  usedBy: Array<{ kind: "agent" | "step"; name: string; workflow?: string }>;
}

// ── GET /api/mcp, GET /api/mcp/:name ──

export interface McpRow {
  name: string;
  type: "stdio" | "http" | "sse";
  /** The harnesses whose steps can name it. */
  seenBy: Harness[];
  /** Where it is defined, such as ".rulesync/mcp.jsonc" or "~/.claude.json". */
  source: string;
}

export interface McpPage extends McpRow {
  command?: string;
  args?: string[];
  url?: string;
  /** Values that hold a secret are masked, such as "••••3f9a" or "${LINEAR_API_KEY}". */
  env: McpValue[];
  headers: McpValue[];
  /** Every file that defines it, the one that wins first. */
  files: Array<{ file: string; scope: "project" | "global"; harness: Harness | "rulesync" }>;
  usedBy: Array<{ kind: "agent" | "step"; name: string; workflow?: string }>;
  /** The server's entry as the file writes it, with secrets masked. */
  raw: string;
}

export interface McpValue {
  key: string;
  value: string;
  secret: boolean;
  /** Where sous reads it: "secrets.env", "the environment", or nothing for a literal. */
  from?: string;
}

// ── GET /api/settings ──

export interface Settings {
  home: string;
  /** config.json as sous reads it, with its defaults. */
  config: Record<string, unknown>;
  service: { running: boolean; pid?: number };
  accounts: Array<{ program: Harness; name: string; current: boolean }>;
}

// ── POST /api/call: run one sous command as the person, through the page ──

/** The commands the page may call. Each takes the words the command line takes after `sous`,
 *  such as ["answer", "q-1a2b", "yes"]. The server adds --json and records the person, through
 *  the view. */
export type CallCommand = "run" | "rerun" | "resume" | "pause" | "stop" | "answer" | "approve" | "send-back" | "tell" | "workflows" | "trigger";

export interface CallRequest {
  argv: string[];
}

export type CallReply =
  | { ok: true; data: Record<string, unknown>; notes: string[]; next: Array<{ call: string; does: string }> }
  | { ok: false; error: ApiError };

// ── DELETE /api/runs/:id: remove a run that ended from the list and the home ──
// ── POST /api/workflows/:name/trash: move a saved workflow file to the home's trash ──

export interface Removed {
  removed: string;
  /** Where the file went, for a workflow. */
  trash?: string;
}

// ── GET /api/live: server-sent events, one JSON object per `data:` line ──

export type LiveEvent =
  | { type: "hello"; at: string }
  /** Something changed in the home. The page reads again what it shows of it. */
  | { type: "changed"; runs: string[]; questions: boolean; workflows: boolean; catalog: boolean };
