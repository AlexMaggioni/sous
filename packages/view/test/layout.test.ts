import { expect, test } from "vitest";
import { type LayoutHelper, layoutTeam, type TeamLayout } from "../src/graph/layout.ts";

// Every number below comes from E's own graph() in mocks/e-graph-chat/app.js, run once in node on
// E's data (shared/data.js and data-extra.js), with each label width E's labelWidth gave. jsdom
// cannot measure text, so the tests pass those widths as fixed numbers.

/** A route of E's team graph, with E's fields. Only from, to and the label's width shape the layout. */
interface RouteView {
  from: string;
  to: string;
  approval: boolean;
  next: boolean;
  taken: number;
  failed: number;
  last: boolean;
  failLast: boolean;
  run?: string;
}

/** E's team graph: its first member, its members in order, its routes and who asked the person. */
interface TeamGraph {
  start: string;
  members: string[];
  routes: RouteView[];
  asked: string[];
}

/** A route of E's team graph. Only from, to and the label's width shape the layout. */
function route(from: string, to: string, more: Partial<RouteView> = {}): RouteView {
  return { from, to, approval: false, next: false, taken: 0, failed: 0, last: false, failLast: false, ...more };
}

/** What the tests compare: the column, each node's box, each edge's path, label and lane, and the size. */
function shape(layout: TeamLayout) {
  return {
    columns: layout.columns,
    nodes: Object.fromEntries(layout.nodes.map((n) => [n.id, { x: n.x, y: n.y, w: n.w, h: n.h }])),
    edges: layout.edges
      .map((e) => ({ key: e.key, kind: e.kind, ask: e.ask, path: e.path, label: e.label && [e.label.x, e.label.y], lane: e.lane }))
      .sort((a, b) => a.key.localeCompare(b.key)),
    width: layout.width,
    height: layout.height,
    origin: layout.origin,
  };
}

/** The lane of each back and ahead edge, by key. */
function lanes(layout: TeamLayout) {
  return Object.fromEntries(layout.edges.filter((e) => e.lane !== undefined).map((e) => [e.key, e.lane]));
}

const byKey = <T extends { key: string }>(list: T[]) => [...list].sort((a, b) => a.key.localeCompare(b.key));

test("implement-ticket (r-7k2m): setup first, a back lane on the left, the explore helper and the asking reviewer on the right", () => {
  const team: TeamGraph = {
    start: "implementer",
    members: ["setup", "implementer", "reviewer", "verifier"],
    routes: [
      route("setup", "implementer", { taken: 1 }),
      route("implementer", "reviewer", { run: "pnpm test", taken: 2, failed: 1 }),
      route("reviewer", "implementer", { taken: 1 }),
      route("reviewer", "verifier"),
      route("verifier", "implementer"),
      route("verifier", "done", { run: "scripts/commit.sh" }),
    ],
    asked: ["reviewer"],
  };
  const labels = { "setup>implementer": 24, "implementer>reviewer": 101.7, "reviewer>implementer": 24, "verifier>done": 136.1, "reviewer>person": 24 };
  const helpers: LayoutHelper[] = [
    { id: "r-7k2m.h1", name: "explore", member: "implementer", depth: 1 },
    // A helper's own helper names a member of the helper's run, here one of the same name. The graph leaves it out.
    { id: "r-7k2m.h1.h1", name: "search", member: "implementer", depth: 2 },
  ];
  const layout = layoutTeam(team, labels, helpers);

  expect(shape(layout)).toEqual({
    columns: ["setup", "implementer", "reviewer", "verifier", "done"],
    nodes: {
      setup: { x: 16, y: 0, w: 180, h: 52 },
      implementer: { x: 0, y: 112, w: 212, h: 70 },
      reviewer: { x: 0, y: 242, w: 212, h: 70 },
      verifier: { x: 0, y: 372, w: 212, h: 70 },
      done: { x: 62, y: 502, w: 88, h: 34 },
      "helper:r-7k2m.h1": { x: 280, y: 129, w: 148, h: 36 },
      person: { x: 280, y: 259, w: 92, h: 36 },
    },
    edges: byKey([
      { key: "setup>implementer", kind: "near", ask: false, path: "M106 52 L106 110", label: [128, 81], lane: undefined },
      { key: "implementer>reviewer", kind: "near", ask: false, path: "M92 182 L92 240", label: [31.15, 211], lane: undefined },
      { key: "reviewer>implementer", kind: "near", ask: false, path: "M120 242 L120 184", label: [142, 213], lane: undefined },
      { key: "reviewer>verifier", kind: "near", ask: false, path: "M106 312 L106 370", label: [116, 341], lane: undefined },
      { key: "verifier>done", kind: "near", ask: false, path: "M106 442 L106 500", label: [184.05, 471], lane: undefined },
      {
        key: "verifier>implementer",
        kind: "back",
        ask: false,
        path: "M0 407 C-60.93333333333334 407 -60.93333333333334 147 -2 147",
        label: [-45.7, 277],
        lane: -45.7,
      },
      { key: "reviewer>person", kind: "person", ask: true, path: "M212 277 L278 277", label: [246, 262], lane: undefined },
      { key: "implementer>helper:r-7k2m.h1", kind: "helper", ask: false, path: "M212 147 L280 147", label: undefined, lane: undefined },
    ]),
    width: 536,
    height: 592,
    origin: { x: 79.7, y: 28 },
  });
  expect(lanes(layout)).toEqual({ "verifier>implementer": -45.7 });
});

test("release-notes (r-2b7e): the writer's approval route to the person, and no second edge for its ask", () => {
  const team: TeamGraph = {
    start: "writer",
    members: ["writer"],
    routes: [route("writer", "person", { approval: true, taken: 1, last: true }), route("writer", "done", { run: "scripts/post-release.sh" })],
    asked: ["writer"],
  };
  const layout = layoutTeam(team, { "writer>done": 179.9, "writer>person": 86 }, []);

  expect(shape(layout)).toEqual({
    columns: ["writer", "done"],
    nodes: {
      writer: { x: 0, y: 0, w: 212, h: 70 },
      done: { x: 62, y: 130, w: 88, h: 34 },
      person: { x: 342, y: 17, w: 92, h: 36 },
    },
    edges: byKey([
      { key: "writer>done", kind: "near", ask: false, path: "M106 70 L106 128", label: [205.95, 99], lane: undefined },
      { key: "writer>person", kind: "person", ask: false, path: "M212 35 L340 35", label: [277, 20], lane: undefined },
    ]),
    width: 490,
    height: 220,
    origin: { x: 28, y: 28 },
  });
  expect(lanes(layout)).toEqual({});
});

test("triage: the triager's routes to the person and to done, with no labels", () => {
  const team: TeamGraph = {
    start: "triager",
    members: ["triager"],
    routes: [route("triager", "person"), route("triager", "done")],
    asked: [],
  };
  const layout = layoutTeam(team, {}, []);

  expect(shape(layout)).toEqual({
    columns: ["triager", "done"],
    nodes: {
      triager: { x: 0, y: 0, w: 212, h: 70 },
      done: { x: 62, y: 130, w: 88, h: 34 },
      person: { x: 276, y: 17, w: 92, h: 36 },
    },
    edges: byKey([
      { key: "triager>done", kind: "near", ask: false, path: "M106 70 L106 128", label: [116, 99], lane: undefined },
      { key: "triager>person", kind: "person", ask: false, path: "M212 35 L274 35", label: [244, 20], lane: undefined },
    ]),
    width: 424,
    height: 220,
    origin: { x: 28, y: 28 },
  });
});

test("a done team (r-9d4c): the implementer and reviewer pair sits 14 each side of the middle", () => {
  const team: TeamGraph = {
    start: "implementer",
    members: ["implementer", "reviewer"],
    routes: [
      route("implementer", "reviewer", { next: true, taken: 2 }),
      route("reviewer", "implementer", { taken: 1 }),
      route("reviewer", "done", { taken: 1, last: true }),
    ],
    asked: [],
  };
  const layout = layoutTeam(team, { "implementer>reviewer": 24, "reviewer>implementer": 24, "reviewer>done": 24 }, []);

  expect(shape(layout)).toEqual({
    columns: ["implementer", "reviewer", "done"],
    nodes: {
      implementer: { x: 0, y: 0, w: 212, h: 70 },
      reviewer: { x: 0, y: 130, w: 212, h: 70 },
      done: { x: 62, y: 260, w: 88, h: 34 },
    },
    edges: byKey([
      { key: "implementer>reviewer", kind: "near", ask: false, path: "M92 70 L92 128", label: [70, 99], lane: undefined },
      { key: "reviewer>implementer", kind: "near", ask: false, path: "M120 130 L120 72", label: [142, 101], lane: undefined },
      { key: "reviewer>done", kind: "near", ask: false, path: "M106 200 L106 258", label: [128, 229], lane: undefined },
    ]),
    width: 268,
    height: 350,
    origin: { x: 28, y: 28 },
  });
  const middle = 212 / 2;
  const xOf = (key: string) => Number(/^M(\S+) /.exec(layout.edges.find((e) => e.key === key)?.path ?? "")?.[1]);
  expect(xOf("implementer>reviewer")).toBe(middle - 14);
  expect(xOf("reviewer>implementer")).toBe(middle + 14);
  expect(xOf("reviewer>done")).toBe(middle);
});

test("a member in team.asked with no route to the person still gets an ask edge to the person", () => {
  const team: TeamGraph = {
    start: "planner",
    members: ["planner", "coder"],
    routes: [route("planner", "coder"), route("coder", "planner"), route("coder", "done", { run: "pnpm test" })],
    asked: ["planner"],
  };
  const layout = layoutTeam(team, { "coder>done": 77.7, "planner>person": 24 }, []);

  expect(shape(layout)).toEqual({
    columns: ["planner", "coder", "done"],
    nodes: {
      planner: { x: 0, y: 0, w: 212, h: 70 },
      coder: { x: 0, y: 130, w: 212, h: 70 },
      done: { x: 62, y: 260, w: 88, h: 34 },
      person: { x: 280, y: 17, w: 92, h: 36 },
    },
    edges: byKey([
      { key: "planner>coder", kind: "near", ask: false, path: "M92 70 L92 128", label: [82, 99], lane: undefined },
      { key: "coder>planner", kind: "near", ask: false, path: "M120 130 L120 72", label: [130, 101], lane: undefined },
      { key: "coder>done", kind: "near", ask: false, path: "M106 200 L106 258", label: [154.85, 229], lane: undefined },
      { key: "planner>person", kind: "person", ask: true, path: "M212 35 L278 35", label: [246, 20], lane: undefined },
    ]),
    width: 428,
    height: 350,
    origin: { x: 28, y: 28 },
  });
});

// Not E's numbers: E puts the label of planner>tester on its lane at 238, where its left half covers
// coder's box. The lane moves out until the label keeps 8 pixels clear of the column.
test("a skip back takes a lane on the left and a skip ahead one on the right, far enough out that its label clears the column", () => {
  const team: TeamGraph = {
    start: "planner",
    members: ["planner", "coder", "tester"],
    routes: [route("planner", "coder"), route("coder", "tester"), route("planner", "tester", { run: "pnpm lint" }), route("tester", "planner"), route("tester", "done")],
    asked: [],
  };
  const layout = layoutTeam(team, { "planner>tester": 77.7 }, []);

  expect(shape(layout)).toEqual({
    columns: ["planner", "coder", "tester", "done"],
    nodes: {
      planner: { x: 0, y: 0, w: 212, h: 70 },
      coder: { x: 0, y: 130, w: 212, h: 70 },
      tester: { x: 0, y: 260, w: 212, h: 70 },
      done: { x: 62, y: 390, w: 88, h: 34 },
    },
    edges: byKey([
      { key: "planner>coder", kind: "near", ask: false, path: "M106 70 L106 128", label: [116, 99], lane: undefined },
      { key: "coder>tester", kind: "near", ask: false, path: "M106 200 L106 258", label: [116, 229], lane: undefined },
      { key: "tester>done", kind: "near", ask: false, path: "M106 330 L106 388", label: [116, 359], lane: undefined },
      { key: "tester>planner", kind: "back", ask: false, path: "M0 295 C-34.666666666666664 295 -34.666666666666664 35 -2 35", label: [-26, 165], lane: -26 },
      { key: "planner>tester", kind: "ahead", ask: false, path: "M212 35 C274.4666666666667 35 274.4666666666667 295 214 295", label: [258.85, 165], lane: 258.85 },
    ]),
    width: 392,
    height: 480,
    origin: { x: 60, y: 28 },
  });
  expect(lanes(layout)).toEqual({ "tester>planner": -26, "planner>tester": 258.85 });
});
