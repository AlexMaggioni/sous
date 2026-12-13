import type { EntryView, ExitView, FrameView, StepView } from "@sous-run/sdk";
import { expect, test } from "vitest";
import { layoutTeam } from "../src/graph/layout.ts";
import { clipWhen, layoutRun, type RunLayout } from "../src/run/layout.ts";

// An exit's label sits on its arrow and never on a box, so it hides no step's name or kind mark.
// The workflow page and the run page both lay out their graph with layoutRun, and the layout does
// not depend on the window's width, since the graph scrolls. A label's box is as tall as .elabel,
// 22 pixels, and centered on its middle.

const LABEL_H = 22;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const crosses = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const labelBox = (label: { x: number; y: number }, w: number): Box => ({ x: label.x - w / 2, y: label.y - LABEL_H / 2, w, h: LABEL_H });

/**
 * The width a label needs: 7 pixels a character of its names and cut whens, with ", " between two
 * exits, 12 of padding, and 24 for the count when the run took one of its exits.
 */
function needed(exits: readonly ExitView[]): number {
  const chars = exits.reduce((n, exit) => n + exit.name.length + (exit.when ? clipWhen(exit.when).length + 1 : 0), 0) + 2 * (exits.length - 1);
  return chars * 7 + 12 + (exits.some((exit) => exit.taken > 0) ? 24 : 0);
}

/**
 * Each label of `layout` that crosses a box or another label. A label of an edge inside an open
 * step sits in that step's box by design, so the check leaves that pair out.
 */
function overlaps(layout: RunLayout): string[] {
  const labels = layout.edges.filter((edge) => edge.label).map((edge) => ({ key: edge.key, from: edge.from, box: labelBox(edge.label!, needed(edge.exits)) }));
  const out: string[] = [];
  for (const label of labels) {
    for (const node of layout.nodes) {
      if (node.kind === "open" && label.from.startsWith(`${node.id}.`)) continue;
      if (crosses(label.box, node)) out.push(`${label.key} on ${node.id}`);
    }
  }
  labels.forEach((a, i) => {
    for (const b of labels.slice(i + 1)) if (crosses(a.box, b.box)) out.push(`${a.key} on ${b.key}`);
  });
  return out;
}

const exit = (name: string, to: string, when?: string, taken = 0): ExitView => ({ name, to, taken, ...(when ? { when } : {}) });

const step = (id: string, kind: StepView["kind"], exits: ExitView[], entries: EntryView[] = []): StepView => ({
  id,
  kind,
  exits,
  state: entries.at(-1)?.state ?? "idle",
  entries,
});

const entry = (path: string, state: EntryView["state"], frames: FrameView[] = []): EntryView => ({
  path,
  entry: Number(/\.(\d+)$/.exec(path)?.[1] ?? 1),
  state,
  startedAt: "2026-12-11T09:00:00.000Z",
  turns: 1,
  artifacts: [],
  scripts: [],
  frames,
});

const root = (workflow: string, steps: StepView[]): FrameView => ({ path: "", kind: "root", workflow, ended: false, steps });

const BLOCKER = "A finding is a blocker. Your message lists each one.";

/** The ticket workflow: a plan sent back for changes, and a decision that sends the work back to implement. */
function ticket(): StepView[] {
  return [
    step("plan", "agent", [exit("approve-plan", "approve-plan")]),
    step("approve-plan", "approval", [exit("approve", "implement"), exit("revise", "plan", "The plan needs changes. The note says which.")]),
    step("implement", "agent", [exit("review", "review")]),
    step("review", "parallel", [exit("decide", "decide")]),
    step("decide", "agent", [exit("implement", "implement", BLOCKER), exit("wrap-up", "wrap-up", "No finding is a blocker.")]),
    step("wrap-up", "workflow", [exit("done", "done")]),
  ];
}

/** The loops workflow: four exits that go far back, three of them to the first step. */
function loops(): StepView[] {
  return [
    step("draft", "agent", [exit("check", "check")]),
    step("check", "agent", [exit("polish", "polish")]),
    step("polish", "agent", [exit("fine", "test"), exit("restart", "draft", "The polish showed the draft is wrong from the start.")]),
    step("test", "agent", [
      exit("fine", "ship"),
      exit("rewrite", "draft", "The tests show the draft cannot work at all."),
      exit("recheck", "check", "The tests show the check missed a case."),
    ]),
    step("ship", "approval", [exit("ship", "done"), exit("again", "draft", "The reviewer wants a new draft.")]),
  ];
}

test("on the workflow page of ticket, no exit label crosses a step or another label", () => {
  expect(overlaps(layoutRun(root("ticket", ticket()), []))).toEqual([]);
});

test("on the workflow page of loops, no exit label crosses a step or another label", () => {
  expect(overlaps(layoutRun(root("loops", loops()), []))).toEqual([]);
});

test("on the run page of ticket, with review open on its two branches and the way back taken, no label crosses a box or another label", () => {
  const branch = (name: string): FrameView => ({
    path: `review.1/${name}`,
    kind: "branch",
    workflow: "ticket",
    ended: false,
    steps: [step(name, "agent", [exit("done", "done")], [entry(`review.1/${name}/${name}.1`, "running")])],
  });
  const steps = ticket().map((s) => {
    if (s.id === "review") return step("review", "parallel", s.exits, [entry("review.1", "running", [branch("correctness"), branch("tests")])]);
    if (s.id === "decide") return step("decide", "agent", [exit("implement", "implement", BLOCKER, 1), s.exits[1]!], [entry("decide.1", "done")]);
    if (s.id === "implement") return step("implement", "agent", [exit("review", "review", undefined, 1)], [entry("implement.1", "done"), entry("implement.2", "done")]);
    return s;
  });
  const layout = layoutRun(root("ticket", steps), ["review.1/correctness/correctness.1", "review.1/tests/tests.1"]);
  expect(layout.nodes.some((node) => node.kind === "open" && node.id === "review")).toBe(true);
  expect(overlaps(layout)).toEqual([]);
});

test("two exits back and two ahead, each with a wide label, cross no member, helper or other label", () => {
  const team = {
    members: ["plan", "build", "test", "ship"],
    routes: [
      { from: "plan", to: "build" },
      { from: "build", to: "test" },
      { from: "test", to: "ship" },
      { from: "ship", to: "done" },
      { from: "test", to: "plan" },
      { from: "ship", to: "build" },
      { from: "plan", to: "test" },
      { from: "build", to: "build" },
    ],
    asked: [],
  };
  const widths: Record<string, number> = {
    "plan>build": 40,
    "build>test": 40,
    "test>ship": 40,
    "ship>done": 40,
    "test>plan": 250,
    "ship>build": 180,
    "plan>test": 160,
    "build>build": 200,
  };
  const layout = layoutTeam(team, widths, [{ id: "h1", name: "explore", member: "build", depth: 1 }]);
  const labels = layout.edges.filter((edge) => edge.label).map((edge) => ({ key: edge.key, box: labelBox(edge.label!, widths[edge.key] ?? 0) }));
  const out: string[] = [];
  for (const label of labels) for (const node of layout.nodes) if (crosses(label.box, node)) out.push(`${label.key} on ${node.id}`);
  labels.forEach((a, i) => {
    for (const b of labels.slice(i + 1)) if (crosses(a.box, b.box)) out.push(`${a.key} on ${b.key}`);
  });
  expect(layout.edges.filter((edge) => edge.kind === "back").map((edge) => edge.key).sort()).toEqual(["ship>build", "test>plan"]);
  expect(out).toEqual([]);
});
