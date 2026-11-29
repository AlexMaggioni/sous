// One step on Claude Code or Codex: its turns in one session, the continuation of a kept session,
// the report turn of a slash step, the repair turns of an answer that does not fit, and what the
// step reports while it runs and at its end. The steps module (steps.ts) routes the step, takes
// its slot and session, and calls runOnHarness.
//
// With the run's endpoint, the step's session gets sous's tools and the step ends on the last
// accepted report of its turns (protocolEnd), with no repair turn. A step that runs until done, or
// has a schema, gets the stop hook unless its maxRepairs is 0. A turn with no report ends silent,
// and the turn loop sends the status question (turns/recovery.ts).

import type { TSchema } from "typebox";
import type { Failure, Harness as Adapter, HarnessFailure, HarnessId, HistoryEntry, Step, StepEvents, StepResult, Usage, Account } from "@sous-run/harnesses";
import type { AgentHistoryEntry } from "./agent-history.js";
import type { ActivityEntry } from "./activity.js";
import { CallSeam, type LiveCall, type SteeringBoard } from "./steering.js";
import type { AgentResultProvenance, AgentUsage, ContinuationAttempt, StepLimits, StepRequest } from "./agent-run.js";
import type { AgentSessionRef } from "../workflow-result.js";
import type { McpServerConfig } from "./mcp-config.js";
import type { RoutePlan } from "../agents.js";
import { stepLimitError, WorkflowError, WorkflowErrorCode } from "../errors.js";
import { CONTINUE_PROMPT, readStatus, statusSchema, type TurnStatus } from "../turns/status.js";
import { checkImages, extractValidated, isSlash, joinNotes, REPORT_PROMPT, REPROMPT_TEXT, toMcpServer, validateValue, withNote } from "./answer.js";
import type { CallReports, CallSession, StepSessions } from "./step-session.js";
import type { RowRecord } from "./agent-run.js";
import type { SubagentRecord } from "../protocol/calls.js";
import { WORDS } from "../protocol/words.js";

const isFailure = (error: unknown): error is HarnessFailure => error instanceof Error && "failure" in error;
const failureOf = (error: unknown): Failure | undefined => (isFailure(error) ? error.failure : undefined);

/** The tokens of two turns. Cost is counted apart, since a resumed reading includes the turns before it. */
function addUsage(a: Usage, b: Usage): Usage {
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, total: a.total + b.total };
}

export const NO_USAGE: AgentUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0 };
const agentUsage = (spent: Usage, cost: number): AgentUsage => ({ input: spent.input, output: spent.output, cacheRead: spent.cacheRead, cacheWrite: spent.cacheWrite, total: spent.total, cost });

/** The activity entry of a history item. A turn's own prompt is left out: the steps module
 *  reports the prompt itself, and a repair turn is its own text. A user message after it is a tell. */
const ACTIVITY_KINDS: Record<HistoryEntry["kind"], ActivityEntry["kind"]> = { text: "text", toolCall: "tool", toolResult: "tool-result", error: "error" };

const toHistory = (entry: HistoryEntry): AgentHistoryEntry => ({
  role: entry.role,
  kind: entry.kind,
  text: entry.text,
  ...(entry.toolName === undefined ? {} : { toolName: entry.toolName }),
  ...(entry.isError === undefined ? {} : { isError: entry.isError }),
  timestamp: entry.at,
});

/** One step on a harness, with its continuation, its schema repairs and what it reports. */
export async function runOnHarness(
  adapter: Adapter,
  prompt: string,
  call: StepRequest,
  step: RoutePlan,
  given: {
    cwd: string;
    signal?: AbortSignal;
    servers: McpServerConfig[];
    stop: (message: string) => WorkflowError;
    account?: Account;
    onNotes?: (notes: string[]) => void;
    activity?: (entry: ActivityEntry) => void;
    board?: { board: SteeringBoard; call: LiveCall };
    /** Gets the attempt's tokens so far while a turn runs. */
    usage?: (spent: AgentUsage) => void;
    /** The turn's note, with the prompt or the continuation instruction. Report and repair turns go without it. */
    note?: string;
    /** The model the program takes, without its harness (agents.ts stepModel). */
    model?: string;
    /** The model the record names, with its harness, when the step picks one. */
    named?: string;
    /** The steps' sessions on the run's endpoint. Without them the step runs without sous's tools. */
    sessions?: StepSessions;
  },
): Promise<unknown> {
  const { cwd, signal, servers, stop, account, onNotes, activity, board, usage, model, named } = given;
  const harness = step.harness;
  const label = call.label;
  const schema = call.schema;
  const turnSchema = turnSchemaOf(call);
  const limits: StepLimits = call.limits ?? {};
  const images = checkImages(call.images, label);
  const ends = given.sessions?.open(call);
  // A schema step on the endpoint gets its schema in each turn's note, outside the hash. The row
  // records the note as sent, so it gets the joined note in place of the one before.
  const note = ends && schema ? joinNotes(given.note, `${WORDS.schemaNote} ${JSON.stringify(schema)}`) : given.note;
  if (note !== given.note && note !== undefined) call.onNote?.(note);
  const base = turnBase(call, step, { cwd, servers, stop, model, ...(account ? { account } : {}), ...(signal ? { signal } : {}), ...(ends ? { protocol: protocolOf(call, ends) } : {}) });
  // What the program's results say beyond the endpoint: the stops its hook refused and its subagents.
  const seen = { refusedStops: 0, subagents: [] as SubagentRecord[] };

  // What the attempt reports once, at the end.
  let spent: Usage | undefined;
  // Claude Code restores a session's cost total on resume, so a resumed turn's reading includes what came before.
  // gauge is the session's latest reading, and cost what this step spent.
  let gauge: number | undefined;
  let cost: number | undefined;
  // Whether the turn that runs resumed a session.
  let resuming = false;
  // The turns this call sent, report and repair turns included.
  let sent = 0;
  // The step's cost with a turn's reading. A reading below the gauge means the program started the total over.
  const costWith = (reading: number | undefined, resumed: boolean) =>
    reading === undefined ? cost : (cost ?? 0) + (resumed && gauge !== undefined && reading >= gauge ? reading - gauge : reading);
  const count = (usage: Usage, resumed: boolean) => {
    spent = spent ? addUsage(spent, usage) : usage;
    if (usage.costUsd === undefined) return;
    cost = costWith(usage.costUsd, resumed);
    gauge = usage.costUsd;
  };
  const history: AgentHistoryEntry[] = [];
  // Each turn repeats what the program could not do as asked, so the step reports each note once.
  const notes = new Set<string>();
  const reports = sessionReports(call, () => resuming, {
    backendId: harness,
    poolKey: harness,
    cwd,
    reopen: { load: true, resume: true, list: true, fork: true },
    ...(model ? { model: `${harness}/${model}` } : {}),
  });
  // The attempt's tokens as the program last reported them while a turn ran.
  let running: AgentUsage | undefined;
  // The step's signal aborts on a stop the host asks for (the budget, the run's time limit,
  // `sous stop --step`), on the step's own time limit, and when the run is aborted. A host's stop
  // settles the step as soon as it asks, before the program's last count arrives. So an abort
  // reports the larger of the running and the counted totals at once, and the record keeps at
  // least what the budget saw. The report at the attempt's end follows, as for any attempt.
  const stopped = () => {
    const counted = spent && agentUsage(spent, cost ?? 0);
    const now = running && (!counted || running.total > counted.total) ? running : counted;
    try {
      if (now) call.onUsage?.(now);
    } catch {
      // The abort's listener has no caller to throw to. The report at the attempt's end tries again.
    }
  };
  signal?.addEventListener("abort", stopped, { once: true });
  // Each turn's first user entry is its prompt. A later one is a tell the program read.
  let prompted = false;
  const seam = board && new CallSeam(board.board, board.call);
  const events: StepEvents = {
    session: reports.open,
    delivered: reports.delivered,
    history: (entry) => {
      if (entry.role === "user") {
        if (prompted) activity?.({ kind: "tell", text: entry.text });
        prompted = true;
        return;
      }
      history.push(toHistory(entry));
      activity?.({ kind: ACTIVITY_KINDS[entry.kind], ...(entry.toolName === undefined ? {} : { tool: entry.toolName }), text: entry.text });
    },
    ...(seam ? { steer: seam.steer } : {}),
    // The turn's running total, on top of the turns of this attempt before it.
    usage: (turn) => {
      running = agentUsage(spent ? addUsage(spent, turn) : turn, costWith(turn.costUsd, resuming) ?? 0);
      usage?.(running);
    },
  };
  const once = async (turn: Step): Promise<StepResult> => {
    sent++;
    prompted = false;
    resuming = turn.resume !== undefined;
    try {
      const result = await adapter.run(turn, events);
      count(result.usage, turn.resume !== undefined);
      for (const note of result.notes ?? []) notes.add(note);
      seen.refusedStops += result.refusedStops ?? 0;
      seen.subagents.push(...(result.subagents ?? []));
      ends?.hookRefused(result);
      return result;
    } catch (error) {
      if (isFailure(error)) {
        if (error.usage) count(error.usage, turn.resume !== undefined);
        for (const note of error.notes ?? []) notes.add(note);
        if (error.sessionId) reports.open(error.sessionId);
      }
      throw error;
    }
  };
  const report = (provenance: AgentResultProvenance) => {
    try {
      call.onResultProvenance?.(provenance);
    } catch {
      // Provenance is for the record only.
    }
  };

  const recorded = call.continueFromSession;
  let failed = false;
  try {
    if (named !== undefined) call.onModelResolved?.(named);
    const fresh = { ...withNote(prompt, note), ...(images.length ? { images } : {}) };
    const turns = stepTurns(prompt, turnSchema);
    let answer: Answer | undefined;
    // A schema answer the program refused still has text to read.
    const turn = async (input: Step): Promise<Answer> => {
      try {
        const result = await once(input);
        return { text: result.text, value: result.value, sessionId: result.sessionId, ...(result.asked === undefined ? {} : { asked: result.asked }) };
      } catch (error) {
        const failure = failureOf(error);
        if (turnSchema && failure?.kind === "schema") return { text: failure.text, sessionId: (error as HarnessFailure).sessionId ?? reports.opened() };
        throw error;
      }
    };

    if (recorded) {
      let continuation: ContinuationAttempt;
      if (recorded.backendId !== harness || (recorded.poolKey ?? recorded.backendId) !== harness) {
        continuation = { reattached: false, reason: "backend-mismatch" };
      } else {
        try {
          // A slash step sends its prompt again, since a command such as /goal may not outlive the
          // program. Any other step goes on with Continue the task.
          const text = call.continueWithPrompt || isSlash(prompt) ? fresh : withNote(CONTINUE_PROMPT, note);
          if (typeof recorded.costGauge === "number" && Number.isFinite(recorded.costGauge)) gauge = recorded.costGauge;
          answer = await turn({ ...base, ...text, ...turns.work, resume: recorded.sessionId, ...(call.fork ? { fork: true } : {}) });
          continuation = { reattached: true, method: "resume" };
        } catch (error) {
          if (failureOf(error)?.kind !== "no_session" || signal?.aborted) throw error;
          // A kept turn goes on in its session or fails. A new session would not hold the turns before.
          if (call.continueWithPrompt || call.inSession) {
            throw new WorkflowError(
              `step "${label ?? "agent"}": the program could not find session ${recorded.sessionId} to ${call.fork ? "fork" : "go on in"}. The session's earlier turns are gone, so the step stops.`,
              WorkflowErrorCode.AGENT_EXECUTION_ERROR,
              { recoverable: false, agentLabel: label },
            );
          }
          gauge = undefined;
          continuation = { reattached: false, reason: "reattach-failed" };
        }
      }
      report({ source: "live", continuation });
    }
    // A report or repair turn that maxTurns leaves no room for fails the step.
    const room = () => {
      if (limits.turnsLeft !== undefined && sent >= limits.turnsLeft) throw stepLimitError(label, "maxTurns", limits.maxTurns);
      signal?.throwIfAborted();
    };
    answer ??= await turn({ ...base, ...fresh, ...turns.work });
    // A question through the program's own tool ends the step's turn, as the status "question" does.
    // A step that runs until done counts its turns, as a status row does.
    const question = (asked: string) => ({ status: "question", result: null, message: asked, ...(call.untilDone && sent > 1 ? { turns: sent } : {}), ...(seen.refusedStops > 0 ? { refusedStops: seen.refusedStops } : {}) });
    if (answer.asked !== undefined) return question(answer.asked);
    if (turns.report) {
      room();
      answer = await turn({ ...base, ...turns.report, resume: answer.sessionId ?? reports.opened() });
      if (answer.asked !== undefined) return question(answer.asked);
    }
    if (ends) return protocolEnd(call, answer, ends.reports, { sent, refusedStops: seen.refusedStops });

    if (!turnSchema) {
      const text = answer.text.trim();
      if (!text) throw new WorkflowError("Subagent produced no assistant output", WorkflowErrorCode.AGENT_EMPTY_OUTPUT, { recoverable: true, agentLabel: label });
      return text;
    }
    // Repair turns have no cap unless the step sets maxRepairs.
    for (let repairs = 0; ; repairs++) {
      if (call.untilDone) {
        const status = fitsStatus(answer, turnSchema, schema);
        // A row that took more than one turn says how many, so maxTurns counts them on a resume.
        if (status) return sent > 1 ? { ...status, turns: sent } : status;
      } else {
        const value = fits(answer, turnSchema);
        if (value !== undefined) return value;
      }
      if (!answer.sessionId) break;
      if (limits.maxRepairs !== undefined && repairs >= limits.maxRepairs) throw stepLimitError(label, "maxRepairs", limits.maxRepairs);
      room();
      answer = await turn({ ...base, prompt: REPROMPT_TEXT, schema: turnSchema as unknown as Record<string, unknown>, resume: answer.sessionId });
      if (answer.asked !== undefined) return question(answer.asked);
    }
    throw new WorkflowError("Subagent did not produce valid structured output, and has no session to repair it in", WorkflowErrorCode.SCHEMA_NONCOMPLIANCE, {
      recoverable: false,
      agentLabel: label,
    });
  } catch (error) {
    failed = true;
    throw mapFailure(error, harness, label, call.signal);
  } finally {
    signal?.removeEventListener("abort", stopped);
    seam?.close();
    // A held call keeps its program for the step's next turn. Any other closes it here.
    const opened = reports.opened();
    if (opened && (failed || !call.hold)) await adapter.release(opened);
    if (ends) {
      call.onRecord?.(rowRecord(prompt, ends.reports, seen));
      ends.end(opened, failed || !call.hold);
    }
    if (spent) {
      call.onUsage?.(agentUsage(spent, cost ?? 0));
      if (gauge !== undefined) call.onSessionCostGauge?.(gauge);
    }
    if (history.length) call.onHistory?.(history);
    if (notes.size) onNotes?.([...notes]);
  }
}

/** What every turn of a step sends its program, besides the prompt. */
function turnBase(
  call: StepRequest,
  step: RoutePlan,
  given: { cwd: string; servers: McpServerConfig[]; stop: (message: string) => WorkflowError; model?: string; account?: Account; signal?: AbortSignal; protocol?: Step["protocol"] },
): Omit<Step, "prompt"> {
  const model = given.model;
  const mcpServers = given.servers.map((server) => {
    const converted = toMcpServer(server);
    if ("problem" in converted) throw given.stop(converted.problem);
    return converted;
  });
  const tools = step.tools || step.disallowedTools ? { tools: { ...(step.tools ? { allow: step.tools } : {}), ...(step.disallowedTools ? { deny: step.disallowedTools } : {}) } } : {};
  return {
    cwd: given.cwd,
    ...(given.account ? { account: given.account } : {}),
    ...(model ? { model } : {}),
    ...(step.effort ? { effort: step.effort } : {}),
    ...(call.instructions ? { instructions: call.instructions } : {}),
    ...tools,
    ...(step.skills ? { skills: step.skills } : {}),
    ...(mcpServers.length ? { mcpServers } : {}),
    ...(call.mode ? { mode: call.mode } : {}),
    ...(given.signal ? { signal: given.signal } : {}),
    ...(call.env ? { env: call.env } : {}),
    ...(call.sandbox ? { sandbox: call.sandbox } : {}),
    ...(given.protocol ? { protocol: given.protocol } : {}),
    hold: true,
    // The agent may call its program's own question tool. That ends the turn as a question.
    ...(call.ask === false ? {} : { ask: true }),
  };
}

/**
 * What the step's program gets of its endpoint session. A step that needs a report, since it runs
 * until done or has a schema, gets the stop hook, unless its maxRepairs is 0, which allows no
 * refused stop. The hook stays the same for every turn of the step, so a kept program goes on.
 */
function protocolOf(call: StepRequest, ends: CallSession): NonNullable<Step["protocol"]> {
  const needsReport = call.untilDone === true || call.schema !== undefined;
  return { ...ends.protocol, ...(needsReport && call.limits?.maxRepairs !== 0 ? { stopHook: WORDS.stopHook } : {}) };
}

/**
 * The step's value from the last accepted report of its turns.
 *
 * - A done report gives its result. With no result it gives the turn's last text, so a step with
 *   no schema still returns text.
 * - A working or question report of a step that runs until done gives that status. With until
 *   "turn", a working report ends the step with its result, which fits the schema when there is
 *   one, or with no schema the text, and a question waits for the person.
 * - With no report the turn is silent, which is never read as done. A step with until "turn" and
 *   no schema needs no report and gives its text.
 *
 * A step that runs until done gets the status object, with `turns` when the call sent more than
 * one and `refusedStops` when the stop hook refused any, so the loop counts them on a resume. A
 * silent or question value of a step with until "turn" carries `refusedStops` too. A call of such a
 * step whose refused stops go past its `repairsLeft` gives the silent value with them in place of
 * its result, which has no room for them, and the step's count fails it with NO_REPORT.
 */
function protocolEnd(call: StepRequest, answer: Answer, reports: CallReports, marks: { sent: number; refusedStops: number }): unknown {
  const last = reports.last;
  const stops = marks.refusedStops > 0 ? { refusedStops: marks.refusedStops } : {};
  const counted = { ...(call.untilDone && marks.sent > 1 ? { turns: marks.sent } : {}), ...stops };
  const left = call.untilDone ? undefined : call.limits?.repairsLeft;
  // A call past its repairsLeft drops its report and gives the silent value with its count, so the
  // step's count of repairs (turns/recovery.ts) fails it with NO_REPORT, which the script can catch.
  if (left !== undefined && marks.refusedStops > left) return { status: "silent", result: null, message: null, ...counted };
  const text = () => lastText(call, answer);
  if (!last) {
    if (!call.untilDone && call.schema === undefined) return text();
    return { status: "silent", result: null, message: null, ...counted };
  }
  if (last.status === "question") return { status: "question", result: null, message: last.message ?? "The agent has a question.", ...counted };
  const result = last.result === undefined && call.schema === undefined ? text() : last.result;
  if (!call.untilDone) return result;
  return { status: last.status, result: last.status === "done" ? result : null, message: last.message ?? null, ...counted };
}

/**
 * The turn's last text. A step that runs until done with no schema still answers with the status
 * object until 2g removes the program's own schema, so its result is the text when it is one.
 * Empty text fails the step with AGENT_EMPTY_OUTPUT.
 */
function lastText(call: StepRequest, answer: Answer): string {
  const status = call.untilDone && call.schema === undefined ? readStatus(answer.value) : undefined;
  const text = (typeof status?.result === "string" ? status.result : answer.text).trim();
  if (!text) throw new WorkflowError("Subagent produced no assistant output", WorkflowErrorCode.AGENT_EMPTY_OUTPUT, { recoverable: true, agentLabel: call.label });
  return text;
}

/** What the call's turns add to its journal row: the sous calls, what it took to get a report, and the subagents. */
function rowRecord(prompt: string, reports: CallReports, seen: { refusedStops: number; subagents: SubagentRecord[] }): RowRecord {
  const recoveries = { refusedStops: seen.refusedStops, statusQuestions: prompt === WORDS.statusQuestion ? 1 : 0, refusedCalls: reports.calls.filter((made) => !made.reply.accepted).length };
  const took = recoveries.refusedStops + recoveries.statusQuestions + recoveries.refusedCalls > 0;
  return { ...(reports.calls.length ? { toolCalls: [...reports.calls] } : {}), ...(took ? { recoveries } : {}), ...(seen.subagents.length ? { subagents: [...seen.subagents] } : {}) };
}

/**
 * Reports a step's session to the caller. The first open reports it, marked not delivered unless
 * the step goes on in a session that already holds its task, since a kept turn sends a new prompt.
 * Once the program has the prompt, the mark reports it again without the false mark.
 */
function sessionReports(call: StepRequest, resuming: () => boolean, fields: Omit<AgentSessionRef, "sessionId" | "delivered">) {
  let ref: AgentSessionRef | undefined;
  return {
    opened: () => ref?.sessionId,
    open: (sessionId: string) => {
      if (ref) return;
      const holds = resuming() && call.continueFromSession?.sessionId === sessionId && !call.continueWithPrompt;
      ref = { sessionId, ...fields, ...(holds ? {} : { delivered: false }) };
      call.onSessionOpen?.(ref);
    },
    delivered: () => {
      if (ref?.delivered !== false) return;
      const { delivered: _, ...held } = ref;
      ref = held;
      call.onSessionOpen?.(ref);
    },
  };
}

/** A turn's answer: its text, the schema's value when the program gave one, and its session. */
/** A turn's answer. `asked` is the question the agent asked through its program's own tool. */
type Answer = { text: string; value?: unknown; sessionId?: string; asked?: string };

/**
 * The schema each turn of a step answers with. A step that runs until done answers with the
 * status object, whose result is the step's schema, or text with none. Another step answers with
 * its own schema, or with text.
 */
export function turnSchemaOf(call: StepRequest): TSchema | undefined {
  if (!call.untilDone) return call.schema;
  return statusSchema({ ...(call.schema ? { schema: call.schema } : {}), ask: call.ask !== false }) as unknown as TSchema;
}

/**
 * The schema of a step's work turn, and the report turn after it. A plain prompt's turn carries
 * the schema. A slash prompt's turn carries none, since a schema cuts a command such as /goal
 * short. A slash step with a schema, the status schema included, then sends the report turn, with
 * the schema, in the same session. The step's own prompt decides, so a continued slash step
 * reports too.
 */
function stepTurns(prompt: string, schema: TSchema | undefined): { work: Pick<Step, "schema">; report?: Pick<Step, "prompt" | "schema"> } {
  if (!schema) return { work: {} };
  const json = schema as unknown as Record<string, unknown>;
  return isSlash(prompt) ? { work: {}, report: { prompt: REPORT_PROMPT, schema: json } } : { work: { schema: json } };
}

/** The answer's value when it fits the schema: the program's own value, else JSON in its text. */
function fits(answer: { text: string; value?: unknown }, schema: TSchema): unknown {
  let value = answer.value;
  if (value === undefined) {
    try {
      value = JSON.parse(answer.text);
    } catch {
      value = undefined;
    }
  }
  if (value !== undefined) {
    const fitted = validateValue(value, schema);
    if (fitted !== undefined) return fitted;
  }
  return extractValidated(answer.text, schema);
}

/**
 * The answer's status, when it is one: the status object of the turn's schema, whose "done"
 * result fits the step's schema, or is text when the step has none. Undefined means a misfit.
 */
function fitsStatus(answer: { text: string; value?: unknown }, turnSchema: TSchema, schema: TSchema | undefined): TurnStatus | undefined {
  const status = readStatus(fits(answer, turnSchema));
  if (status?.status !== "done") return status;
  if (!schema) return typeof status.result === "string" ? status : undefined;
  const result = validateValue(status.result, schema);
  return result === undefined ? undefined : { ...status, result };
}

/** A harness failure as the error the engine records. Anything else passes as it is. */
function mapFailure(error: unknown, harness: HarnessId, label: string | undefined, caller: AbortSignal | undefined): unknown {
  const failure = failureOf(error);
  if (!failure) return error;
  const message = (error as Error).message;
  switch (failure.kind) {
    case "usage_limit": {
      const resetAt = failure.resetAt;
      return new WorkflowError(message || "Provider usage/quota limit reached", WorkflowErrorCode.PROVIDER_USAGE_LIMIT, {
        recoverable: false,
        agentLabel: label,
        ...(resetAt ? { resetHint: `Resets at ${resetAt}` } : {}),
        providerUsageLimitContext: { backendId: harness, source: "provider", ...(resetAt ? { resetAt } : {}) },
      });
    }
    case "auth":
      return new WorkflowError(message, WorkflowErrorCode.AUTH_REQUIRED, { recoverable: false, agentLabel: label, authContext: { backendId: harness, methods: [] } });
    case "stopped":
      // The engine stopped the step, or its time ran out. The caller turns a timeout into its error.
      if (caller?.aborted) return error;
      return new WorkflowError("workflow aborted", WorkflowErrorCode.WORKFLOW_ABORTED, { recoverable: false, agentLabel: label });
    case "program":
      return new WorkflowError(`step "${label ?? "agent"}": ${failure.problem}`, WorkflowErrorCode.INVALID_ARGUMENT, { recoverable: false, agentLabel: label });
    case "failed":
      return new WorkflowError(message, WorkflowErrorCode.AGENT_EXECUTION_ERROR, { recoverable: failure.retry, agentLabel: label });
    case "no_session":
    case "schema":
      return new WorkflowError(message, WorkflowErrorCode.AGENT_EXECUTION_ERROR, { recoverable: true, agentLabel: label });
  }
}
