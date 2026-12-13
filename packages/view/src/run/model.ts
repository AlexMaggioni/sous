import type { EntryView, EventView, ExitView, FrameView, RunView, StepView } from "@sous-run/sdk";

// What the run view reads out of a RunView: the key of each step, the entry a step shows, the
// frames under an entry, which edge was taken last, and which events belong to a step or an edge.

/** A step's key: its id under its frame's path, such as "review.1/correctness/check". */
export const stepKey = (frame: Pick<FrameView, "path">, step: Pick<StepView, "id">): string => (frame.path ? `${frame.path}/${step.id}` : step.id);

/** The key of the step an entry or an event's entry belongs to: the path less its ".<n>". */
export const stepOfEntry = (entry: string): string => entry.replace(/\.\d+$/, "");

/** The key of a frame's done node. */
export const doneKey = (frame: string): string => `done:${frame}`;

/** The key of the node an exit of `frame` leads to: a step of that frame, or its done. */
export const targetKey = (frame: string, to: string): string => (to === "done" ? doneKey(frame) : frame ? `${frame}/${to}` : to);

/** The last part of a path: a step's id, a branch's name, or a helper's name less its "~". */
export const lastPart = (path: string): string => (path.split("/").at(-1) ?? path).replace(/^~/, "");

/** True when `path` is the entry `entry` itself or lies in one of its frames. */
const within = (path: string, entry: string): boolean => path === entry || path.startsWith(`${entry}/`);

/** True when `path`, an entry path or a frame path, lies under an entry of the step `key`. */
export function underStep(path: string, key: string): boolean {
  if (!path.startsWith(`${key}.`)) return false;
  const rest = path.slice(key.length + 1);
  return /^\d+(\/|$)/.test(rest);
}

/** The last item of `list` that passes `test`, as Array.findLast does (the page's lib is ES2022). */
export function lastOf<T, S extends T>(list: readonly T[], test: (item: T) => item is S): S | undefined;
export function lastOf<T>(list: readonly T[], test: (item: T) => boolean): T | undefined;
export function lastOf<T>(list: readonly T[], test: (item: T) => boolean): T | undefined {
  for (let i = list.length - 1; i >= 0; i--) if (test(list[i]!)) return list[i];
  return undefined;
}

/** The entries that hold the run's attention: those it is at, and those that wait for the person. */
export const activePaths = (run: Pick<RunView, "at" | "waits">): string[] => [...run.at, ...run.waits.map((wait) => wait.entry)];

/**
 * The entry of a step the graph shows open: the entry that holds an active path, else its last
 * entry with frames, else its last entry.
 */
export function shownEntry(step: StepView, active: readonly string[]): EntryView | undefined {
  return (
    step.entries.find((entry) => active.some((path) => within(path, entry.path))) ??
    lastOf(step.entries, (entry) => entry.frames.length > 0) ??
    step.entries.at(-1)
  );
}

/** Every frame of the run, the root first, then each entry's frames in order. */
export function allFrames(root: FrameView): FrameView[] {
  const out: FrameView[] = [];
  const walk = (frame: FrameView) => {
    out.push(frame);
    for (const step of frame.steps) for (const entry of step.entries) for (const child of entry.frames) walk(child);
  };
  walk(root);
  return out;
}

/** A step with its frame, found by its key. */
export interface Found {
  frame: FrameView;
  step: StepView;
}

/** The step of `key` anywhere in the run, or undefined. */
export function findStep(run: Pick<RunView, "frame">, key: string): Found | undefined {
  for (const frame of allFrames(run.frame)) {
    const step = frame.steps.find((s) => stepKey(frame, s) === key);
    if (step) return { frame, step };
  }
  return undefined;
}

/** The entry of `path` anywhere in the run, with its step and frame. */
export function findEntry(run: Pick<RunView, "frame">, path: string): (Found & { entry: EntryView }) | undefined {
  const found = findStep(run, stepOfEntry(path));
  const entry = found?.step.entries.find((e) => e.path === path);
  return found && entry ? { ...found, entry } : undefined;
}

/** One arrow of the graph: every exit of a step that leads to the same node. */
export interface ExitGroup {
  key: string;
  from: string;
  to: string;
  exits: ExitView[];
}

/** The exits of a frame's steps, one group per pair of steps, in file order. */
export function exitGroups(frame: FrameView): ExitGroup[] {
  const groups = new Map<string, ExitGroup>();
  for (const step of frame.steps) {
    const from = stepKey(frame, step);
    for (const exit of step.exits) {
      const to = targetKey(frame.path, exit.to);
      const key = `${from}>${to}`;
      const group = groups.get(key) ?? { key, from, to, exits: [] };
      group.exits.push(exit);
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

/** The edge an event took, from>to, when it is an entered event after an exit or a handoff to done. */
export function edgeOfEvent(event: EventView): string | undefined {
  if (event.kind === "entered" && event.from) return `${stepOfEntry(event.from)}>${targetKey(event.frame, event.step)}`;
  if (event.kind === "handoff" && event.to === "done") return `${stepOfEntry(event.entry)}>${doneKey(event.frame)}`;
  return undefined;
}

/** The edge the run took last, from>to, or undefined before any exit was taken. */
export function lastEdge(run: Pick<RunView, "events">): string | undefined {
  for (let i = run.events.length - 1; i >= 0; i--) {
    const edge = edgeOfEvent(run.events[i]!);
    if (edge) return edge;
  }
  return undefined;
}

/** The entry an event is about, or for an event of no entry, its frame's path. */
const pathOfEvent = (event: EventView): string => ("entry" in event && event.entry ? event.entry : event.frame);

/** What the thread shows: the events of a step, or of an edge, or all of them. */
export type ThreadFilter = { step: string } | { from: string; to: string } | null;

/** True when `event` belongs to `filter`. */
export function inFilter(event: EventView, filter: ThreadFilter): boolean {
  if (!filter) return true;
  if ("step" in filter) {
    const path = pathOfEvent(event);
    return underStep(path, filter.step) || (event.kind === "entered" && !!event.from && underStep(event.from, filter.step));
  }
  const edge = `${filter.from}>${filter.to}`;
  if (edgeOfEvent(event) === edge) return true;
  return event.kind === "handoff" && `${stepOfEntry(event.entry)}>${targetKey(event.frame, event.to)}` === edge;
}

/** The path of the frame an entry path lies in: the path less its last part. */
const frameOfEntry = (path: string): string => path.split("/").slice(0, -1).join("/");

/**
 * The message an entry got as it started: the handoff, the approval note, or the script's output
 * that led to it. The first entry of a workflow step's child frame, or of a parallel step's branch,
 * got what the workflow or parallel step's entry got (8.1 and 8.2).
 */
export function receivedOf(run: Pick<RunView, "events" | "frame">, entry: EntryView): string | undefined {
  if (!entry.from) {
    // A workflow step's child frame is its entry's path, and a branch's is the parallel step's entry and the branch's id.
    const frame = frameOfEntry(entry.path);
    const runner = findEntry(run, frame) ?? findEntry(run, frameOfEntry(frame));
    return runner?.step.kind === "workflow" || runner?.step.kind === "parallel" ? receivedOf(run, runner.entry) : undefined;
  }
  const handoff = lastOf(run.events, (e) => e.kind === "handoff" && e.entry === entry.from);
  if (handoff?.kind === "handoff") return handoff.message;
  const approved = lastOf(run.events, (e) => e.kind === "approved" && e.helper === undefined && e.entry === entry.from);
  if (approved?.kind === "approved") return approved.note;
  // A script step hands on with no handoff event, and its entry's message is its last output.
  return findEntry(run, entry.from)?.entry.message;
}

/** "1 entry" or "<n> entries". */
export const entriesWord = (n: number): string => (n === 1 ? "1 entry" : `${n} entries`);
