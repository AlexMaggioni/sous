// The views of a run (design 17.4): the RunRow a list shows and the RunView of one run, built from
// the run's files. The record gives the status and the result, state.json where the root frame is,
// each entry.json its times and its exit, each out/ folder the artifacts (artifacts.ts), events.jsonl
// the events and the scripts, and the transcript of the entry at work what it does now (now.ts).
// A question or an approval waits until the person's answer or choice is in the events. The server
// answers the views as they are.

import type { EntryView, EventView, ExitView, FrameView, RunRow, RunsQuery, RunView, ScriptView, StepView, Waits } from "@sous-run/sdk";
import { artifactsOf, entryArtifactViews, inputArtifacts } from "./artifacts.js";
import { readEntry, readMessage, transcriptTail, type EntryFile } from "./entries.js";
import { Missing } from "./errors.js";
import { readEvents } from "./events.js";
import type { HomePaths } from "./home.js";
import { plain } from "./markdown.js";
import { openApproval } from "./move.js";
import { nowLine } from "./now.js";
import type { Plan, PlanStep } from "./plan.js";
import type { RunRecord } from "./record.js";
import { shownStatus } from "./runs.js";
import { stepOf, type EntryState, type RunState } from "./state.js";
import { listRuns, readRecord, readState, runPaths, type RunPaths } from "./store.js";

type Shown = ReturnType<typeof shownStatus>;

/** The root frame's agent entry at work or asking, the one a tell reaches: none once it handed off. */
function reachable(plan: Plan, state: RunState): EntryState | undefined {
  const current = state.frames[""]?.current;
  return current && !current.handed && stepOf(plan, current.step)?.kind === "agent" ? current : undefined;
}

/** A step's exits, each with how many of its entries took it. */
function exitViews(step: PlanStep, taken: Array<string | undefined>): ExitView[] {
  return step.exits.map((exit) => ({
    name: exit.name,
    to: exit.to,
    ...(exit.when ? { when: exit.when } : {}),
    taken: taken.filter((one) => one === exit.name).length,
  }));
}

/**
 * The approval that waits for the person's choice, with its text, its exits and the artifacts of
 * its inputs. It waits since the run entered its step.
 */
function openChoice(run: RunPaths, plan: Plan, state: RunState, events: EventView[]): Waits | undefined {
  const entry = openApproval(plan, state, events);
  if (!entry) return undefined;
  const step = stepOf(plan, entry.step)!;
  const taken: Array<string | undefined> = [];
  for (let n = 1; n <= (state.frames[""]?.counts[step.id] ?? 0); n++) taken.push(readEntry(run, `${step.id}.${n}`)?.exit);
  const since = readEntry(run, entry.path)?.startedAt ?? "";
  return { kind: "approval", entry: entry.path, text: step.kind === "approval" ? step.text : "", since, exits: exitViews(step, taken), artifacts: inputArtifacts(run, plan, entry.path) };
}

/**
 * The question that waits for the person, with the time of its event, the avatar and name of the
 * agent whose entry it is (decision 102), and from "sous" for the one sous asks (decision 107),
 * unless the person's answer is in the events already and the worker has not taken it in yet.
 * state.json names the question before events.jsonl has it, so its time may come from the events
 * the state holds to append, or failing those from when the entry started.
 */
function openQuestion(run: RunPaths, plan: Plan, state: RunState, events: EventView[]): Waits | undefined {
  const current = state.frames[""]?.current;
  if (current?.asked?.to !== "person") return undefined;
  const answered = events.some((event) => event.kind === "answer" && event.entry === current.path && event.seq > state.seen);
  if (answered) return undefined;
  const seq = current.asked.seq;
  const since = [...events, ...(state.outbox ?? [])].find((event) => event.seq === seq)?.at ?? readEntry(run, current.path)?.startedAt ?? "";
  const step = stepOf(plan, current.step);
  const agent = step?.kind === "agent" ? step.settings : undefined;
  return {
    kind: "question",
    entry: current.path,
    text: current.asked.text,
    since,
    ...(current.asked.from ? { from: current.asked.from } : {}),
    ...(agent ? { avatar: agent.avatar } : {}),
    ...(agent?.agent === undefined ? {} : { agent: agent.agent }),
  };
}

/** The first line of a run's result or reason, its Markdown marks out, as a row shows it. */
const firstLine = (text: string) => plain(text).trim().split("\n")[0]!.trim();

/** The row of a run, from its record, its state and its events. */
function rowOf(run: RunPaths, record: RunRecord, state: RunState, events: EventView[]): RunRow {
  const status = shownStatus(record);
  const live = status === "running" || status === "waiting";
  const waits = live ? [openQuestion(run, record.plan, state, events) ?? openChoice(run, record.plan, state, events)].filter((one) => one !== undefined) : [];
  const current = state.frames[""]?.current;
  const step = current && stepOf(record.plan, current.step);
  const atWork = status === "running" && current && current.asked?.to !== "person" && step?.kind !== "approval";
  const agent = atWork && step?.kind === "agent" ? step : undefined;
  return {
    id: record.id,
    status,
    title: record.title,
    project: record.projectDir,
    ...(record.workflow ? { workflow: record.workflow.name } : {}),
    createdAt: record.createdAt,
    ...(record.endedAt ? { endedAt: record.endedAt } : {}),
    waits,
    at: atWork ? [current.path] : [],
    ...(agent ? { avatar: agent.settings.avatar, now: nowLine(transcriptTail(run, current!.path), current!.turn) } : {}),
    ...(record.limit ? { limit: record.limit } : {}),
    ...(record.result ? { result: firstLine(record.result) } : {}),
    ...(record.reason ? { reason: firstLine(record.reason) } : {}),
  };
}

/** The rows of the home's runs, the newest first, with only those of the query's project and status. */
export function runRows(home: HomePaths, query: RunsQuery = {}): RunRow[] {
  const rows: RunRow[] = [];
  for (const record of listRuns(home)) {
    if (query.project !== undefined && record.projectDir !== query.project) continue;
    const run = runPaths(home, record.id);
    const row = rowOf(run, record, readState(run), readEvents(run));
    if (query.status === undefined || row.status === query.status) rows.push(row);
  }
  return rows;
}

/** The state of the frame's current entry, by the run's status. An approval's entry waits for the person. */
function currentState(status: Shown, step: PlanStep, entry: EntryState): EntryView["state"] {
  if (status === "running") return entry.asked?.to === "person" || (step.kind === "approval" && !entry.handed) ? "waiting" : "running";
  if (status === "interrupted") return "stopped";
  return status;
}

/** The script of a script event, as the views show it. */
const scriptOf = (event: Extract<EventView, { kind: "script" }>): ScriptView => ({
  entry: event.entry ?? "",
  phase: event.phase,
  command: event.command,
  code: event.code,
  ms: event.ms,
  ...(event.changed ? { changed: true as const } : {}),
  ...(event.problems ? { problems: event.problems } : {}),
});

/** What a view of a step reads: the run's files and where its root frame is. */
interface Seen {
  run: RunPaths;
  state: RunState;
  status: Shown;
  scripts: ScriptView[];
}

/** The view of one entry from its entry.json. */
function entryView(seen: Seen, step: PlanStep, n: number, file: EntryFile): EntryView {
  const path = `${step.id}.${n}`;
  const root = seen.state.frames[""]!;
  const current = root.current?.path === path ? root.current : undefined;
  const state = file.endedAt ? "done" : current ? currentState(seen.status, step, current) : "stopped";
  const message = readMessage(seen.run, path);
  const session = file.session ?? (current && step.kind === "agent" ? root.sessions[step.session]?.id : undefined);
  return {
    path,
    entry: n,
    state,
    startedAt: file.startedAt,
    ...(file.endedAt ? { endedAt: file.endedAt } : {}),
    ...(file.from ? { from: file.from } : {}),
    ...(file.exit ? { exit: file.exit } : {}),
    ...(message !== undefined ? { message } : {}),
    ...(session ? { sessionId: session } : {}),
    turns: file.turns,
    artifacts: entryArtifactViews(seen.run, path),
    scripts: seen.scripts.filter((script) => script.entry === path),
    frames: [],
  };
}

/** The view of a step of the root frame, with its entries. */
function stepView(seen: Seen, step: PlanStep): StepView {
  const count = seen.state.frames[""]?.counts[step.id] ?? 0;
  const entries: EntryView[] = [];
  for (let n = 1; n <= count; n++) {
    const file = readEntry(seen.run, `${step.id}.${n}`);
    if (file) entries.push(entryView(seen, step, n, file));
  }
  return stepWith(step, entries);
}

/** The view of a step with these entries. */
function stepWith(step: PlanStep, entries: EntryView[]): StepView {
  const exits = exitViews(step, entries.map((entry) => entry.exit));
  const settings = step.kind === "agent" ? step.settings : undefined;
  return {
    id: step.id,
    kind: step.kind,
    ...(settings?.agent ? { agent: settings.agent } : {}),
    ...(settings ? { avatar: settings.avatar, harness: settings.harness } : {}),
    ...(settings?.model ? { model: settings.model } : {}),
    ...(settings?.effort ? { effort: settings.effort } : {}),
    exits,
    ...(step.maxEntries !== undefined ? { maxEntries: step.maxEntries } : {}),
    state: entries.at(-1)?.state ?? "idle",
    entries,
  };
}

/** The steps of a plan as the graph of a run that has not started: each idle, with no entries (the catalog's workflow view). */
export const idleSteps = (plan: Plan): StepView[] => plan.steps.map((step) => stepWith(step, []));

/** The view of run `id`, built from its files. A run that does not exist is a Problem. */
export function runView(home: HomePaths, id: string): RunView {
  const run = runPaths(home, id);
  const record = readRecord(run);
  if (!record) throw new Missing(`There is no run ${id}.`);
  const state = readState(run);
  const events = readEvents(run);
  const status = shownStatus(record);
  const scripts = events.flatMap((event) => (event.kind === "script" ? [scriptOf(event)] : []));
  const seen: Seen = { run, state, status, scripts };
  const frame: FrameView = {
    path: "",
    kind: "root",
    workflow: record.workflow?.name ?? record.plan.name,
    ended: state.frames[""]?.ended !== undefined || record.status === "stopped",
    steps: record.plan.steps.map((step) => stepView(seen, step)),
  };
  return {
    ...rowOf(run, record, state, events),
    folder: record.folder,
    place: record.place,
    ...(record.branch ? { branch: record.branch } : {}),
    inputs: record.inputs,
    handsOff: record.handsOff === true,
    frame,
    events,
    ...(record.result !== undefined ? { result: record.result } : {}),
    ...(record.reason !== undefined ? { reason: record.reason } : {}),
    artifacts: artifactsOf(run),
    scripts,
    can: {
      tell: status !== "done" && reachable(record.plan, state) !== undefined,
      approve: status !== "done" && openApproval(record.plan, state, events) !== undefined,
      stop: status === "running" || status === "waiting" || status === "interrupted",
      resume: status === "failed" || status === "stopped" || status === "interrupted" || status === "blocked",
      discard: status !== "running",
    },
  };
}
