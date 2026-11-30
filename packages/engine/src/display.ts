// The snapshot of a run's steps that the run manager keeps up to date as the run goes, and the
// one rule that turns a step's start and end into the step list.
import type { AgentHistoryEntry } from "./steps/agent-history.js";
import type { AgentResultProvenance, AgentUsage } from "./steps/agent-run.js";
import type { AgentSessionRecord, RunningCall, TurnSessionEvent } from "./workflow-result.js";
import type { WorkflowErrorCode } from "./errors.js";
import type { RoomNote } from "./room/room.js";
import { answerWords } from "./turns/status.js";
import type { FailedCallRecord, InSend, RoomTag, RunAgentEndPayload, RunAgentStartPayload } from "./run-events.js";

/** "silent" is a call whose turn ended with no report to sous: never done. */
export type WorkflowAgentStatus = "queued" | "running" | "done" | "silent" | "error" | "skipped";

/** A step that failed keeps what its call did before it failed (FailedCallRecord). */
export interface WorkflowAgentSnapshot extends FailedCallRecord {
  id: number;
  label: string;
  phase?: string;
  /** What the step's turn sent its program. Absent on a turn that sent nothing (provenance sent false), live or replayed. */
  prompt?: string;
  status: WorkflowAgentStatus;
  resultPreview?: string;
  error?: string;
  errorCode?: WorkflowErrorCode;
  recoverable?: boolean;
  history?: AgentHistoryEntry[];
  /** Tokens used by this agent. */
  tokens?: number;
  /** The model this agent ran on (provider/id), when known. */
  model?: string;
  /** The agent's session re-attach record (live or journal-replayed), when one exists. */
  session?: AgentSessionRecord;
  /** A running step's call identity, saved with its session. A run whose process died writes its
   *  call row from this, so a resume goes on in the session. The step's end removes it. */
  call?: RunningCall;
  callIndex?: number;
  scope?: string;
  usage?: AgentUsage;
  provenance?: AgentResultProvenance;
  /** When this step started and ended, as ISO times. */
  startedAt?: string;
  endedAt?: string;
  /** The room whose turn this step is. */
  room?: RoomTag;
  /** Which send of its session this turn belongs to, and its turn within that send. */
  inSend?: InSend;
}

/** A room() call of the run as it goes: its members, its messages and how it ended. */
export type RoomRecord = RoomNote & {
  /** The run it ran in: the root run's id or a nested run's. */
  scope: string;
};

export interface WorkflowSnapshot {
  name: string;
  description?: string;
  phases: string[];
  currentPhase?: string;
  logs: string[];
  agents: WorkflowAgentSnapshot[];
  /** Each room() call, in the order they started. */
  rooms?: RoomRecord[];
  durationMs?: number;
  result?: unknown;
  tokenUsage?: {
    input: number;
    output: number;
    total: number;
    cost?: number;
    cacheRead?: number;
    cacheWrite?: number;
  };
  runId?: string;
}

/** A step's result, cut to `max` characters. A turn's answer reads in words, as answerWords gives it. */
export function preview(value: unknown, max = 80): string {
  const text = answerWords(value) ?? (typeof value === "string" ? value : JSON.stringify(value));
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** A step's start or end, as the live event and the event log both carry it. The log holds a
 *  cut copy of the error record, so the fold only asks whether there is one. Only the manager
 *  has the result preview and the session: the log keeps a longer, redacted preview and no
 *  session. */
export type StepEvent =
  | ({ type: "agentStart" } & Pick<RunAgentStartPayload, "scope" | "callIndex" | "label" | "phase" | "prompt" | "model" | "room" | "inSend">)
  | ({ type: "agentEnd" } & Pick<RunAgentEndPayload, "scope" | "callIndex" | "error" | "errorCode" | "recoverable" | "tokens" | "model" | "usage" | "provenance" | "session" | "silent" | keyof FailedCallRecord> & { errorRecord?: object; resultPreview?: string });

/** The fields of a failed end that go on its step. */
const FAILED_RECORD = ["toolCalls", "joined", "recoveries", "subagents"] as const satisfies readonly (keyof FailedCallRecord)[];

/**
 * Fold one step event into the step list, at the time `at`, and return the step it touched. The
 * manager folds each event as it happens. sous folds the event log the same way while a run is
 * live, for the steps the saved state does not have yet.
 *
 * A step is its scope and its call index. A start adds the step, or starts the listed one again
 * in its place. An end settles the running step: "error" when it carries an error record, "silent"
 * when its turn ended with no report, "done" otherwise. A failed end's sous calls, joined calls,
 * recoveries and subagents go on the step. An end with no running step changes nothing.
 *
 * The keys go in the order the saved state has always had, since `sous show --json` prints them
 * in that order. So the start sets phase and model even when they are undefined.
 */
export function foldStep(steps: WorkflowAgentSnapshot[], event: StepEvent, at: string): WorkflowAgentSnapshot | undefined {
  const index = steps.findIndex((step) => step.scope === event.scope && step.callIndex === event.callIndex);
  if (event.type === "agentStart") {
    const step: WorkflowAgentSnapshot = {
      id: index === -1 ? steps.length + 1 : steps[index]!.id,
      label: event.label,
      phase: event.phase,
      prompt: event.prompt,
      status: "running",
      model: event.model,
      callIndex: event.callIndex,
      scope: event.scope,
      startedAt: at,
      ...(event.room === undefined ? {} : { room: event.room }),
      ...(event.inSend === undefined ? {} : { inSend: event.inSend }),
    };
    if (index === -1) steps.push(step);
    else steps[index] = step;
    return step;
  }
  const step = index === -1 ? undefined : steps[index]!;
  if (step?.status !== "running") return undefined;
  step.status = event.errorRecord ? "error" : event.silent ? "silent" : "done";
  if (event.resultPreview !== undefined) step.resultPreview = event.resultPreview;
  if (event.error !== undefined) step.error = event.error;
  if (event.errorCode !== undefined) step.errorCode = event.errorCode;
  if (event.recoverable !== undefined) step.recoverable = event.recoverable;
  if (event.tokens !== undefined) step.tokens = event.tokens;
  if (event.usage !== undefined) step.usage = event.usage;
  if (event.provenance !== undefined) step.provenance = event.provenance;
  if (event.provenance?.sent === false) delete step.prompt;
  if (event.model) step.model = event.model;
  if (event.session) {
    // A running step noted its session early. The end puts it back in its saved place.
    delete step.session;
    step.session = event.session;
  }
  for (const key of FAILED_RECORD) if (event[key] !== undefined) Object.assign(step, { [key]: event[key] });
  delete step.call;
  step.endedAt = at;
  return step;
}

/**
 * Note a running step's session and call identity on its row, and return whether a running row
 * took it. A step that ended keeps what its end gave it.
 */
export function holdTurnSession(steps: WorkflowAgentSnapshot[], { session, callIndex, scope, ...call }: TurnSessionEvent): boolean {
  const step = steps.find((row) => row.scope === scope && row.callIndex === callIndex && row.status === "running");
  if (!step) return false;
  step.session = session;
  step.call = call;
  return true;
}

/** Keep a room() call as it stands now, in place of what the snapshot had for it. */
export function noteRoom(snapshot: WorkflowSnapshot, room: RoomRecord): void {
  const rooms = (snapshot.rooms ??= []);
  const index = rooms.findIndex((other) => other.scope === room.scope && other.name === room.name && other.call === room.call);
  if (index === -1) rooms.push(room);
  else rooms[index] = room;
}

/** A run's token usage with every count, a missing one as 0. */
export function fullTokens(usage: WorkflowSnapshot["tokenUsage"]): Required<NonNullable<WorkflowSnapshot["tokenUsage"]>> {
  return { input: usage?.input ?? 0, output: usage?.output ?? 0, total: usage?.total ?? 0, cost: usage?.cost ?? 0, cacheRead: usage?.cacheRead ?? 0, cacheWrite: usage?.cacheWrite ?? 0 };
}
