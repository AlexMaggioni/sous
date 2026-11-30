// The seam between the engine and whatever runs an agent step: the steps module, or a
// test's fake. The engine calls route(), when the runner has one, and run(). It builds no runner
// of its own (WorkflowRunOptions.agent is required). Code steps never come here. StepRequest
// types every field the engine sends, so a renamed field fails the build.
import type { StepRequest } from "./agent-run.js";
import type { RoutePlan } from "../agents.js";
import type { RecordedCall } from "../protocol/calls.js";
import type { Delivery } from "../protocol/queue.js";
import type { ChildScope } from "../turns/children.js";

/** The fields of a step's call that name its session and its grant. */
export type ReplayedStep = Pick<StepRequest, "label" | "runId" | "sessionKey" | "can" | "room">;

/** What the engine knows about an agent step before it routes it. */
export interface StepAsk {
  label?: string;
  agentType?: string;
  /** The step's own values, after per-run overrides. */
  model?: string;
  effort?: string;
  skills?: string[];
  mcp?: string[];
  timeout?: number | string;
  /** The run's model for this step: its phase route, else meta.model, else the run's default. */
  runModel?: string;
}

/** Where a step goes, and the parts of it the engine hashes and records. */
export interface StepRoute {
  /** The model the step asked for. It goes into the call hash, the run record and continuation. */
  requested?: string;
  /** The agent's part of the call hash, in the format agentDefinitionKey gives. Null without an agent. */
  agentKey: string | null;
  /** Where the agent's definition says it works. turns/session.ts reads it when a step names no place. */
  place?: "worktree";
  /** The agent's instructions. */
  prompt?: string;
  /** What the runner that made this route runs. The engine passes it back and never reads it. */
  plan?: RoutePlan;
  /** Why the step cannot run. The runner refuses the step when it runs it. */
  problem?: string;
}

export interface AgentRunner {
  /**
   * Run one agent step to completion. The engine relies on these rules, so changing one means
   * changing the engine's call in workflow.ts too.
   *
   *  - `prompt` is a plain string. `request` is one bag.
   *
   *  - The return is the raw value (AgentResult), never an envelope. With a schema it is the
   *    parsed and validated object. Without one it is the agent's final text. Usage goes to
   *    request.onUsage, not into the return.
   *
   *  - The return must be JSON and stable for a given resume identity, which hashAgentCall in
   *    workflow.ts computes. The engine journals the value as it is (onAgentJournal) and replays
   *    it on resume. The engine gives each call its index when the script makes the call, before
   *    the limiter, so the runner must not depend on the order calls start or finish.
   *
   *  - On failure, throw. A WorkflowError from this package keeps its code and `recoverable`
   *    flag. The engine sorts errors with wrapError: a recoverable one is retried up to
   *    agentRetries times. After the last try, or on an error a retry cannot fix, the run
   *    pauses on the step, also inside parallel() and pipeline(). The codes a runner raises are AGENT_EMPTY_OUTPUT
   *    (recoverable, no text on a call without a schema), SCHEMA_NONCOMPLIANCE (the answer
   *    never matched the schema) and PROVIDER_USAGE_LIMIT (the subscription limit, which pauses
   *    the run and carries resetHint). The engine adds AGENT_CANCELLED, WORKFLOW_ABORTED and
   *    SCRIPT_ERROR itself.
   *
   *  - The engine owns stopping. It passes request.signal, and the steps module hands that
   *    signal to the harness, which stops the step.
   *
   *  - Questions to the user are not the runner's job. The engine asks them through its
   *    options.confirm callback.
   */
  run(prompt: string, request: StepRequest): Promise<unknown>;

  /**
   * Where a step goes. It is synchronous and never throws: a step that cannot run gets a route
   * with a problem, which run() refuses. The engine calls it once per agent call, before it
   * hashes the call, and sends the route back in the request. A runner without it gets a route
   * with no agent, and the agent's name as a hint in the instructions.
   */
  route?(ask: StepAsk): StepRoute;

  /**
   * The place the agent `agentType` names in its file, if any. A session or a step that names an
   * agent and no place works there. turns/session.ts asks it before the step routes, since a
   * session's worktree is made when session() is called. It never throws.
   */
  placeOf?(agentType: string): "worktree" | undefined;

  /**
   * Closes the program a step's turns kept open for the session (request.hold), and settles once
   * it has exited. The engine calls it when the step ends, before a question waits, and when the
   * run ends. It never throws. A runner without it keeps no program.
   */
  release?(sessionId: string): Promise<void>;

  /**
   * The engine replayed an agent step from the journal, so no turn ran. `call` has the step's
   * session fields from the script as it is now. The worker saves the session's grant then
   * (runs/step-tokens.ts), so sous join reads the grant of the script the run goes on with. It
   * never throws. A runner without it keeps nothing.
   */
  replayed?(call: ReplayedStep): void;

  /**
   * The call `index` of run `scope` settled. `row` is its journal row when the call kept or
   * replayed one, and absent when it kept none, such as an attempt the engine refused or a failed
   * call. The engine calls it once per call, for a replay too. It never throws. The steps module
   * stores the messages of the row's accepted `say` calls then, and marks its deliveries delivered.
   * The row's session key tells the children whose turn it was (turns/children.ts).
   */
  settled?(scope: string, index: number, row?: { deliveries?: readonly Delivery[]; toolCalls?: readonly RecordedCall[]; session?: { key?: string } }): void;

  /**
   * The children of the run `runId` (turns/children.ts), for the workflow of that run or nested run
   * to claim its labels, run each child's turns and hold its steps for their children. `halting`
   * says the run stops or pauses, which ends no child. A runner without it starts no child.
   */
  children?: { scope(runId: string, halting: () => boolean): ChildScope };
}
