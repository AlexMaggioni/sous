import type { EntryView, ExitView, FrameView, StepView } from "@sous-run/sdk";
import { layoutTeam } from "../graph/layout.ts";
import { doneKey, exitGroups, lastPart, shownEntry, stepKey } from "./model.ts";

// The run's graph, laid out: each frame's steps in a column in file order with layoutTeam, an exit
// back on a lane on the left, an exit ahead on a lane on the right, and helpers beside the step that
// started them. A workflow or parallel step with child frames opens in place: its box holds its
// frames, a parallel step's branches side by side, each laid out the same way.

/** A box of the graph, in the graph's pixels. */
export interface RunNode {
  /** The step's key, `done:` and its frame's path, or `helper:` and the helper frame's path. */
  id: string;
  kind: "step" | "open" | "done" | "helper";
  x: number;
  y: number;
  w: number;
  h: number;
  /** The frame the box is in. */
  frame: FrameView;
  /** The step, for a step or an open step. */
  step?: StepView;
  /** The entry an open step shows, or a step's entry whose helper this is. */
  entry?: EntryView;
  /** The helper's frame. */
  helper?: FrameView;
}

/** An arrow of the graph: the exits of one step that lead to one node, or a helper's line. */
export interface RunEdge {
  /** from>to. */
  key: string;
  from: string;
  to: string;
  kind: "near" | "back" | "ahead" | "helper";
  /** The SVG path, in the coordinates of its frame, which `offset` moves into the graph's. */
  path: string;
  offset: { x: number; y: number };
  /** The middle of the label, in the graph's pixels. A helper's line has none. */
  label?: { x: number; y: number };
  exits: ExitView[];
}

/** A branch's name over its frame, in the graph's pixels. */
export interface Caption {
  key: string;
  text: string;
  x: number;
  y: number;
}

export interface RunLayout {
  nodes: RunNode[];
  edges: RunEdge[];
  captions: Caption[];
  width: number;
  height: number;
}

/** The height of an open step's head, the space round its frames, and between two branches. */
const HEAD = 52;
const INSET = 8;
const BETWEEN = 16;
/** The height of a branch's name over its frame. */
const CAPTION = 18;
const NW = 212;

/**
 * An exit's `when` as its label shows it: cut to 24 characters. A cut drops the punctuation and
 * spaces it ends on, so "changes." reads "changes\u2026" and not as four dots. The label's title holds
 * it whole.
 */
export const clipWhen = (when: string): string => (when.length > 24 ? `${when.slice(0, 23).replace(/[\s\p{P}]+$/u, "")}\u2026` : when);

/**
 * An exit's `when` as it follows "<name> to <step>": a sentence, which starts with a capital, as
 * its own sentence, and any other as a clause, as in "ship to verify, when the tests pass".
 */
export const whenAfter = (when: string): string => (/^\p{Lu}/u.test(when) ? `. ${when}` : `, when ${when}`);

/** The count an edge shows: how many times the run took any of its exits. */
export const takenOf = (exits: readonly ExitView[]): number => exits.reduce((n, exit) => n + exit.taken, 0);

/** The label's width in pixels: 7 a character of its names and cut `when`s, 12 more, and 24 for the count. */
function exitLabelWidth(exits: readonly ExitView[]): number {
  const chars = exits.reduce((n, exit) => n + exit.name.length + (exit.when ? clipWhen(exit.when).length + 1 : 0), 0) + 2 * (exits.length - 1);
  return chars * 7 + 12 + (takenOf(exits) ? 24 : 0);
}

/** The frames an open step shows: those of its shown entry but its helpers. */
const childFrames = (entry: EntryView | undefined) => (entry ? entry.frames.filter((frame) => frame.kind !== "helper") : []);

/** True when a step opens in place: a workflow or parallel step whose shown entry has frames. */
const opensInPlace = (step: StepView, active: readonly string[]): boolean =>
  (step.kind === "workflow" || step.kind === "parallel") && childFrames(shownEntry(step, active)).length > 0;

/** Moves a frame's layout by dx, dy. */
function moved(layout: RunLayout, dx: number, dy: number): RunLayout {
  return {
    ...layout,
    nodes: layout.nodes.map((node) => ({ ...node, x: node.x + dx, y: node.y + dy })),
    edges: layout.edges.map((edge) => ({
      ...edge,
      offset: { x: edge.offset.x + dx, y: edge.offset.y + dy },
      ...(edge.label ? { label: { x: edge.label.x + dx, y: edge.label.y + dy } } : {}),
    })),
    captions: layout.captions.map((caption) => ({ ...caption, x: caption.x + dx, y: caption.y + dy })),
  };
}

/** One frame laid out, with its top left at 0, 0, and the frames open inside it. */
function layoutFrame(frame: FrameView, active: readonly string[]): RunLayout {
  const id = (step: StepView) => `s:${step.id}`;
  // Each open step's frames, laid out first, since they set its size.
  const inner = new Map<string, RunLayout[]>();
  const sizes: Record<string, { w: number; h: number }> = {};
  for (const step of frame.steps) {
    if (!opensInPlace(step, active)) continue;
    const frames = childFrames(shownEntry(step, active)).map((child) => layoutFrame(child, active));
    const branches = step.kind === "parallel";
    const width = frames.reduce((w, f) => w + f.width, 0) + BETWEEN * (frames.length - 1);
    const height = Math.max(...frames.map((f) => f.height)) + (branches ? CAPTION : 0);
    inner.set(step.id, frames);
    sizes[id(step)] = { w: Math.max(NW, width + INSET * 2), h: HEAD + height + INSET };
  }

  const groups = exitGroups(frame);
  const key = (node: string) => (node === "done" ? doneKey(frame.path) : node.startsWith("helper:") ? node : stepKey(frame, { id: node.slice(2) }));
  const local = (target: string) => (target === doneKey(frame.path) ? "done" : `s:${target.slice(frame.path ? frame.path.length + 1 : 0)}`);
  const team = {
    members: frame.steps.map(id),
    routes: groups.map((group) => ({ from: local(group.from), to: local(group.to) })),
    asked: [],
  };
  const labels: Record<string, number> = {};
  for (const group of groups) labels[`${local(group.from)}>${local(group.to)}`] = exitLabelWidth(group.exits);
  const helpers = frame.steps.flatMap((step) =>
    step.kind === "agent"
      ? (shownEntry(step, active)?.frames ?? []).filter((f) => f.kind === "helper").map((f) => ({ id: f.path, name: lastPart(f.path), member: id(step), depth: 1 }))
      : [],
  );
  const laid = layoutTeam(team, labels, helpers, sizes);
  const { origin } = laid;

  const out: RunLayout = { nodes: [], edges: [], captions: [], width: laid.width, height: laid.height };
  for (const node of laid.nodes) {
    const x = node.x + origin.x;
    const y = node.y + origin.y;
    if (node.kind === "done") {
      out.nodes.push({ id: doneKey(frame.path), kind: "done", x, y, w: node.w, h: node.h, frame });
      continue;
    }
    if (node.kind === "helper") {
      const path = node.id.slice("helper:".length);
      const owner = frame.steps.find((step) => shownEntry(step, active)?.frames.some((f) => f.path === path));
      const entry = owner ? shownEntry(owner, active) : undefined;
      const helper = entry?.frames.find((f) => f.path === path);
      out.nodes.push({ id: `helper:${path}`, kind: "helper", x, y, w: node.w, h: node.h, frame, ...(entry ? { entry } : {}), ...(helper ? { helper } : {}) });
      continue;
    }
    const step = frame.steps.find((s) => id(s) === node.id);
    if (!step) continue;
    const frames = inner.get(step.id);
    if (!frames) {
      out.nodes.push({ id: stepKey(frame, step), kind: "step", x, y, w: node.w, h: node.h, frame, step });
      continue;
    }
    const entry = shownEntry(step, active);
    out.nodes.push({ id: stepKey(frame, step), kind: "open", x, y, w: node.w, h: node.h, frame, step, ...(entry ? { entry } : {}) });
    const width = frames.reduce((w, f) => w + f.width, 0) + BETWEEN * (frames.length - 1);
    let fx = x + (node.w - width) / 2;
    const branches = step.kind === "parallel";
    for (const child of frames) {
      const top = y + HEAD + (branches ? CAPTION : 0);
      const placed = moved(child, fx, top);
      out.nodes.push(...placed.nodes);
      out.edges.push(...placed.edges);
      out.captions.push(...placed.captions);
      const branch = placed.nodes[0]?.frame;
      if (branches && branch) out.captions.push({ key: branch.path, text: lastPart(branch.path), x: fx + child.width / 2, y: y + HEAD + CAPTION / 2 });
      fx += child.width + BETWEEN;
    }
  }
  const byKey = new Map(groups.map((group) => [`${local(group.from)}>${local(group.to)}`, group]));
  for (const edge of laid.edges) {
    const from = key(edge.from);
    const to = key(edge.to);
    const base = { key: `${from}>${to}`, from, to, path: edge.path, offset: origin };
    if (edge.kind === "helper") {
      out.edges.push({ ...base, kind: "helper", exits: [] });
      continue;
    }
    const group = byKey.get(edge.key);
    if (!group || edge.kind === "person") continue;
    const label = edge.label ? { x: edge.label.x + origin.x, y: edge.label.y + origin.y } : undefined;
    out.edges.push({ ...base, kind: edge.kind, exits: group.exits, ...(label ? { label } : {}) });
  }
  return out;
}

/**
 * The run's graph: the root frame laid out from 0, 0. `active` names the entries at work or
 * waiting, so a workflow or parallel step opens on the entry that holds one of them.
 */
export function layoutRun(root: FrameView, active: readonly string[]): RunLayout {
  return layoutFrame(root, active);
}
