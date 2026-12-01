// What one agent step is given and what it returns: the step request, AgentResult and usage.
import type { Static, TSchema } from "typebox";
import type { Account } from "@sous-run/harnesses";
import type { AgentHistoryEntry } from "./agent-history.js";
import type { McpServerConfig } from "./mcp-config.js";
import type { StepRoute } from "./agent-runner.js";
import type { AgentSessionRef } from "../workflow-result.js";
import type { CallReply, RecordedCall, Recoveries, ReportArgs, SayArgs, SessionRef, SubagentRecord } from "../protocol/calls.js";
import type { Can } from "../protocol/grants.js";
import type { Delivery } from "../protocol/queue.js";

/** Real token/cost usage for ONE subagent run. Delivered OUT-OF-BAND via
 *  EngineFields.onUsage — NEVER via run()'s return value. Fires on BOTH the success
 *  AND error paths (agent.ts:441-455) so partial usage is never lost. `total === 0`
 *  is the "provider reported nothing" sentinel -> the engine falls back to a chars/4
 *  estimate (workflow.ts:444). onUsage may never fire at all, so every consumer
 *  tolerates usage === undefined. The steps module fills it from the harness's usage.
 *  Codex reports no dollar cost, so its cost is 0. */
export interface AgentUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  cost: number;
}

export type ContinuationSkipReason =
  // engine-side gates — candidate existed at the index but a gate rejected it, no reattach
  // attempted:
  | "hash-mismatch" // recorded hash !== the live call's hash at this index (script changed)
  | "inputs-mismatch" // recorded inputsHash !== the live call's inputsHash, or either is absent
  | "worktree-isolated" // old saves only: a worktree step's session now goes on in its own folder
  | "cwd-mismatch" // recorded cwd !== the call's resolved cwd
  | "cwd-missing" // the call's resolved cwd does not exist on disk
  // runner-side gates — reattach attempted and abandoned before the continuation turn:
  | "backend-mismatch" // recorded backendId or effective poolKey !== the resolved backend
  | "capability-missing" // the current connection advertises neither session/resume nor session/load
  | "reattach-failed" // load/resume rejected, session gone, or a spawn/auth error at reopen
  // engine-synthesized — the runner ignored continueFromSession and reported no continuation
  // provenance:
  | "runner-declined";

/** The outcome of a resume-only session continuation attempt. */
export type ContinuationAttempt =
  | { reattached: true; method: "resume" | "load" }
  | { reattached: false; reason: ContinuationSkipReason };

/** Out-of-band result provenance a wrapping/caching AgentRunner MAY report for the
 *  current attempt: whether the result it returns was produced live or replayed
 *  from a recording. Generic — any memoizing or record/replay wrapper can report it;
 *  the engine never fabricates a value; absence means an ordinary live call. */
export type AgentResultProvenance =
  | {
      source: "live";
      overrideModel?: string;
      continuation?: ContinuationAttempt;
      /** false when the turn sent its program nothing, since a person's report in the session they
       *  stepped into gave its value. The step's record then holds no prompt. */
      sent?: false;
    }
  | {
      source: "replay";
      recordedRunId?: string;
      recordedIndex?: number;
      hashMatched?: boolean;
      /** false when the replayed row sent its program nothing, as the live one did. */
      sent?: false;
    };

export interface PromptImage {
  readonly data: string;
  readonly mimeType: string;
  readonly uri?: string;
}

/**
 * The fields the engine sets on every agent call. A runner gets them in the step request, and a
 * test's or the dry run's runner gets them again once the steps module has planned the step.
 * Inputs go in (prompt, schema, images, cwd, signal, instructions). Reports come back through the
 * on* callbacks, never through the return value. `mcpServers`, `runId` and the session hand-off
 * fields wire the call, so none enters the resume identity hash (hashAgentCall). A kept turn's
 * hash holds the hash of its session's turn before it instead. The call identity context (`callIndex`, `callHash`,
 * `callPath`, `callInputsHash`) is scoped to one engine call and does not enter the resume
 * identity hash.
 */
export interface EngineFields<S extends TSchema | undefined = TSchema | undefined> {
  /** Human label for logs/telemetry. NOT part of the resume identity hash. */
  label?: string;
  /** typebox schema. Present => result is Static<schema>; absent => result is text.
   *  KEPT as typebox: it is JSON.stringify'd into the resume hash (hashAgentCall), so its exact
   *  serialization is part of journal identity. The agent gets it in its turn's note, and its
   *  report's result must fit it. Never mutate the hashed value. */
  schema?: S;
  /** Set when the step runs until the agent says done. Each turn's report then gives the status
   *  object, and the steps module returns that object. */
  untilDone?: true;
  /** False keeps the agent from asking the person: no "question" status, and the program's own
   *  question tool stays off. Otherwise a turn whose agent calls that tool ends as a question.
   *  The engine hashes it. */
  ask?: false;
  /** The step's limits on the turns the steps module sends. `maxRepairs` caps the refused stops
   *  and status questions, with no cap when unset. `turnsLeft` is how many turns the step's
   *  maxTurns leaves for this call, and reaching it fails the step with STEP_LIMIT. `repairsLeft`
   *  is how many refused stops the step's maxRepairs leaves for this call: at 0 the call's program
   *  gets no stop hook. A call of a step with until "turn" whose refused stops go past it fails the
   *  step with NO_REPORT. NOT hashed. */
  limits?: StepLimits;
  /** Set on the turn the step sends as its status question, so its row counts one. NOT hashed. */
  statusQuestion?: true;
  /** The step's system text: its agent's prompt and its label. The engine builds it, the same for
   *  every turn of one session. NOT hashed. */
  instructions?: string;
  /** Engine-owned cancellation. The steps module joins it with the step's time limit and
   *  passes the result to the harness, which stops the step when it fires. */
  signal?: AbortSignal;
  /** The harness mode. Claude Code: a permission mode. Codex: read-only, workspace-write,
   *  agent or agent-full-access. When omitted, Claude Code uses `auto` where the model
   *  offers it, and Codex uses `agent`. A mode the harness lacks leaves its default and adds
   *  a note. */
  mode?: string;
  /** Working directory, such as the worktree of the step's session. ABSOLUTE. The harness runs the step there. NOT hashed. */
  cwd?: string;
  /** Real usage for one runner attempt. A runner MAY invoke this multiple times within
   *  an attempt; every report is a CUMULATIVE snapshot for that attempt, and the last
   *  report received before the attempt settles wins. Fires on success AND error. May
   *  never fire. */
  onUsage?: (usage: AgentUsage) => void;
  /** Called once when the turn waits because a person holds its session. NOT hashed. */
  onWait?: () => void;
  /** The turn's own note: sous's words for this turn, such as a room's rules and messages. The
   *  harness sends it apart from the prompt, before it, and only with the first turn of the call.
   *  Scripts do not set it. NOT hashed. */
  note?: string;
  /** Called with the note the turn is sent with, its own and the resume's joined, when it has one.
   *  NOT hashed. */
  onNote?: (note: string) => void;
  /** Adds to the turn's journal row what its sous tool calls, recoveries and subagents were. Each
   *  call merges its fields over the ones before. NOT hashed. */
  onRecord?: (patch: RowRecord) => void;
  /** Out-of-band result provenance for the current attempt. The last report received
   *  before the attempt settles wins; late reports are dropped by the engine. */
  onResultProvenance?: (provenance: AgentResultProvenance) => void;
  /** The actually-resolved concrete model id (display/telemetry). */
  onModelResolved?: (modelId: string) => void;
  /** A compact snapshot of this subagent's message/tool history (diagnostic only). */
  onHistory?: (history: AgentHistoryEntry[]) => void;
  /** Client-provided MCP servers for this step. The harness gets each one in place of a
   *  configured server of the same name. ADDITIVE and NOT part of the resume identity hash
   *  (hashAgentCall): it wires tools, not the logical call. */
  mcpServers?: McpServerConfig[];
  /** Engine run id. The steps module names the run with it when it takes an agent slot.
   *  NOT part of the resume identity hash (hashAgentCall): it does not identify the call. */
  runId?: string;
  /** Base64 image attachments sent with the prompt. The steps module checks each one's data
   *  and mimeType, and a bad one fails the step with SCRIPT_VALIDATION_ERROR. */
  images?: readonly PromptImage[];
  /** The step's session handle, fired the first time the harness reports a session id (a
   *  failure that carries one counts). It holds the sessionId, the harness, the cwd, the reopen
   *  flags and, when the step picked one, the model. When it opens with `delivered: false`, it
   *  fires once more without that mark as the program gets the prompt. Like every on* callback it is
   *  OUT-OF-BAND: run()'s return value stays the bare AgentResult. NOT part of the resume
   *  identity hash. */
  onSessionOpen?: (session: AgentSessionRef) => void;
  /** The session's latest CUMULATIVE cost gauge at release (`AgentSessionRef.costGauge`): the
   *  session's total so far, NOT this call's spend (that is `onUsage`'s `cost`). Fires at most
   *  once, next to `onUsage`, and only when the agent reported a cost. `onSessionOpen` fires
   *  before the first prompt and so cannot carry it; a host that records the ref for a later
   *  `continueFromSession` folds this value into the recorded ref. Best-effort and out-of-band
   *  like every on* callback; NOT part of the resume identity hash. */
  onSessionCostGauge?: (amount: number) => void;
  /** RESUME-ONLY. When set, the steps module resumes this session on its harness and
   *  continues the interrupted turn instead of starting a fresh session. When the harness
   *  differs, or the session is gone, the call runs fresh, which IS the fallback. ADDITIVE and
   *  NOT part of the resume identity hash (hashAgentCall) or the input fingerprint
   *  (hashCallInputs): it changes how a live call reaches its result, never the logical call.
   *  Omitted => a fresh session with the original prompt. */
  continueFromSession?: AgentSessionRef;
  /** With `continueFromSession`, this call is a kept turn of a session: send its own prompt into
   *  the reopened session instead of the resume instruction. A kept turn never runs fresh. On
   *  another program, or when the program lost the session, the step fails. */
  continueWithPrompt?: boolean;
  /** This call is a later turn of a session, or a fork's turn. With `continueFromSession` it never
   *  runs fresh, also when it goes on with an interrupted turn: on another program, or when the
   *  program lost the session, the step fails, since a new session would not hold the turns
   *  before. NOT hashed. */
  inSession?: boolean;
  /** With `continueFromSession` and `continueWithPrompt`, this turn is a fork's first: the
   *  program forks the session into a new one, which the turn reports, and the original stays as
   *  it was. NOT hashed here: the engine puts `fork` in the call hash itself. */
  fork?: boolean;
  /** The `can` of the session() or agent() the step runs on (StepSession.can). The steps module
   *  resolves it into the session's grant, which decides the tools the session lists and what it
   *  reaches. A held program keeps the tools of the turn that started it. NOT hashed. */
  can?: Can;
  /** The room the step's turn is in: a turn of the room's talk (`talk`), or a send with `in`. Its
   *  members and decider are labels. A say to the members goes to the room's transcript only, and
   *  `"all"` means them. A turn of the talk ends with a done or working report, and only the
   *  decider's report carries a result, which `schema` checks. NOT hashed. */
  room?: { name: string; members: string[]; decider?: string; talk?: true };
  /** The engine's key of the step's session, as turns/session.ts makes it: a handle's label, or an
   *  agent() step's key. The worker names the session's token with it. NOT hashed. */
  sessionKey?: string;
  /** Environment the step's program gets over the person's own, such as its session's
   *  SOUS_SESSION_TOKEN. A held program keeps the env of the turn that started it. NOT hashed. */
  env?: Record<string, string>;
  /** The paths the step's program may not write, and the paths it must write beyond its own roots
   *  (Step.sandbox): the run's kept-out list (runs/keep-out.ts), which the worker gives agent steps
   *  only. Omitted => no sandbox. A held program keeps the list of the turn that started it. NOT hashed. */
  sandbox?: { denyWrite: string[]; allowWrite: string[] };
  /** This turn is one of a step's turns: its program stays open for the step's next turn, until
   *  the engine calls AgentRunner.release with the session. NOT hashed. */
  hold?: boolean;
  /** The engine's deterministic journal index for THIS agent() call — the same
   *  value as JournalEntry.index / WorkflowCallRecord.index. Assigned at lexical
   *  call time BEFORE the concurrency limiter; identical on every retry attempt.
   *  The index space is shared with checkpoint() (runner-visible indexes have gaps
   *  at checkpoint positions) and scoped to ONE engine run — `runId` is the scope
   *  discriminator at this seam; (runId, callIndex) is a cross-run key only when
   *  the caller keeps runIds unique (WorkflowManager does; bare runWorkflow
   *  callers own that precondition). ADDITIVE, not a hash input.
   *  Omitted only by callers that are not the engine. */
  callIndex?: number;
  /** The call-identity hash for THIS call — the same value as JournalEntry.hash /
   *  WorkflowCallRecord.hash. Proves the prompt and the REQUESTED (script-resolved)
   *  model spec — never the model a backend actually served, and never the unhashed
   *  inputs (label/cwd/images/mcpServers/meta). Identical across retry attempts.
   *  ADDITIVE, not itself a hash input. */
  callHash?: string;
  /** The structural call-path key for THIS call: body-relative "line:column"
   *  workflow-script frames, innermost first, joined with "<". Stable for a
   *  byte-identical script under the same call-path format + Node major. Identical
   *  across retry attempts. ABSENT when capture failed or was ambiguous — never
   *  fabricated, never truncated. ADDITIVE, not hashed. */
  callPath?: string;
  /** The input fingerprint for THIS call: sha256 of the canonical strict-JSON of
   *  the call's resolved unhashed execution inputs (cwd/isolation/images/mcpServers/
   *  label/effective timeout+retries), with keepSession always false and the meta, promptMeta
   *  and backends keys always null. Identical across retry attempts. ABSENT when any component fails
   *  strict-JSON canonicalization — never fabricated. ADDITIVE, not a hash input. */
  callInputsHash?: string;
}

/** What a turn adds to its journal row through EngineFields.onRecord. */
export interface RowRecord {
  toolCalls?: RecordedCall[];
  /** The calls of the person's program in the session they stepped into, as the run's rows keep them. */
  joined?: RecordedCall[];
  recoveries?: Recoveries;
  subagents?: SubagentRecord[];
  /** false when the turn sent its program nothing, since a person's report in the session they
   *  stepped into gave its value. A replay of the row then records no prompt either. */
  sent?: false;
  /** The messages the turn's note block delivered, in the order it delivered them. */
  deliveries?: Delivery[];
  /** A child's turn: its parent session and the parent's turn that started it, as its line has them. */
  parent?: { session: SessionRef; turn: number };
}

/** The limits of one call. EngineFields.limits says more. */
export interface StepLimits {
  maxRepairs?: number;
  /** The step's maxTurns, which the error names. */
  maxTurns?: number;
  turnsLeft?: number;
  repairsLeft?: number;
}

/** What the engine sends the runner for one agent call. */
export interface StepRequest<S extends TSchema | undefined = TSchema | undefined> extends EngineFields<S> {
  /** Where the step goes: the runner's own route(), or the engine's route with no agent for a
   *  runner with none. The steps module runs its plan and refuses its problem. */
  route: StepRoute;
  /** route.requested, the model spec the step asked for (`harness/modelId`, a bare `modelId`,
   *  or a harness alone), for runners with no route() of their own. Omitted => the harness
   *  default. */
  model?: string;
}

/** What a test's or the dry run's runner gets once the steps module has planned the step. It
 *  gets no call identity: no stand-in reads it. */
export interface PlannedRequest extends Omit<EngineFields, "callIndex" | "callHash" | "callPath" | "callInputsHash"> {
  /** The model spec that runs, with its harness. */
  model?: string;
  effort?: string;
  skills?: string[];
  toolNames?: string[];
  disallowedToolNames?: string[];
  /** The account the step's harness runs as. */
  account?: Account;
  /** The note the turn is sent with: its own note and the resume's, joined. It goes apart from the
   *  prompt, which stays as written. */
  note?: string;
  /** Calls `report` as a program calls mcp__sous__report, in memory, since a runner has no
   *  endpoint. The steps module checks it as it checks a program's call and gives the same reply:
   *  arguments that do not fit the tool are refused with bad_arguments, a question with `ask:
   *  false` with ask_off, and a done result that does not fit the step's schema with bad_result.
   *  The turn's last accepted report gives the step its value. The steps module always sets it.
   *  It is optional so that a test's AgentRunner, which takes a StepRequest, can stand in. */
  report?(args: ReportArgs): CallReply;
  /** Calls `say` as a program calls mcp__sous__say, in memory. The steps module answers it against
   *  the step's grant, as it answers a program's call, and records it with the turn's reports. */
  say?(args: SayArgs): CallReply;
}

/** The result side of the seam: schema => the validated object, no schema => text.
 *  NO wrapper. Usage is separate (onUsage). Must be JSON-round-trippable. */
export type AgentResult<S extends TSchema | undefined = undefined> = S extends TSchema ? Static<S> : string;
