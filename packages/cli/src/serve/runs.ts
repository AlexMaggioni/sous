// The runs as the page reads them: a row per run, one run's page with its steps and graphs, one
// step call whole, and the open questions. Each maps an engine read to the contract's shape and
// its status words. Nothing here writes.

import { basename } from "node:path";
import {
  callRecords,
  childRuns,
  innerFlows,
  isAgentCall,
  listRuns,
  loadRecord,
  questionView,
  readRun,
  runActions,
  runDetail,
  runQuestions,
  runTexts,
  scopePrefix,
  stepView,
  unreadMessages,
  workerRuns,
  workflowFlow,
  type CallRecord,
  type HomePaths,
  type RunDetail,
  type RunQuestion,
  type RunRecord,
  type RunView,
} from "@sous-run/engine";
import type { Activity, ChildRun, Delivery, Flow, Harness, NestedRun, Project, Question, RunPage, RunRow, SousCall, Status, Step, StepDetail } from "@sous-run/view";

/** The contract's status for each of the pause rule's. */
const STATUS: Record<RunView["status"], Status> = {
  "not started": "queued",
  starting: "queued",
  pending: "queued",
  running: "running",
  asks: "needs",
  paused: "paused",
  interrupted: "paused",
  completed: "done",
  failed: "failed",
  stopped: "stopped",
};

/** The status in words of a paused run, by its pause reason. */
const PAUSED: Record<string, string> = {
  budget: "Paused, budget",
  time_limit: "Paused, time limit",
  usage_limit: "Paused, usage limit",
  auth_required: "Paused, login",
  step_failed: "Paused, failed step",
  step_stopped: "Paused, stopped step",
  interrupted: "Paused, interrupted",
  requested: "Paused",
};

const WORDS: Record<Status, string> = {
  queued: "Starting",
  running: "Running",
  done: "Done",
  silent: "Silent",
  paused: "Paused",
  stopped: "Stopped",
  skipped: "Skipped",
  failed: "Failed",
  needs: "Needs you",
};

/** A run's status. A run that waits on a question, a breakpoint or a checkpoint is "needs", and a
 *  run whose worker refused its text is "failed". */
export function statusOf(view: RunView): Status {
  if (view.status === "not started" && view.record.refused) return "failed";
  if (view.unfinished && (view.questions.length > 0 || view.pause?.reason === "asks")) return "needs";
  return STATUS[view.status];
}

function statusText(view: RunView, status: Status): string {
  if (status === "paused") return PAUSED[view.pause?.reason ?? ""] ?? (view.pause?.text ? `Paused, ${view.pause.text}` : "Paused");
  if (view.status === "not started" && status === "queued") return "Not started";
  return WORDS[status];
}

/** Why a run paused, in the contract's words: "login" for a login the program asks for. */
function pauseReasonOf(view: RunView): string | undefined {
  const reason = view.pause?.reason;
  if (!reason) return undefined;
  if (reason === "auth_required") return "login";
  if (reason === "other") return view.saved?.pauseReason ?? "other";
  return reason;
}

export const projectOf = (dir: string): Project => ({ dir, name: basename(dir) || dir });

/** What a run is about: its first input that is a short string of one line, else its workflow. */
function titleOf(record: RunRecord): string {
  const short = Object.values(record.args).find((value): value is string => typeof value === "string" && value.trim() !== "" && value.length <= 100 && !value.includes("\n"));
  return short?.trim() ?? record.workflow;
}

const ENDED: ReadonlySet<Status> = new Set(["done", "failed", "stopped"]);

/** One run as the list shows it. */
export function runRow(view: RunView): RunRow {
  const { record, saved } = view;
  const status = statusOf(view);
  const ended = ENDED.has(status);
  const span = view.changedAt && (ended || status === "paused") ? Date.parse(view.changedAt) - Date.parse(record.createdAt) : undefined;
  const durationMs = saved?.durationMs ?? (span !== undefined && span >= 0 ? span : undefined);
  return {
    id: record.runId,
    workflow: record.workflow,
    title: titleOf(record),
    project: projectOf(record.projectDir),
    status,
    statusText: statusText(view, status),
    startedAt: record.createdAt,
    ...(ended && view.changedAt ? { endedAt: view.changedAt } : {}),
    ...(view.changedAt ? { changedAt: view.changedAt } : {}),
    tokens: saved?.tokens ?? 0,
    ...(saved?.cost ? { cost: saved.cost } : {}),
    ...(durationMs === undefined ? {} : { durationMs }),
    waiting: view.questions.length,
    origin: record.origin === "cli" && record.through?.kind === "person" && record.through.via === "view" ? "view" : record.origin,
  };
}

/** Every run, newest first. */
export function runRows(paths: HomePaths): RunRow[] {
  return listRuns(paths).map(runRow);
}

/** A question as the page shows it. Who may answer depends on the run's record. */
function questionOf(question: RunQuestion, record: RunRecord | undefined): Question {
  const { id, step, join, prompt, kind, choices, breakpoint, title, show, askedAt, answeredBy } = questionView(question, record);
  const { runId, scope, workflow } = question;
  return { id, runId, scope, workflow, ...(step ? { step } : {}), ...(join ? { join } : {}), prompt, kind, ...(choices ? { choices } : {}), breakpoint, ...(title === undefined ? {} : { title }), ...(show === undefined ? {} : { show }), answeredBy, askedAt };
}

/** Every open question, oldest first. */
export function openQuestions(paths: HomePaths): Question[] {
  const records = new Map<string, RunRecord | undefined>();
  return runQuestions(paths).map((question) => {
    if (!records.has(question.runId)) records.set(question.runId, loadRecord(paths, question.runId));
    return questionOf(question, records.get(question.runId));
  });
}

type EngineStep = RunDetail["steps"][number];

/** Where a run stands for its steps: a worker runs it, it waits to go on, or it ended. */
interface RunState {
  alive: boolean;
  unfinished: boolean;
  /** The steps an open question names, as "<scope>\0<label>". */
  asking: Set<string>;
}

function runState(view: RunView): RunState {
  return { alive: workerRuns(view), unfinished: view.unfinished, asking: new Set(view.questions.filter((question) => question.step).map((question) => `${question.scope}\0${question.step}`)) };
}

/** A step's status. A step saved as running is running only while a worker runs the run. Without
 *  one it is paused when the run may go on, else stopped. */
function stepStatus(status: string, scope: string, label: string, state: RunState): Status {
  switch (status) {
    case "queued":
      return "queued";
    case "done":
      return "done";
    // The call's turn ended with no report to sous.
    case "silent":
      return "silent";
    case "error":
      return "failed";
    case "skipped":
      return "skipped";
    // The step's turn ended on its agent's question, and it goes on once the person answers.
    case "asks":
      return "needs";
    default:
      if (state.asking.has(`${scope}\0${label}`)) return "needs";
      if (state.alive) return "running";
      return state.unfinished ? "paused" : "stopped";
  }
}

/** How long a step took, in ms, from its start and end. Unset without both, or when one does not read. */
function durationOf(startedAt: string | undefined, endedAt: string | undefined): number | undefined {
  if (!startedAt || !endedAt) return undefined;
  const ms = Date.parse(endedAt) - Date.parse(startedAt);
  return Number.isNaN(ms) ? undefined : ms;
}

const PREVIEW = 200;

function previewOf(step: EngineStep): string | undefined {
  const text = step.resultPreview ?? (step.result === undefined ? undefined : typeof step.result === "string" ? step.result : JSON.stringify(step.result));
  if (!text) return undefined;
  return text.length > PREVIEW ? `${text.slice(0, PREVIEW - 3)}...` : text;
}

/** A call's record, by its scope and call index. */
const recordKey = (scope: string, callIndex: number | undefined) => `${scope}#${callIndex}`;

/**
 * The key of the call whose turn started a helper: the parent session's step of that turn in the
 * helper's run, else its latest step that started before the helper's first turn, since a turn that
 * runs again may take another index. Every turn of the helper keys the same call.
 */
function parentKey(steps: EngineStep[], at: number, scope: string, scopeOf: (step: EngineStep) => string): string | undefined {
  const helper = steps[at];
  const parent = helper?.parent;
  if (!parent) return undefined;
  const first = steps.findIndex((step) => step.label === helper.label && scopeOf(step) === scope);
  const ofParent = steps.filter((step, i) => step.label === parent.label && scopeOf(step) === scope && (step.callIndex === parent.turn || i < first));
  const hit = ofParent.find((step) => step.callIndex === parent.turn) ?? ofParent[ofParent.length - 1];
  return hit ? `${scope}:${hit.id}` : undefined;
}

/** The run's step calls, in start order, each with the name and the call number `sous step` takes,
 *  the recoveries its journal row counts, and for a helper's turn the session's call that started it. */
function stepsOf(detail: RunDetail, state: RunState, records: CallRecord[]): Step[] {
  const id = detail.record.runId;
  const calls = new Map<string, number>();
  const recoveries = new Map(records.flatMap((record) => (record.recoveries ? [[recordKey(record.scope, record.callIndex), record.recoveries] as const] : [])));
  const scopeOf = (step: EngineStep) => (typeof step.scope === "string" ? step.scope : id);
  return detail.steps.map((step, at) => {
    const scope = scopeOf(step);
    const name = `${scopePrefix(id, scope, detail.record.nested)}${step.label}`;
    const call = (calls.get(name) ?? 0) + 1;
    calls.set(name, call);
    const agent = isAgentCall(step);
    const tokens = step.tokens ?? step.usage?.total;
    const durationMs = durationOf(step.startedAt, step.endedAt);
    const preview = previewOf(step);
    const took = step.callIndex === undefined ? undefined : recoveries.get(recordKey(scope, step.callIndex));
    const parentOf = parentKey(detail.steps, at, scope, scopeOf);
    return {
      key: `${scope}:${step.id}`,
      label: step.label,
      name,
      scope,
      ...(step.phase ? { phase: step.phase } : {}),
      call,
      kind: agent ? "agent" : "exec",
      status: stepStatus(step.status, scope, step.label, state),
      ...(agent && step.model ? { model: step.model } : {}),
      ...(step.startedAt ? { startedAt: step.startedAt } : {}),
      ...(step.endedAt ? { endedAt: step.endedAt } : {}),
      ...(durationMs === undefined ? {} : { durationMs }),
      ...(tokens ? { tokens } : {}),
      ...(step.usage ? { usage: { input: step.usage.input, output: step.usage.output, cacheRead: step.usage.cacheRead, cacheWrite: step.usage.cacheWrite, cost: step.usage.cost } } : {}),
      ...(step.error === undefined ? {} : { error: step.error }),
      ...(preview === undefined ? {} : { preview }),
      ...(step.tries ? { tries: step.tries } : {}),
      ...(step.room ? { room: step.room } : {}),
      ...(step.inSend ? { inSend: { send: step.inSend.send, turn: step.inSend.turn, first: step.inSend.first } } : {}),
      ...(took ? { recoveries: { refusedStops: took.refusedStops, statusQuestions: took.statusQuestions, refusedCalls: took.refusedCalls } } : {}),
      ...(step.parent ? { parent: { session: step.parent.label, turn: step.parent.turn, ...(parentOf ? { key: parentOf } : {}) } } : {}),
    };
  });
}

type EngineNode = ReturnType<typeof workflowFlow>["nodes"][number];

/** The saved workflows a flow starts by name, at any depth. */
function startedIn(nodes: EngineNode[], into: Set<string>): Set<string> {
  for (const node of nodes) {
    if (node.t === "step" && node.workflow) into.add(node.workflow);
    for (const inner of innerFlows(node)) startedIn(inner, into);
  }
  return into;
}

/** The graphs of the run's text and of the nested workflows it starts, from the texts it started
 *  with. A nested workflow it started counts too, when its text no longer names it. */
function flowsOf(script: string | undefined, texts: Record<string, string>, record: RunRecord): { flow?: Flow; flows: Record<string, Flow> } {
  const flow = script === undefined ? undefined : workflowFlow(script);
  const flows: Record<string, Flow> = {};
  const todo = [...startedIn(flow?.nodes ?? [], new Set(Object.values(record.nested ?? {}).map((child) => child.workflow)))];
  for (let name = todo.shift(); name !== undefined; name = todo.shift()) {
    const text = texts[name];
    if (flows[name] || text === undefined) continue;
    flows[name] = workflowFlow(text);
    todo.push(...startedIn(flows[name]!.nodes, new Set()));
  }
  return { ...(flow ? { flow } : {}), flows };
}

/** The Claude Code and Codex versions the run's steps ran on. */
function programsOf(record: RunRecord): RunPage["programs"] {
  const out: Partial<Record<Harness, { version?: string }>> = {};
  for (const [program, used] of Object.entries(record.programs ?? {})) {
    if (program === "claude" || program === "codex") out[program] = used.version ? { version: used.version } : {};
  }
  return Object.keys(out).length ? out : undefined;
}

/** The runs that steps of the run started, oldest first, each with the label of the session that
 *  started it when its record names one. */
function childRunsOf(paths: HomePaths, id: string): ChildRun[] {
  return listRuns(paths, { records: childRuns(paths, id) }).map((view) => {
    const { workflow, status, statusText } = runRow(view);
    const session = view.record.startedBySession?.label;
    return { id: view.record.runId, workflow, status, statusText, ...(session === undefined ? {} : { startedBy: session }) };
  });
}

/** One run whole: its row, where it works, its steps, questions, nested runs, child runs and
 *  graphs, the run that started it, and the actions that fit its state. */
export function runPage(paths: HomePaths, id: string): RunPage {
  const detail = runDetail(paths, id);
  const { record } = detail;
  const row = runRow(detail);
  const texts = runTexts(paths, record);
  const nested: NestedRun[] = Object.entries(record.nested ?? {}).map(([child, run]) => ({
    id: child,
    parent: run.parent,
    workflow: run.workflow,
    ...(run.label ? { label: run.label } : {}),
    ...(run.branch ? { branch: run.branch } : {}),
  }));
  const pauseReason = pauseReasonOf(detail);
  const programs = programsOf(record);
  const can = runActions(detail);
  const children = childRunsOf(paths, id);
  const session = record.startedBySession?.label;
  return {
    ...row,
    cwd: record.cwd,
    place: record.place,
    ...(record.branch ? { branch: record.branch } : {}),
    ...(record.worktree ? { worktree: record.worktree } : {}),
    args: record.args,
    ...(record.defaultModel ? { model: record.defaultModel } : {}),
    ...(record.budget ? { budget: record.budget } : {}),
    ...(pauseReason ? { pauseReason } : {}),
    ...(detail.pause?.resumeAt ? { resumesAt: detail.pause.resumeAt.toISOString() } : {}),
    ...(detail.failure ? { failure: detail.failure } : {}),
    ...(detail.result === undefined ? {} : { result: detail.result }),
    questions: detail.questions.map((question) => questionOf(question, record)),
    steps: stepsOf(detail, runState(detail), callRecords(paths, record.runId)),
    ...(detail.engineState?.rooms?.length ? { rooms: detail.engineState.rooms } : {}),
    nested,
    ...(children.length ? { childRuns: children } : {}),
    ...(record.startedByRun ? { startedBy: { run: record.startedByRun, ...(session === undefined ? {} : { session }) } } : {}),
    ...flowsOf(texts.script, texts.workflows, record),
    can: { ...can, resumeChoice: can.resume && texts.changed.length > 0, rerun: true },
    ...(record.rerunOf ? { rerunOf: record.rerunOf } : {}),
    ...(programs ? { programs } : {}),
  };
}

/** An activity entry in the page's words. A message sous tell sent is a note. A subagent's line keeps its id. */
function activityOf(line: { seq: number; at: string; kind: string; text: string; tool?: string; subagent?: string }): Activity {
  const kind = line.kind === "tell" ? "note" : (line.kind as Activity["kind"]);
  return { seq: line.seq, at: line.at, kind, text: line.text, ...(line.tool ? { tool: line.tool } : {}), ...(line.subagent === undefined ? {} : { subagent: line.subagent }) };
}

/** Whom a say named: "all", or its labels each once. None for another tool, or a `to` that is neither. */
function sayTo(tool: string, args: unknown): SousCall["to"] {
  const to = tool === "say" && args !== null && typeof args === "object" ? (args as { to?: unknown }).to : undefined;
  if (to === "all") return to;
  return Array.isArray(to) && to.every((label) => typeof label === "string") ? [...new Set(to)] : undefined;
}

/** A call to sous's tools in the page's words. A call of the person's joined session is marked. */
function sousCallOf(made: NonNullable<CallRecord["toolCalls"]>[number], joined: boolean): SousCall {
  const { reply } = made;
  const to = sayTo(made.tool, made.args);
  return {
    tool: made.tool,
    args: made.args,
    turn: made.turn,
    accepted: reply.accepted,
    ...(reply.accepted ? {} : { code: reply.code }),
    text: reply.text,
    ...(joined ? { joined: true as const } : {}),
    ...(made.subagent === undefined ? {} : { subagent: made.subagent }),
    ...(to === undefined ? {} : { to }),
  };
}

type EngineDelivery = NonNullable<CallRecord["deliveries"]>[number];

/** A message in the page's words: its sender's session by its label, and a subagent that sent it
 *  with its type when a record of a call in the sender's run names it. */
function deliveryOf({ id, from, text, result }: EngineDelivery, records: readonly CallRecord[]): Delivery {
  const subagentType = from.kind === "agent" && from.subagent !== undefined ? records.flatMap((one) => (one.scope === from.session.scope ? (one.subagents ?? []) : [])).find((one) => one.id === from.subagent)?.type : undefined;
  const sender = from.kind === "person" ? from : { ...from, session: from.session.label, ...(subagentType === undefined ? {} : { subagentType }) };
  return { id, from: sender, text, ...(result === undefined ? {} : { result }) };
}

/** The calls to sous's tools of a step call's record: the agent's own, then those of the session the person stepped into. */
const sousCallsOf = (record: CallRecord | undefined): SousCall[] => [...(record?.toolCalls ?? []).map((made) => sousCallOf(made, false)), ...(record?.joined ?? []).map((made) => sousCallOf(made, true))];

/** One call of a step whole, by its name in the log, the last call unless `call` names one. The last
 *  call also has the messages to its session that no turn read. One is read by no turn when no
 *  turn can read it any more: the run is over, with no worker and an end status, or it is a
 *  child's message its parent had not read when the parent's step ended (DESIGN "Children"). Any
 *  other waits for a turn, whatever the step's status, since the session's next send may read it. */
export function stepDetail(paths: HomePaths, runId: string, name: string, call?: number): StepDetail {
  const view = stepView(paths, runId, name, { full: true, ...(call === undefined ? {} : { call }) });
  const run = readRun(paths, runId);
  const label = view.step.slice(scopePrefix(run.record.runId, view.scope, run.record.nested).length);
  const status = stepStatus(view.status, view.scope, label, runState(run));
  const durationMs = durationOf(view.startedAt, view.endedAt);
  const records = callRecords(paths, run.record.runId);
  const record = view.callIndex === undefined ? undefined : records.find((one) => one.scope === view.scope && one.callIndex === view.callIndex);
  const sousCalls = sousCallsOf(record);
  // What no turn of the session read shows on its last call.
  const unread = view.call === view.calls ? unreadMessages(paths, run.record.runId).filter(({ message }) => message.to.scope === view.scope && message.to.label === label) : [];
  const over = !workerRuns(run) && ENDED.has(statusOf(run));
  const lost = unread.filter((one) => over || one.late).map(({ message }) => deliveryOf(message, records));
  const waiting = unread.filter((one) => !over && !one.late).map(({ message }) => deliveryOf(message, records));
  return {
    name: view.step,
    scope: view.scope,
    call: view.call,
    calls: view.calls,
    kind: view.kind,
    status,
    ...(view.model ? { model: view.model } : {}),
    ...(view.startedAt ? { startedAt: view.startedAt } : {}),
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(view.tokens ? { tokens: view.tokens } : {}),
    ...(view.prompt === undefined ? {} : { prompt: view.prompt }),
    ...(view.command === undefined ? {} : { command: view.command }),
    ...(view.output === undefined ? {} : { output: view.output }),
    ...(view.result === undefined ? {} : { result: view.result }),
    ...(view.failure === undefined ? {} : { failure: view.failure }),
    ...(view.session ? { session: view.session } : {}),
    activity: view.activity.map(activityOf),
    ...(sousCalls.length ? { sousCalls } : {}),
    ...(record?.subagents?.length ? { subagents: record.subagents.map((one) => ({ ...one })) } : {}),
    ...(record?.deliveries?.length ? { deliveries: record.deliveries.map((one) => deliveryOf(one, records)) } : {}),
    ...(lost.length ? { unread: lost } : {}),
    ...(waiting.length ? { waiting } : {}),
  };
}
