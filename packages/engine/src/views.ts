// The views of a run (design 17.4): the RunRow a list shows and the RunView of one run, built from
// the run's files. The record gives the status and the result, state.json where each frame is,
// each entry.json its times and its exit, each out/ folder the artifacts (artifacts.ts), events.jsonl
// the events and the scripts, and the transcript of the entry at work what it does now (now.ts).
// A question or an approval waits until the person's answer or choice is in the events. The server
// answers the views as they are. A view reads state.json before events.jsonl and adds the events of
// the state's last change that the file lacks (events.ts), so a view that shows a wait also shows
// its event.
//
// A workflow step's entry holds its child frame in `frames`, with the child's steps and entries by
// their paths. While its child runs, the workflow step's entry shows the state of the child's
// current entry, so a question inside the child shows as waiting there too. The run's `at` lists
// the entries at work in any frame, and a workflow step's entry is not one of them.
//
// An agent step's entry holds the frames of the helpers it started (8.3) in `frames`, each with
// why it started, in the order they started. A helper that waits for the person's approval waits
// as an approval does, by its frame path, with the exits approve and refuse.
//
// A parallel step's entry holds a frame per branch in `frames`, in the plan's order (8.2). While its
// branches run, it shows running while any branch's entry works, and waiting once every branch that
// has not ended waits. Like a workflow step's entry, it is never in `at`, and neither is an entry
// whose frame is blocked while the other frames go on.

import type { EntryView, EventView, ExitView, FrameView, RunRow, RunsQuery, RunView, ScriptView, StepView, Waits } from "@sous-run/sdk";
import { join } from "node:path";
import { artifactsOf, entryArtifactViews, inputArtifacts, resultsOf } from "./artifacts.js";
import { readEntry, readMessage, transcriptTail, type EntryFile } from "./entries.js";
import { Missing } from "./errors.js";
import { eventsOf } from "./events.js";
import type { HomePaths } from "./home.js";
import { plain } from "./markdown.js";
import { helperApprovals } from "./helpers.js";
import { openApprovals } from "./move.js";
import { nowLine } from "./now.js";
import type { Plan, PlanStep } from "./plan.js";
import type { RunRecord } from "./record.js";
import { shownStatus } from "./runs.js";
import { currentEntries, entryAt, frameKind, frameOf, inFrame, stepAt, type EntryState, type RunState } from "./state.js";
import { listRuns, readRecord, readState, runPaths, type RunPaths } from "./store.js";

type Shown = ReturnType<typeof shownStatus>;

/** True when the entry blocked the run at a cap or as a script step that failed, while other frames may still go on. */
const isBlocked = (state: RunState, entry: EntryState): boolean => entry.blocked !== undefined || state.frames[frameOf(entry.path)]?.blocked?.from === entry.path;

/** The agent entries at work or asking in any frame, those a tell reaches: none once it handed off. */
function reachable(plan: Plan, state: RunState): EntryState[] {
  return currentEntries(state).filter((entry) => !entry.handed && stepAt(plan, entry.path)?.kind === "agent");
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
 * The approvals that wait for the person's choice, each with its text, its exits as its frame took
 * them, and the artifacts of its inputs. One waits since the run entered its step.
 */
function openChoices(run: RunPaths, plan: Plan, state: RunState, events: EventView[]): Waits[] {
  const steps = openApprovals(plan, state, events).map((entry): Waits => {
    const step = stepAt(plan, entry.path)!;
    const frame = frameOf(entry.path);
    const taken: Array<string | undefined> = [];
    for (let n = 1; n <= (state.frames[frame]?.counts[step.id] ?? 0); n++) taken.push(readEntry(run, inFrame(frame, `${step.id}.${n}`))?.exit);
    const since = readEntry(run, entry.path)?.startedAt ?? "";
    return { kind: "approval", entry: entry.path, text: step.kind === "approval" ? step.text : "", since, exits: exitViews(step, taken), artifacts: inputArtifacts(run, plan, entry.path) };
  });
  const helpers = helperApprovals(state, events).map((path): Waits => {
    const starter = frameOf(path);
    const asked = [...events].reverse().find((event) => event.kind === "approval" && event.helper === path);
    const exits = [
      { name: "approve", to: path, taken: 0 },
      { name: "refuse", to: starter, taken: 0 },
    ];
    return { kind: "approval", entry: path, text: asked?.kind === "approval" ? asked.text : "", since: asked?.at ?? "", exits, artifacts: [] };
  });
  return [...steps, ...helpers];
}

/**
 * The questions that wait for the person, one per frame at most, each with the time of its event,
 * the avatar and name of the agent whose entry it is (decision 102), and from "sous" for the one
 * sous asks (decision 107), unless the person's answer is in the events already and the worker has
 * not taken it in yet. Its time is its event's, or failing that when the entry started.
 */
function openQuestions(run: RunPaths, plan: Plan, state: RunState, events: EventView[]): Waits[] {
  return currentEntries(state).flatMap((current): Waits[] => {
    if (current.asked?.to !== "person") return [];
    const answered = events.some((event) => event.kind === "answer" && event.entry === current.path && event.seq > state.seen);
    if (answered) return [];
    const seq = current.asked.seq;
    const since = events.find((event) => event.seq === seq)?.at ?? readEntry(run, current.path)?.startedAt ?? "";
    const step = stepAt(plan, current.path);
    const agent = step?.kind === "agent" ? step.settings : undefined;
    return [
      {
        kind: "question",
        entry: current.path,
        text: current.asked.text,
        since,
        ...(current.asked.from ? { from: current.asked.from } : {}),
        ...(agent ? { avatar: agent.avatar } : {}),
        ...(agent?.agent === undefined ? {} : { agent: agent.agent }),
      },
    ];
  });
}

/** The first line of a run's result or reason, its Markdown marks out, as a row shows it. */
const firstLine = (text: string) => plain(text).trim().split("\n")[0]!.trim();

/** The row of a run, from its record, its state and its events as that state knows them (eventsOf). */
function rowOf(run: RunPaths, record: RunRecord, state: RunState, events: EventView[]): RunRow {
  const status = shownStatus(record);
  const live = status === "running" || status === "waiting";
  const waits = live ? [...openQuestions(run, record.plan, state, events), ...openChoices(run, record.plan, state, events)] : [];
  // A workflow step's or a parallel step's entry is at work through its child frames' entries.
  const atWork =
    status !== "running"
      ? []
      : currentEntries(state).filter((entry) => entry.asked?.to !== "person" && !isBlocked(state, entry) && !["approval", "workflow", "parallel"].includes(stepAt(record.plan, entry.path)?.kind ?? ""));
  const first = atWork.find((entry) => stepAt(record.plan, entry.path)?.kind === "agent");
  const agent = first && stepAt(record.plan, first.path);
  return {
    id: record.id,
    status,
    title: record.title,
    project: record.projectDir,
    ...(record.workflow ? { workflow: record.workflow.name } : {}),
    createdAt: record.createdAt,
    ...(record.endedAt ? { endedAt: record.endedAt } : {}),
    waits,
    at: atWork.map((entry) => entry.path),
    ...(first && agent?.kind === "agent" ? { avatar: agent.settings.avatar, now: nowLine(transcriptTail(run, first.path), first.turn) } : {}),
    ...(record.limit ? { limit: record.limit } : {}),
    ...(record.result ? { result: firstLine(record.result) } : {}),
    ...(record.reason ? { reason: firstLine(record.reason) } : {}),
    ...(record.tags ? { tags: record.tags } : {}),
  };
}

/** True when the record has every tag of `tags`, with its value. */
const hasTags = (record: RunRecord, tags: Record<string, string>): boolean => Object.entries(tags).every(([key, value]) => record.tags !== undefined && Object.hasOwn(record.tags, key) && record.tags[key] === value);

/** The rows of the home's runs, the newest first, with only those of the query's project and status, and with every tag it names. */
export function runRows(home: HomePaths, query: RunsQuery = {}): RunRow[] {
  const rows: RunRow[] = [];
  for (const record of listRuns(home)) {
    if (query.project !== undefined && record.projectDir !== query.project) continue;
    if (query.tags !== undefined && !hasTags(record, query.tags)) continue;
    const run = runPaths(home, record.id);
    const state = readState(run);
    const row = rowOf(run, record, state, eventsOf(run, state));
    if (query.status === undefined || row.status === query.status) rows.push(row);
  }
  return rows;
}

/**
 * The state of a frame's current entry, by the run's status. An approval's entry waits for the
 * person, and an entry whose frame is blocked shows blocked while other frames go on. A workflow
 * step's entry has the state of its child frame's current entry while that runs. A parallel step's
 * entry runs while any branch's current entry does, or a branch has not started, and else has the
 * state its branches share, or blocked when one is.
 */
function currentState(seen: Seen, step: PlanStep, entry: EntryState): EntryView["state"] {
  const { status } = seen;
  if (status === "running" && step.kind === "workflow") return childState(seen, entry.path);
  if (status === "running" && step.kind === "parallel") {
    const states = step.branches.flatMap((branch) => {
      const frame = seen.state.frames[inFrame(entry.path, branch.id)];
      return frame?.ended ? [] : [frame ? childState(seen, inFrame(entry.path, branch.id)) : "running"];
    });
    if (states.includes("running")) return "running";
    return states.includes("blocked") ? "blocked" : (states[0] ?? "running");
  }
  if (status === "running" && isBlocked(seen.state, entry)) return "blocked";
  if (status === "running") return entry.asked?.to === "person" || (step.kind === "approval" && !entry.handed) ? "waiting" : "running";
  // A run that waits for a slot does no work, as one whose worker ended.
  if (status === "interrupted" || status === "queued") return "stopped";
  return status;
}

/** The state of the current entry of the child frame `frame`, or running before it has one. */
function childState(seen: Seen, frame: string): EntryView["state"] {
  const child = seen.state.frames[frame]?.current;
  const inner = child && stepAt(seen.plan, child.path);
  return inner ? currentState(seen, inner, child) : "running";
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

/** What a view of a step reads: the run's files, its plan, and where each frame is. */
interface Seen {
  run: RunPaths;
  plan: Plan;
  state: RunState;
  status: Shown;
  /** True when the record says stopped, so every frame shows ended. */
  stopped: boolean;
  scripts: ScriptView[];
}

/** The view of a frame: its plan's steps, with the entries the frame made of each. */
function frameView(seen: Seen, path: string, plan: Plan, workflow = plan.name): FrameView {
  const why = frameKind(path) === "helper" ? seen.state.helpers?.[path]?.why : undefined;
  return {
    path,
    kind: frameKind(path),
    workflow,
    ...(why === undefined ? {} : { why }),
    ended: seen.state.frames[path]?.ended !== undefined || seen.stopped,
    steps: plan.steps.map((step) => stepView(seen, path, step)),
  };
}

/** The view of one entry of the frame `frame` from its entry.json. */
function entryView(seen: Seen, frame: string, step: PlanStep, n: number, file: EntryFile): EntryView {
  const path = inFrame(frame, `${step.id}.${n}`);
  const current = entryAt(seen.state, path);
  const state = file.endedAt ? "done" : current ? currentState(seen, step, current) : "stopped";
  const message = readMessage(seen.run, path);
  const session = file.session ?? (current && step.kind === "agent" ? seen.state.frames[frame]?.sessions[step.session]?.id : undefined);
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
    frames: framesOf(seen, path, step),
  };
}

/** The child frames of an entry: a workflow step's one, a parallel step's branches in the plan's order, or the helpers an agent step's entry started. */
function framesOf(seen: Seen, path: string, step: PlanStep): FrameView[] {
  if (step.kind === "workflow") return [frameView(seen, path, step.plan)];
  if (step.kind === "parallel") return step.branches.map((branch) => frameView(seen, inFrame(path, branch.id), branch.plan));
  return helperFrames(seen, path);
}

/** The frames of the helpers an entry started, in the order they started, those the person refused left out. */
function helperFrames(seen: Seen, entry: string): FrameView[] {
  return Object.entries(seen.state.helpers ?? {}).flatMap(([path, helper]) => {
    const plan = seen.plan.helpers?.[path];
    return frameOf(path) === entry && helper.over !== "refused" && plan ? [frameView(seen, path, plan)] : [];
  });
}

/** The view of a step of the frame `frame`, with its entries there. */
function stepView(seen: Seen, frame: string, step: PlanStep): StepView {
  const count = seen.state.frames[frame]?.counts[step.id] ?? 0;
  const entries: EntryView[] = [];
  for (let n = 1; n <= count; n++) {
    const file = readEntry(seen.run, inFrame(frame, `${step.id}.${n}`));
    if (file) entries.push(entryView(seen, frame, step, n, file));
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
  const events = eventsOf(run, state);
  const status = shownStatus(record);
  const scripts = events.flatMap((event) => (event.kind === "script" ? [scriptOf(event)] : []));
  const seen: Seen = { run, plan: record.plan, state, status, stopped: record.status === "stopped", scripts };
  const frame = frameView(seen, "", record.plan, record.workflow?.name ?? record.plan.name);
  return {
    ...rowOf(run, record, state, events),
    folder: record.folder,
    place: record.place,
    ...(record.branch ? { branch: record.branch } : {}),
    ...(record.from ? { from: record.from } : {}),
    ...(record.attached ? { attached: record.attached.map((file) => ({ ...file, path: join(run.attached, file.name) })) } : {}),
    inputs: record.inputs,
    handsOff: record.handsOff === true,
    frame,
    events,
    ...(record.result !== undefined ? { result: record.result } : {}),
    ...(record.reason !== undefined ? { reason: record.reason } : {}),
    artifacts: artifactsOf(run),
    ...(record.plan.results ? { results: resultsOf(run, record.plan.results) } : {}),
    scripts,
    can: {
      tell: status !== "done" && reachable(record.plan, state).length > 0,
      approve: status !== "done" && (openApprovals(record.plan, state, events).length > 0 || helperApprovals(state, events).length > 0),
      stop: status === "queued" || status === "running" || status === "waiting" || status === "interrupted",
      resume: status === "failed" || status === "stopped" || status === "interrupted" || status === "blocked",
      discard: status !== "running",
    },
  };
}
