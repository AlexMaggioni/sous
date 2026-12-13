// The one interface the engine runs a step through, on Claude Code or on Codex.

import type { Steer } from "./seam.js";

export type HarnessId = "claude" | "codex";

/** The installed program an adapter found, or why it found none. */
export type Found =
  | {
      path: string;
      source: "variable" | "config" | "path" | "usual folder";
      /** Wrapper scripts passed over on the way. */
      skipped: string[];
      /** Other copies further on, which the adapter does not use. */
      others: string[];
    }
  | { problem: string; skipped: string[] };

/** Where an adapter looks for its program. */
export interface FindOptions {
  /** A path the caller's settings give. It comes after the adapter's own variable. */
  path?: string;
  /** Where the caller's settings set path, such as "claudePath in config.json". The messages name it. */
  setting?: string;
  /** The environment the lookup reads. Default process.env. */
  env?: Record<string, string | undefined>;
  /** Looked at after PATH. Default ~/.local/bin, /opt/homebrew/bin and /usr/local/bin. */
  usualDirs?: string[];
}

/**
 * Who the step runs as. The adapter turns it into its program's variables for that step only.
 * A step without an account keeps the caller's environment as it is.
 */
export interface Account {
  /** The program's own folder. Undefined removes the variable, so the program uses its default. */
  folder?: string;
  /** A Claude Code login token. Undefined removes it. Codex ignores it. */
  token?: string;
  /** The token is one of the caller's named logins, so API keys that win over it are removed. */
  named?: boolean;
}

/** alwaysLoad lists the server's tools to the model from the start, never behind a tool search. Claude Code only. */
export type McpServer =
  | { name: string; type: "stdio"; command: string; args?: string[]; env?: Record<string, string>; alwaysLoad?: boolean }
  | { name: string; type: "http"; url: string; headers?: Record<string, string>; alwaysLoad?: boolean };

/**
 * What a step carries to reach sous's endpoint, the HTTP MCP server named sous that gives the
 * session the tools report, say and start. The adapter adds the server, always loaded, lets its
 * tools and the tool that starts a subagent run whatever the step's tool lists say, and keeps
 * every other server named sous out. It stays unexported until a caller imports it. Name it as
 * NonNullable<Step["protocol"]>.
 */
interface StepProtocol {
  /** The endpoint's address for this session, on 127.0.0.1. */
  url: string;
  /** The session's token. It goes in a bearer header, never in the URL, and never in the step's history. */
  token: string;
  /** sous's lines for the system prompt. They go after Step.instructions, and on Codex in the developer instructions. */
  instructions: string;
  /**
   * The reason the stop hook gives when the turn tries to end with no accepted report call in it.
   * The hook refuses the stop once per turn, and the agent goes on in the same turn. Undefined sets
   * no hook.
   */
  stopHook?: string;
  /**
   * The text a subagent's `report` or `start` gets from the program's hook, which refuses the call
   * before it reaches the endpoint. Undefined sets nothing.
   */
  subagentRefusal?: string;
  /**
   * True when the program turn with this id holds an accepted report and the step's last accepted
   * report is done. Codex asks it as each turn of a goal ends with the goal still active, and pauses
   * the goal when it is true, so the step ends after that turn. Undefined lets a goal run until
   * Codex marks it met.
   */
  reportedDone?: (turnId: string) => boolean;
}

/** An image the prompt carries, as base64. */
export interface Image {
  mimeType: string;
  data: string;
}

export interface Step {
  /** The user message's text, sent as it is. */
  prompt: string;
  /** Another text of the same user message, before the prompt: a text block on Claude Code, a
   *  text input item on Codex. It never joins the prompt's own text. Claude Code reads a slash
   *  command only from the message's last text block, so the prompt goes last. The Claude Code
   *  adapter adds a blank line after the note, since the model gets the blocks with nothing between
   *  them. */
  note?: string;
  images?: Image[];
  cwd: string;
  account?: Account;
  model?: string;
  effort?: string;
  /** Added after the program's own system prompt. */
  instructions?: string;
  /** Tool names, such as Bash, Bash(git *) or mcp__server__tool. */
  tools?: { allow?: string[]; deny?: string[] };
  /** Undefined leaves the program's own default. */
  skills?: string[];
  /** Each one replaces a configured server of the same name, for this step only. */
  mcpServers?: McpServer[];
  /** Claude: a permission mode. Codex: read-only, workspace-write, agent or agent-full-access. */
  mode?: string;
  /** Continue this session instead of starting one. */
  resume?: string;
  /**
   * With resume: start a new session that begins with the resumed session's messages. The resumed
   * session gets nothing new, and the result and the session event name the new session. A turn
   * with fork never runs in the program a turn with hold kept for the resumed session. Without
   * resume the step fails before the program starts.
   */
  fork?: boolean;
  /**
   * Keep the program open after the turn succeeds, so the next turn that resumes the same session
   * runs in it. A failed or stopped turn always closes its program. release() closes a kept one.
   */
  hold?: boolean;
  /**
   * The agent may ask the person through the program's own question tool: AskUserQuestion on
   * Claude Code, item/tool/requestUserInput on Codex. sous refuses the call, records the question
   * and ends the turn, and the result's asked holds the question. Default false: the program's
   * question tool stays off, as on every step before.
   */
  ask?: boolean;
  /** sous's endpoint for this session. Undefined runs the step without the sous tools, as before. */
  protocol?: StepProtocol;
  /**
   * The paths the program's sandbox keeps the step from writing, and the paths it must still let
   * the step write beyond the program's own writable roots, all absolute. denyWrite holds sous's
   * data folders and top-level file patterns, such as /home/.sous/runs or /home/.sous/*.json.
   * allowWrite holds the step's folder, SOUS_HOME/requests and the step's git dirs. Claude
   * Code turns its sandbox on with the shell writable everywhere but denyWrite, and an Edit deny
   * rule for each path. Codex runs under a permission profile with SOUS_HOME read and allowWrite
   * write, and leaves read-only as it is. Undefined runs the step with no sandbox, as before.
   */
  sandbox?: { denyWrite: string[]; allowWrite: string[] };
  /**
   * Variables put in the program's environment over the person's own and the account's, such as
   * the session's SOUS_SESSION_TOKEN. A program kept open runs a later turn only when that turn's
   * env is the same, and a turn with another env starts a new program.
   */
  env?: Record<string, string>;
  signal?: AbortSignal;
}

/** Tokens the step spent. */
export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** input + output + cacheRead + cacheWrite, never a context gauge. */
  total: number;
  costUsd?: number;
}

export interface StepResult {
  sessionId: string;
  model: string;
  /** The last answer text. */
  text: string;
  usage: Usage;
  /** What the adapter could not honor and did not refuse, such as a deny entry Codex has no form for. */
  notes?: string[];
  /**
   * The question the agent asked through the program's own question tool in this turn, with ask
   * on. sous refused the tool and ended the turn. Each question is a line, and a line that starts
   * "Options:" follows a question that offered options.
   */
  asked?: string;
  /**
   * The tool calls the program made in this turn, in the order it made them: the sous tools and
   * any other. tool is the program's own name, such as mcp__sous__report, where the engine's
   * RecordedCall.tool is the short one. A call from one of the program's own subagents names it.
   * error holds the tool's error text when the call failed, so a sous call the engine refused shows
   * it. hook is set when sous's own hook refused the call (Claude Code's PreToolUse, or a Codex
   * approval sous answered), so it never reached the endpoint.
   */
  toolCalls?: Array<{ tool: string; id?: string; args?: unknown; subagent?: string; error?: string; hook?: true }>;
  /**
   * The program's own subagents seen in this turn, in the order they started. id is the task id
   * on Claude Code and the thread id on Codex. ended is absent for one still running when the
   * turn's program closed.
   */
  subagents?: Array<{ id: string; type?: string; description?: string; ended?: "completed" | "failed" | "stopped" }>;
  /**
   * How many stops the stop hook refused: at most one per turn the program ran in this step, so at
   * most 1 + ownTurns + the turns that tells started.
   */
  refusedStops?: number;
  /**
   * How many turns the program started by itself, when a background subagent finished. run()
   * folds them into this result and never reads their frames as the answer to a prompt. An own
   * turn that comes after its step ended lands in a later step of the same kept program, so this
   * count may hold it there.
   */
  ownTurns?: number;
}

/** What `sous join` needs to open a step's session by hand in the program's own full-screen view. It
 * stays unexported until a caller imports it. Name it as Parameters<Harness["joinArgs"]>[0]. */
interface JoinStep {
  sessionId: string;
  cwd: string;
  model?: string;
  effort?: string;
  /** The step's mode, as Step.mode. Undefined passes none, so the program uses its default. */
  mode?: string;
  /** The step's appended system text, as Step.instructions. */
  instructions?: string;
  mcpServers?: McpServer[];
  /**
   * sous's endpoint for the joined session, as Step.protocol. Its report answers that no step
   * runs when the run has no worker. joinArgs passes the token through the env it returns, never
   * on the command line.
   */
  protocol?: StepProtocol;
}

export type Failure =
  | { kind: "usage_limit"; resetAt?: string } // ISO time
  | { kind: "auth" }
  | { kind: "stopped" }
  | { kind: "no_session"; sessionId: string }
  | { kind: "program"; problem: string }
  | { kind: "failed"; retry: boolean };

/** What run() throws. */
export interface HarnessFailure extends Error {
  failure: Failure;
  usage?: Usage;
  sessionId?: string;
  notes?: string[];
  /** The stops the stop hook refused, the subagents seen and the tool calls made in the turn that failed. */
  refusedStops?: number;
  subagents?: StepResult["subagents"];
  toolCalls?: StepResult["toolCalls"];
}

export interface HistoryEntry {
  role: "user" | "assistant" | "tool";
  kind: "text" | "toolCall" | "toolResult" | "error";
  text: string;
  toolName?: string;
  isError?: boolean;
  /** The id of the program's own subagent, when the entry came from one. */
  subagent?: string;
  /** Milliseconds since the epoch. */
  at: number;
}

export interface StepEvents {
  session?(sessionId: string): void;
  model?(model: string): void;
  /** The step's running total. */
  usage?(usage: Usage): void;
  history?(entry: HistoryEntry): void;
  /**
   * The adapter gives a Steer when the turn starts, and undefined when the turn ends. A message
   * goes into the step's history once it is delivered.
   */
  steer?(send: Steer | undefined): void;
  /**
   * The program has the turn's prompt, so a session resumed after the program dies holds it. It
   * comes once per turn, after session.
   */
  delivered?(): void;
  /** One of the program's own subagents started or ended, as the result's subagents records it. */
  subagent?(event: { id: string; type?: string; description?: string; ended?: "completed" | "failed" | "stopped" }): void;
}

export interface Harness {
  readonly id: HarnessId;
  find(): Found;
  /** The program's version, and a problem when this adapter does not support it. */
  version(path?: string): Promise<{ version?: string; problem?: string }>;
  /**
   * The models the program offers. Calls no model. A program that gives no list in limitMs, ten
   * seconds unless the caller says otherwise, is stopped, and the promise rejects, as it does when
   * the list fails.
   */
  models(account?: Account, limitMs?: number): Promise<string[]>;
  /**
   * Runs one turn. A turn that resumes a session whose program a turn with hold kept open runs in
   * that program when its settings fit it. Otherwise the kept program closes, and the turn starts
   * the program again with a resume.
   */
  run(step: Step, events?: StepEvents): Promise<StepResult>;
  /** False when the program drops the note of a turn with this prompt, such as Codex's /compact. True when absent. */
  takesNote?(prompt: string): boolean;
  /**
   * Closes the program a turn with hold kept open for the session, or every kept program when no
   * session is given, and waits until each has exited. After a call with no session, a turn with
   * hold keeps nothing. It never throws.
   */
  release(sessionId?: string): Promise<void>;
  /**
   * The program's arguments to open the session by hand, and what it could not pass. `write` saves
   * a text in a private file of the caller's and gives its path, for a config that holds secrets.
   * env holds the variables the program needs on top of the caller's, such as the endpoint's token.
   */
  joinArgs(join: JoinStep, write: (name: string, text: string) => string): { args: string[]; notes: string[]; env?: Record<string, string> };
  /**
   * The notes on what the person's own config does to a session opened by hand with sous's
   * server, which only the program can read. Codex: a configured MCP server named sous that sets a
   * key sous's does not, which Codex would merge into sous's. env is the env the program opens with.
   */
  joinNotes?(join: JoinStep, env: Record<string, string | undefined>): Promise<string[]>;
  /**
   * The program's login in env, for callers that start no step, such as an account list.
   * variable moves the program's folder, value is what env sets it to, folder is the folder the
   * program uses, and token is a Claude Code login token.
   */
  login(env?: Record<string, string | undefined>): { variable: string; value?: string; folder: string; token?: string };
  /**
   * Where the program looks for skills in env, its settings file when it has one, and mcp, the
   * file where it keeps its MCP servers.
   */
  places(env?: Record<string, string | undefined>): { skills: string; settings?: string; mcp: string };
  /** base with the account's variables set, for the program started outside run(). Default base process.env. */
  env(account: Account | undefined, base?: Record<string, string | undefined>): Record<string, string | undefined>;
}
