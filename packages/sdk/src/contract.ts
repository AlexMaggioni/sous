// The contract of the sous API (design 9.3 and 17): the views the server answers, the events of a
// run, and the body and answer of every call but the catalog's, which catalog.ts holds. It imports
// nothing. The engine, the CLI, the MCP server and the page all take these types from the package's
// entry, and the engine writes the events as they are, since EventView is an event of events.jsonl.

// ── Avatars ─────────────────────────────────────────────────────────────────────────────────────

/** The shape of an agent's avatar. */
export type Shape = "circle" | "square" | "hex" | "blob" | "drop";

/** The color of an agent's avatar, from a small muted palette. */
export type Color = "sage" | "lavender" | "teal" | "rose" | "olive" | "sand" | "slate" | "stone";

/** An agent's avatar, as its file's `avatar: { shape, color }` writes it, or as sous picks it from the agent's name. */
export interface Avatar {
  /** The shape the page draws. */
  shape: Shape;
  /** The shape's color. */
  color: Color;
}

// ── The views (design 17.4) ─────────────────────────────────────────────────────────────────────

/**
 * A run's status as the lists show it: the record's status, or `interrupted` for a run whose record
 * says running and whose worker is dead. A `queued` run waits for a slot of its project or its group.
 */
export type ShownStatus = "queued" | "running" | "waiting" | "blocked" | "done" | "failed" | "stopped" | "interrupted";

/** A run in a list, such as the answer of GET /runs. */
export interface RunRow {
  /** The run's id, such as 20261210-101500-3f9a. */
  id: string;
  /** Where the run is. */
  status: ShownStatus;
  /** What the lists show: the workflow's name and its first input's value, or the prompt's first line. */
  title: string;
  /** The project folder the run started from. */
  project: string;
  /** The workflow's name, for a run of a workflow. A run from a prompt has none. */
  workflow?: string;
  /** When the run started, as an ISO time. */
  createdAt: string;
  /** When the run ended, as an ISO time. A run that has not ended has none. */
  endedAt?: string;
  /** What the run waits for, when it waits for the person. One per open question or approval. */
  waits: Waits[];
  /** The entry paths at work now. */
  at: string[];
  /** The avatar of the first entry at work, when it is an agent step's. */
  avatar?: Avatar;
  /** What the first entry at work does now, as one line, such as "reading src/app.ts", when it is an agent step's. */
  now?: string;
  /** An entry that waits for its program's usage limit to reset, and until when. */
  limit?: { entry: string; until: string };
  /** The first line of the last step's message, once the run is done. A RunView has the whole message. */
  result?: string;
  /** The first line of why the run failed, stopped or is blocked. A RunView has the whole reason. */
  reason?: string;
  /** The run's tags, by key, as its start gave them. A run started with none has none. */
  tags?: Record<string, string>;
}

/** A question or an approval that waits for the person. */
export interface Waits {
  /** A question an agent asked, or an approval step's choice. */
  kind: "question" | "approval";
  /** The entry path of the entry that waits, or the helper's frame path for the approval of a helper's start. */
  entry: string;
  /** The question, or the approval step's text. */
  text: string;
  /** When it began to wait, as an ISO time: the time of the question, or the time the run entered the approval step. */
  since: string;
  /** "sous" for the question sous asks about a step that does not hand off (decision 107). */
  from?: "sous";
  /** The avatar of the agent that asks. An approval step has none. */
  avatar?: Avatar;
  /** The name of the agent that asks, when its step names one, so a card draws its letter from it. */
  agent?: string;
  /** For an approval. */
  exits?: ExitView[];
  /** For an approval: the artifacts shown with it. */
  artifacts?: ArtifactView[];
}

/** A run in full, the answer of GET /runs/<id>. */
export interface RunView extends RunRow {
  /** The folder the run works in: its worktree, or the project folder. */
  folder: string;
  /** Whether the run works in a worktree of its own or in the project folder. */
  place: "worktree" | "folder";
  /** The run's git branch, for a run in a worktree. */
  branch?: string;
  /** For a run started `from` a remote: the remote, and the branch sous fetched, named or the remote's default. */
  from?: { remote: string; branch: string };
  /** The files attached to the run's start, in order: each one's name, its about, and its path in the run's attached folder. */
  attached?: AttachedView[];
  /** The run's inputs, by name. */
  inputs: Record<string, string>;
  /** True when the run was started hands-off, so a question gets no answer from the person. */
  handsOff: boolean;
  /** The root frame, with its steps, their entries and their child frames. */
  frame: FrameView;
  /** The run's events, in order. */
  events: EventView[];
  /** The last step's whole message, for a run that is done. */
  result?: string;
  /** Why the run failed, stopped or is blocked, in full. */
  reason?: string;
  /** Every artifact of the run, in the order the entries saved them. */
  artifacts: ArtifactView[];
  /** The workflow's named results, in the order of its `results` map. Left out when the workflow has none. */
  results?: ResultView[];
  /** Every script that ran, in order, with its outcome. */
  scripts: ScriptView[];
  /** The calls the run's state allows now. */
  can: { tell: boolean; approve: boolean; stop: boolean; resume: boolean; discard: boolean };
}

/** A named result of a run (triggers design 8.5): a name of the workflow's `results`, and the text of the file it names. */
export interface ResultView {
  name: string;
  /** The latest saved file's text, trimmed, at most 1000 characters. Left out while no entry has saved the file. */
  value?: string;
}

/** A file attached to a run's start. */
export interface AttachedView {
  /** Its file name. */
  name: string;
  /** What the file is, as the start said. */
  about?: string;
  /** Its full path: <run>/attached/<name>. */
  path: string;
}

/** What `sous wait --json` and `sous run --wait --json` print, taken from the RunView. */
export type WaitResult = Pick<RunView, "id" | "status" | "result" | "reason" | "waits" | "artifacts" | "scripts">;

/** A frame: a workflow running its steps. The root frame is the run's workflow. */
export interface FrameView {
  /** "" for the root. */
  path: string;
  /** The root frame, a workflow step's nested workflow, a parallel step's branch, or a helper. */
  kind: "root" | "workflow" | "branch" | "helper";
  /** The name of the workflow the frame runs. */
  workflow: string;
  /** True once the frame reached `done` or was stopped. */
  ended: boolean;
  /** A helper's: why its starter started it, as start's `why` gave it. */
  why?: string;
  /** The frame's steps, in the file's order. */
  steps: StepView[];
}

/** A step of a frame, with its entries. */
export interface StepView {
  /** The step's id. */
  id: string;
  /** The step's kind. */
  kind: "agent" | "approval" | "script" | "workflow" | "parallel";
  /** The agent's name, for an agent step that has one. */
  agent?: string;
  /** The agent's avatar, for an agent step. */
  avatar?: Avatar;
  /** The program the step runs on, for an agent step. */
  harness?: "claude" | "codex";
  /** The session's model, when the step's settings name one. */
  model?: string;
  /** The session's reasoning effort, when the step's settings name one. */
  effort?: string;
  /** The step's exits, each with how many times the run took it. */
  exits: ExitView[];
  /** The cap on the step's entries in its frame. Left out, there is none. */
  maxEntries?: number;
  /** The state of the step's last entry, or `idle` for a step with none. */
  state: "idle" | "running" | "waiting" | "blocked" | "done" | "failed" | "stopped";
  /** The step's entries, the first first. */
  entries: EntryView[];
}

/** An exit of a step. */
export interface ExitView {
  /** How the exit is picked. */
  name: string;
  /** The step id it goes to, or "done". */
  to: string;
  /** The exit's `when`, prose for whoever picks. */
  when?: string;
  /** How many times the run took it. */
  taken: number;
}

/** One entry of a step: one time the run entered it. */
export interface EntryView {
  /** The entry path. */
  path: string;
  /** The entry's number in its step, from 1. */
  entry: number;
  /** Where the entry is. */
  state: "running" | "waiting" | "blocked" | "done" | "stopped" | "failed";
  /** When the entry started, as an ISO time. */
  startedAt: string;
  /** When the entry ended, as an ISO time. */
  endedAt?: string;
  /** The entry path of the entry that handed off to this one. The first entry of a frame has none. */
  from?: string;
  /** The name of the exit this entry took, once it ended. */
  exit?: string;
  /** The handoff message, or a script's last output. */
  message?: string;
  /** The program's session id, for an agent step. */
  sessionId?: string;
  /** How many turns the session took in this entry. */
  turns: number;
  /** What the agent does now, for a running entry, as one line. */
  now?: string;
  /** The files the entry saved. */
  artifacts: ArtifactView[];
  /** The scripts that ran for the entry. */
  scripts: ScriptView[];
  /** The child frames: one for a workflow step, one per branch, and the helpers. */
  frames: FrameView[];
}

/** A file an entry saved. */
export interface ArtifactView {
  /** The entry path of the entry that saved it. */
  entry: string;
  /** The file's name, as the step declares it. */
  file: string;
  /** Where the file is, in the run's folder. */
  path: string;
  /** The file's size in bytes. */
  bytes: number;
  /** When the entry handed it over, as an ISO time. */
  at: string;
}

/** A script that ran, with its outcome. */
export interface ScriptView {
  /** The entry path of the entry it ran for. A setup or teardown script, which belongs to no entry, has "". */
  entry: string;
  /** A handoff script, a script step, or the project's setup or teardown. */
  phase: "handoff" | "step" | "setup" | "teardown";
  /** The script's path from the project folder, or the command line for bash. */
  command: string;
  /** Its exit code. */
  code: number;
  /** How long it ran, in milliseconds. */
  ms: number;
  /** True when the agent changed the script file in its folder. sous ran its copy all the same. */
  changed?: true;
  /** For a script step that exited 0: a sentence per output that failed the checks of 7.4. */
  problems?: string[];
}

// ── The events (design 17.3) ────────────────────────────────────────────────────────────────────

/** What every event has. */
export interface EventBase {
  /** The event's number in the run, from 1. */
  seq: number;
  /** When it happened, as an ISO time. */
  at: string;
  /** The path of the frame it happened in, "" for the root. */
  frame: string;
}

/** The run entered a step. */
export interface EnteredEvent extends EventBase {
  /** What happened. */
  kind: "entered";
  /** The new entry's path. */
  entry: string;
  /** The step's id. */
  step: string;
  /** The step's kind. */
  stepKind: "agent" | "approval" | "script" | "workflow" | "parallel";
  /** The entry it came from. The first entry of a frame has none. */
  from?: string;
  /** The exit taken to get here. The first entry of a frame has none. */
  exit?: string;
}

/** An entry handed off, and sous accepted it. */
export interface HandoffEvent extends EventBase {
  /** What happened. */
  kind: "handoff";
  /** The entry that handed off. */
  entry: string;
  /** The exit it took. */
  exit: string;
  /** The step id the exit goes to, or "done". */
  to: string;
  /** The handoff message. */
  message: string;
  /** The names of the files the entry saved. */
  artifacts: string[];
}

/** sous refused an entry's handoff, and the agent goes on in the same turn. */
export interface RefusedEvent extends EventBase {
  /** What happened. */
  kind: "refused";
  /** The entry whose handoff was refused. */
  entry: string;
  /** An exit that is not the step's, a missing output, an output against its schema, or a handoff script that failed. */
  why: "exit" | "outputs" | "schema" | "script";
  /** What the agent was told. */
  text: string;
}

/** A script ran. */
export interface ScriptEvent extends EventBase {
  /** What happened. */
  kind: "script";
  /** The entry it ran for. A setup or teardown script has none. */
  entry?: string;
  /** A handoff script, a script step, or the project's setup or teardown. */
  phase: "handoff" | "step" | "setup" | "teardown";
  /** The script's path from the project folder, or the command line for bash. */
  command: string;
  /** Its exit code. */
  code: number;
  /** How long it ran, in milliseconds. */
  ms: number;
  /** True when the agent changed the script file in its folder. */
  changed?: true;
  /** For a script step that exited 0: a sentence per output that failed the checks of 7.4. */
  problems?: string[];
}

/** An agent asked a question, or sous asks the person about an entry (decision 107). */
export interface QuestionEvent extends EventBase {
  /** What happened. */
  kind: "question";
  /** The entry that asks. */
  entry: string;
  /** The question. */
  text: string;
  /** Who it went to: the person, the overseer, a helper's starter, or nobody in a hands-off run. */
  to: "person" | "overseer" | "starter" | "nobody";
  /** "sous" for the question sous asks about a step that does not hand off (decision 107). */
  from?: "sous";
}

/** A question got its answer. */
export interface AnswerEvent extends EventBase {
  /** What happened. */
  kind: "answer";
  /** The entry that asked. */
  entry: string;
  /** The answer. */
  text: string;
  /** "person", "overseer", or the entry path of the agent that answered: a helper's starter, or an agent's own tell (decision 105). */
  by: string;
}

/** The run waits for the person's approval. */
export interface ApprovalEvent extends EventBase {
  /** What happened. */
  kind: "approval";
  /** The approval step's entry, or the entry that asked to start a helper. */
  entry: string;
  /** What the person reads. */
  text: string;
  /** The names of the exits the person picks from. */
  exits: string[];
  /** The artifact references shown with it, as written: "<step>/<file>". */
  inputs: string[];
  /** The helper's frame path, such as "implement.1/~scout", for a helper's start under `helpers: ask` (decision 116). The person approves with it. */
  helper?: string;
}

/** The person picked an exit of an approval. */
export interface ApprovedEvent extends EventBase {
  /** What happened. */
  kind: "approved";
  /** The entry of the approval: the approval step's entry, or the entry that asked to start a helper. */
  entry: string;
  /** The helper's frame path, for the approval of a helper's start (decision 116). */
  helper?: string;
  /** The exit picked. */
  exit: string;
  /** The person's note, when they wrote one. */
  note?: string;
}

/** A message for an entry at work: a steer of its turn. */
export interface TellEvent extends EventBase {
  /** What happened. */
  kind: "tell";
  /** The entry it is for. */
  entry: string;
  /** The message. */
  text: string;
  /** The entry path of the agent whose own `sous tell` wrote it. The person's has none. */
  by?: string;
}

/** A helper started, ended, was stopped, or was refused. */
export interface HelperEvent extends EventBase {
  /** What happened. */
  kind: "helper";
  /** The entry that started it. */
  entry: string;
  /** The helper's name. */
  name: string;
  /** What happened to it. */
  what: "started" | "ended" | "stopped" | "refused";
  /** The starter's reason for a start, or the reason a start was refused. */
  why?: string;
}

/** The run is blocked at an entry. */
export interface BlockedEvent extends EventBase {
  /** What happened. */
  kind: "blocked";
  /** The entry where it is blocked. */
  entry: string;
  /** Why, such as "The step implement was entered 3 times, its cap." */
  reason: string;
}

/** The run's status changed. */
export interface StatusEvent extends EventBase {
  /** What happened. */
  kind: "status";
  /** The new status. */
  status: "queued" | "running" | "waiting" | "blocked" | "done" | "failed" | "stopped";
  /** Why the run failed, stopped or is blocked. */
  reason?: string;
}

/** What sous itself says, such as a script copied from the project folder. */
export interface NoteEvent extends EventBase {
  /** What happened. */
  kind: "note";
  /** The note. */
  text: string;
}

/** An event of a run, as events.jsonl holds it and the API answers it. */
export type EventView =
  | EnteredEvent
  | HandoffEvent
  | RefusedEvent
  | ScriptEvent
  | QuestionEvent
  | AnswerEvent
  | ApprovalEvent
  | ApprovedEvent
  | TellEvent
  | HelperEvent
  | BlockedEvent
  | StatusEvent
  | NoteEvent;

// ── The calls (design 9.3) ──────────────────────────────────────────────────────────────────────

/** The answer of a call that fails, with status 400, 401, 403, 404, 409 or 415. */
export interface ApiError {
  /** What went wrong, as one sentence. */
  error: string;
}

/** The answer of a call that changes a run and has nothing more to say: POST tell, approve, stop and resume, DELETE hold, and POST open. */
export type Empty = Record<string, never>;

/** The answer of DELETE /runs/<id>, which discards a run (decision 104). */
export interface Discarded {
  /** The lines sous adds to the reply, such as a teardown that failed. Most often none. */
  notes: string[];
}

/** The answer of GET /health. */
export interface Health {
  /** Always "sous", so a client knows it reached a sous server. */
  name: "sous";
  /** The server's version. */
  version: string;
  /** The home the server works on. */
  home: string;
  /** The server's process id. */
  pid: number;
  /** The person's home folder, which the page shows as `~`. */
  userHome: string;
}

/** The query of GET /runs. Its answer is RunRow[], newest first. */
export interface RunsQuery {
  /** Only the runs of this project folder. */
  project?: string;
  /** Only the runs with this status. */
  status?: ShownStatus;
  /** Only the runs with every one of these tags. The client sends each as tag=<key>=<value>. */
  tags?: Record<string, string>;
}

/** What every start takes. */
export interface StartBase {
  /** The project folder. */
  project: string;
  /** Settings for this run, each as `--set` writes it: "[<step>.]<key>=<value>". */
  set?: string[];
  /** A worktree of the run's own, or the project folder. Left out, the workflow's `place` decides. */
  place?: "worktree" | "folder";
  /** True makes each question reply that nobody is available. */
  handsOff?: boolean;
  /** The agent whose session answers the questions, by name. */
  overseer?: string;
  /** A file of variables for the scripts, as `--env-file` names it. */
  envFile?: string;
  /**
   * Starts the run's worktree from a remote's branch, not the project's last commit: the branch
   * named, or the remote's default branch. sous fetches it before it makes the run, and its scripts
   * come from that commit. It refuses `place: folder`.
   */
  from?: { remote: string; branch?: string };
  /** Files for the run, written to <run>/attached/<name>. A name is a plain file name. The first entry's note lists them. */
  files?: Array<{ name: string; text: string; about?: string }>;
  /** Text tags of the run, which GET /runs?tag=<key>=<value> filters on. */
  tags?: Record<string, string>;
  /** The run's title. Left out, the workflow's name and its first input, or the prompt's first line. */
  title?: string;
  /**
   * A group the run is in beside its project, such as the runs of one schedule. `name` does not
   * start with project:, and `cap` is how many of the group's runs may work at once, a whole number
   * of at least 1. The latest start that names a group sets its cap.
   */
  group?: { name: string; cap: number };
}

/** A start of a workflow. */
export interface WorkflowStart extends StartBase {
  /** The workflow's name, or the path of its file. */
  workflow: string;
  /** The run's inputs, by name, each as text. */
  inputs?: Record<string, string>;
}

/** A start from a prompt: a plan of one agent step with the id `main`. */
export interface PromptStart extends StartBase {
  /** The prompt. */
  prompt: string;
  /** The agent that runs it, by name. Left out, a plain session. */
  agent?: string;
}

/** The body of POST /runs: a workflow with its inputs, or a prompt with an optional agent. Its answer is Started. */
export type StartRequest = WorkflowStart | PromptStart;

/** The answer of POST /runs. */
export interface Started {
  /** The new run's id. */
  id: string;
  /** Set when the run waits for a slot: how many queued runs of its project or its group are ahead of it. */
  queued?: { ahead: number };
}

/** The query of GET /runs/<id>/events. Its answer is EventView[]. */
export interface EventsQuery {
  /** Only the events after this seq. Left out, every event. */
  after?: number;
}

/** The body of POST /runs/<id>/tell. Its answer is Empty. */
export interface TellRequest {
  /** The answer to a question, or a message that steers a turn. */
  text: string;
  /** The entry path it is for. Needed when several entries are at work or ask. */
  entry?: string;
  /**
   * The entry path of the agent that sends it, from SOUS_ENTRY, for an agent's own `sous tell`.
   * The tell or answer event records it (decision 105). The person's tell has none.
   */
  by?: string;
}

/** The body of POST /runs/<id>/approve. Its answer is Empty. */
export interface ApproveRequest {
  /** The approval's entry path. Needed when several approvals wait. */
  entry?: string;
  /** The exit to take. Left out, the first one. */
  exit?: string;
  /** A note for the step the exit goes to. */
  note?: string;
}

/** The body of POST /runs/<id>/resume. Its answer is Empty. POST /runs/<id>/stop takes an empty body. */
export interface ResumeRequest {
  /** Settings for the rest of the run, each as `--set` writes it: "[<step>.]<key>=<value>". */
  set?: string[];
}

/** The query of GET /runs/<id>/transcript. Its answer is TranscriptLine[]. */
export interface TranscriptQuery {
  /** The entry path. */
  entry: string;
  /** How many lines the caller has. The answer holds the lines after them. Left out, every line. */
  after?: number;
}

/** A line of an entry's transcript, as the harness package's HistoryEntry gives it. */
export interface TranscriptLine {
  /** Who it comes from. */
  role: "user" | "assistant" | "tool";
  /** What it is. */
  kind: "text" | "toolCall" | "toolResult" | "error";
  /** Its text: what was said, a tool call's input, or a tool's result. */
  text: string;
  /** The tool's name, for a tool call or its result. */
  toolName?: string;
  /** True for a tool's result that is an error. */
  isError?: boolean;
  /** The id of the program's own subagent, when the line came from one. */
  subagent?: string;
  /** When, in milliseconds since the epoch. */
  at: number;
}

/** The query of GET /runs/<id>/artifact. Its answer is the file itself, with its content type. GET /runs/<id>/artifacts answers ArtifactView[]. */
export interface ArtifactQuery {
  /** The entry path that saved the file. */
  entry: string;
  /** The file's name. */
  file: string;
}

/** The query of GET /runs/<id>/join. Its answer is Join. */
export interface JoinQuery {
  /** The entry path. Needed when several entries have a session. */
  entry?: string;
}

/** What opens an entry's session in a terminal. */
export interface Join {
  /** The entry path the session belongs to. */
  entry: string;
  /** The program to start. */
  program: string;
  /** Its arguments. */
  args: string[];
  /** The variables to add to the person's environment. */
  env: Record<string, string>;
  /** The folder to start it in. */
  folder: string;
  /** What the program could not be given, such as an effort it does not take, for the person to read (decision 104). */
  notes: string[];
}

/** The body of POST /runs/<id>/hold, which marks an entry's session as held by a process. Its answer is a HoldAnswer. */
export interface HoldRequest {
  /** The entry path. */
  entry: string;
  /** The process that holds the session. */
  pid: number;
}

/**
 * The answer of POST /runs/<id>/hold. The server waits up to 60 s for the worker to give the hold,
 * well under the 300 s that httpFetch, the fetch of the cli and `sous mcp`, waits for an answer by
 * default. When the hold is not given by then, given is false, the hold stays marked, and the
 * caller asks again with the same pid.
 */
export interface HoldAnswer {
  /** True once no program of the worker has the session open, so the caller may open it. */
  given: boolean;
}

/** The body of DELETE /runs/<id>/hold, which lets go of an entry's session. Its answer is Empty. */
export interface ReleaseRequest {
  /** The entry path. */
  entry: string;
}

/** The body of POST /runs/<id>/open, which opens `sous join` for an entry in a terminal app (decision 83). Its answer is Empty. */
export interface OpenRequest {
  /** The entry path. */
  entry: string;
  /** The id of a terminal app of GET /join-apps. The server refuses any other. */
  app: string;
}

/** A terminal app the page's Join can open. */
export interface JoinApp {
  /** The id that POST /runs/<id>/open takes as `app`. */
  id: "paradev" | "terminal" | "iterm" | "ghostty";
  /** The app's name, as the page shows it. */
  name: string;
}

/** The answer of GET /join-apps: the terminal apps sous can open on this machine, in the order the page lists them. */
export interface JoinApps {
  apps: JoinApp[];
}

/** A check of a workflow or an agent by its name. */
export interface CheckByName {
  /** The project folder. */
  project: string;
  /** The workflow's or the agent's name. */
  name: string;
}

/** A check of a workflow or an agent file by its path. */
export interface CheckByPath {
  /** The project folder. */
  project: string;
  /** The file's path. */
  path: string;
}

/** The body of POST /check. Its answer is CheckResult. */
export type CheckRequest = CheckByName | CheckByPath;

/** The answer of POST /check. */
export interface CheckResult {
  /** Each problem, as one sentence. With any, the file does not run. */
  problems: string[];
  /** Each warning, as one sentence. */
  warnings: string[];
}

/** The answer of GET /doctor (design 11.2). */
export interface Doctor {
  /** False when a check's state is `failed`. `sous doctor` then exits 1. */
  ok: boolean;
  /** Each check, in the order `sous doctor` prints them. */
  checks: DoctorCheck[];
}

/** One check of the doctor. */
export interface DoctorCheck {
  /** What it checks, such as "Claude Code". */
  name: string;
  /** `ok`, `failed`, or `skipped` for a missing program while the other one passes. */
  state: "ok" | "failed" | "skipped";
  /** "ok", or the problem with what to do. */
  text: string;
}

/** The body of POST /init. Its answer is InitResult. */
export interface InitRequest {
  /** The project folder. */
  project: string;
}

/** The answer of POST /init. */
export interface InitResult {
  /** The files written, as paths from the project folder. init never overwrites a file, so one that was there already is not listed. */
  files: string[];
}

/** A project the runs come from. GET /projects answers Project[]. */
export interface Project {
  /** The folder's name. */
  name: string;
  /** The folder. */
  dir: string;
  /** Set when the folder no longer exists, so its catalog would answer 404 (decision 112). */
  gone?: true;
}

/** The body of POST /notifications, a desktop notification (triggers design 8.7). Its answer is NotificationSent. */
export interface NotificationRequest {
  title: string;
  text: string;
}

/** The answer of POST /notifications. */
export interface NotificationSent {
  /** False when the `notifications` setting of config.json is off, so nothing was sent. */
  sent: boolean;
}
