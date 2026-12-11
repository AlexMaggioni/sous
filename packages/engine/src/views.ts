// The views of a run (design 17.4): the RunRow a list shows and the RunView of one run, built from
// the run's files. The record gives the status and the result, state.json where the root frame is,
// each entry.json its times and its exit, and events.jsonl the events and the scripts. The server
// answers them as they are, and the dev command prints them.

import type { EntryView, EventView, ExitView, FrameView, RunRow, RunsQuery, RunView, ScriptView, StepView, Waits } from "@sous-run/sdk";
import { readEntry, readMessage, type EntryFile } from "./entries.js";
import { Problem } from "./errors.js";
import { readEvents } from "./events.js";
import type { HomePaths } from "./home.js";
import type { PlanStep } from "./plan.js";
import type { RunRecord } from "./record.js";
import { shownStatus } from "./runs.js";
import type { EntryState, RunState } from "./state.js";
import { listRuns, readRecord, readState, runPaths, type RunPaths } from "./store.js";

type Shown = ReturnType<typeof shownStatus>;

/** The root frame's entry at work or asking, the one a tell reaches: none once it handed off. */
function reachable(state: RunState): EntryState | undefined {
  const current = state.frames[""]?.current;
  return current && !current.handed ? current : undefined;
}

/**
 * The question that waits for the person, unless the person's answer is in the events already and
 * the worker has not taken it in yet.
 */
function openQuestion(state: RunState, events: EventView[]): Waits | undefined {
  const current = state.frames[""]?.current;
  if (current?.asked?.to !== "person") return undefined;
  const answered = events.some((event) => event.kind === "answer" && event.entry === current.path && event.seq > state.seen);
  return answered ? undefined : { kind: "question", entry: current.path, text: current.asked.text };
}

/** The row of a run, from its record, its state and its events. */
function rowOf(record: RunRecord, state: RunState, events: EventView[]): RunRow {
  const status = shownStatus(record);
  const question = status === "running" || status === "waiting" ? openQuestion(state, events) : undefined;
  const current = state.frames[""]?.current;
  return {
    id: record.id,
    status,
    title: record.title,
    project: record.projectDir,
    ...(record.workflow ? { workflow: record.workflow.name } : {}),
    createdAt: record.createdAt,
    ...(record.endedAt ? { endedAt: record.endedAt } : {}),
    waits: question ? [question] : [],
    at: status === "running" && current && current.asked?.to !== "person" ? [current.path] : [],
    ...(record.limit ? { limit: record.limit } : {}),
  };
}

/** The rows of the home's runs, the newest first, with only those of the query's project and status. */
export function runRows(home: HomePaths, query: RunsQuery = {}): RunRow[] {
  const rows: RunRow[] = [];
  for (const record of listRuns(home)) {
    if (query.project !== undefined && record.projectDir !== query.project) continue;
    const run = runPaths(home, record.id);
    const row = rowOf(record, readState(run), readEvents(run));
    if (query.status === undefined || row.status === query.status) rows.push(row);
  }
  return rows;
}

/** The state of the frame's current entry, by the run's status. */
function currentState(status: Shown, entry: EntryState): EntryView["state"] {
  if (status === "running") return entry.asked?.to === "person" ? "waiting" : "running";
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
  const state = file.endedAt ? "done" : current ? currentState(seen.status, current) : "stopped";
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
    artifacts: [],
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
  const exits: ExitView[] = step.exits.map((exit) => ({
    name: exit.name,
    to: exit.to,
    ...(exit.when ? { when: exit.when } : {}),
    taken: entries.filter((entry) => entry.exit === exit.name).length,
  }));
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

/** The view of run `id`, built from its files. A run that does not exist is a Problem. */
export function runView(home: HomePaths, id: string): RunView {
  const run = runPaths(home, id);
  const record = readRecord(run);
  if (!record) throw new Problem(`There is no run ${id}.`);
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
    ...rowOf(record, state, events),
    folder: record.folder,
    place: record.place,
    ...(record.branch ? { branch: record.branch } : {}),
    inputs: record.inputs,
    handsOff: record.handsOff === true,
    frame,
    events,
    ...(record.result !== undefined ? { result: record.result } : {}),
    ...(record.reason !== undefined ? { reason: record.reason } : {}),
    artifacts: [],
    scripts,
    can: {
      tell: status !== "done" && reachable(state) !== undefined,
      approve: false,
      stop: status === "running" || status === "waiting" || status === "interrupted",
      resume: status === "failed" || status === "stopped" || status === "interrupted" || status === "blocked",
      discard: status !== "running",
    },
  };
}
