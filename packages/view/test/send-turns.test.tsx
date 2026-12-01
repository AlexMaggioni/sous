import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { Flow, Room, Step } from "../src/api/contract.ts";
import { runGraph } from "../src/graph/overlay.ts";
import { findPart, kidsOf, pathTo, type Part, type Seq } from "../src/graph/tree.ts";
import { planRows } from "../src/plan/rows.ts";
import { CAN, detail, iso, open, runPage, serve, step } from "./helpers/run-page.tsx";

// The turns of one send on the run's page (scenario 11 of ACCEPTANCE.md): the lead's send runs turn
// 1, which starts two helpers and reports working, then turn 2, which reads their results and
// reports done. The graph draws the send as one lead node with its turns as its calls, and the
// helpers under it. Each turn stays reachable from the node's panel. A second send is a node of its
// own, and a room member's talk turns and a step with one turn draw as they did before. A send is
// named by its scope and the call index of its first turn, so two sessions with one label, or two
// agent() steps that are each send 1, keep their turns on their own nodes.

/** The text: one session, the lead. */
const text: Flow = { nodes: [{ t: "step", id: "a", line: 2, kind: "agent", label: "lead" }], notes: [] };

const agent = (i: number, label: string, more: Partial<Step> = {}) => step(i, label, { kind: "agent", ...more });
/** A turn's place in its send: the send, the turn, and the call index of the send's first turn. */
const inSend = (send: number, turn: number, first: number) => ({ inSend: { send, turn, first } });
const by = (key: string) => ({ parent: { session: "lead", turn: 0, key } });

/** The lead's send: turn 1 started fix-add and fix-subtract, turn 2 came after their results. */
const turn1 = agent(1, "lead", { status: "done", ...inSend(1, 1, 1) });
const fixAdd = agent(2, "fix-add", by("r1:1"));
const fixSubtract = agent(3, "fix-subtract", by("r1:1"));
const turn2 = agent(4, "lead", { call: 2, ...inSend(1, 2, 1) });
const STEPS = [turn1, fixAdd, fixSubtract, turn2];

const ended = (steps: Step[], flow: Flow | undefined = text) => runPage({ status: "done", statusText: "Done", pauseReason: undefined, can: CAN, flow, steps });

/** Every leaf, and the call each session box stands for, in the graph. */
function nodes(part: Part): Array<Extract<Part, { t: "leaf" }>> {
  const own = part.t === "leaf" ? [part] : part.t === "box" && part.head ? [part.head] : [];
  return [...own, ...kidsOf(part).flatMap(nodes)];
}

/** The nodes with this label. */
const named = (graph: Seq, label: string) => nodes(graph).filter((leaf) => leaf.label === label);

/** The part that opens this run step. */
function partOf(graph: Seq, stepKey: string): Part {
  const part = findPart(graph, stepKey);
  expect(part, `a part opens ${stepKey}`).toBeDefined();
  return part!;
}

describe("a send's turns in the graph", () => {
  for (const [name, flow] of [
    ["over the text", text],
    ["as the steps ran", undefined],
  ] as const) {
    test(`${name}: one lead node for the send, with both turns as its calls, and the helpers under it`, () => {
      const { graph, asRan } = runGraph({ flow, steps: STEPS, status: "done" });
      expect(asRan).toBe(flow === undefined);
      const leads = named(graph, "lead");
      expect(leads).toHaveLength(1);
      expect(leads[0]!.calls).toEqual(["r1:1", "r1:4"]);
      const lead = partOf(graph, "r1:1");
      expect(partOf(graph, "r1:4")).toBe(lead);
      for (const helper of ["r1:2", "r1:3"]) expect(pathTo(graph, partOf(graph, helper).key)).toContain(lead);
    });
  }

  test("the send's node shows its latest turn's status and the time of both turns", () => {
    const steps = [turn1, fixAdd, fixSubtract, { ...turn2, status: "running" as const, endedAt: undefined, durationMs: undefined }];
    const now = Date.parse(iso(6000));
    const [lead] = named(runGraph({ flow: text, steps, status: "running", now }).graph, "lead");
    expect(lead!.status).toBe("running");
    // Turn 1 ran 800 ms, and turn 2 has run 2 s since it started at 4 s.
    expect(lead!.duration).toBe(named(runGraph({ flow: text, steps: [agent(1, "lead", { durationMs: 2800 })], status: "done" }).graph, "lead")[0]!.duration);
  });

  test("a second send of the session is a node of its own", () => {
    const send2 = agent(5, "lead", { call: 3, ...inSend(2, 1, 5) });
    const { graph } = runGraph({ steps: [...STEPS, send2], status: "done" });
    const leads = named(graph, "lead");
    expect(leads).toHaveLength(2);
    expect(partOf(graph, "r1:5")).not.toBe(partOf(graph, "r1:1"));
    expect(partOf(graph, "r1:4")).toBe(partOf(graph, "r1:1"));
  });

  test("two agent() steps with one label, run at once, keep their turns on their own nodes", () => {
    // As the engine numbers them: each is send 1 of its own session. A's turn 1, B's one turn, A's
    // helper, then A's turn 2, which names A's first call.
    const a1 = agent(1, "review", { status: "done", ...inSend(1, 1, 1) });
    const b = agent(2, "review", { call: 2, status: "done", ...inSend(1, 1, 2) });
    const checker = agent(3, "checker", { parent: { session: "review", turn: 0, key: "r1:1" } });
    const a2 = agent(4, "review", { call: 3, status: "running", endedAt: undefined, durationMs: undefined, ...inSend(1, 2, 1) });
    const { graph } = runGraph({ steps: [a1, b, checker, a2], status: "running", now: Date.parse(iso(6000)) });
    const reviews = named(graph, "review");
    expect(reviews).toHaveLength(2);
    expect(partOf(graph, "r1:4")).toBe(partOf(graph, "r1:1"));
    expect(partOf(graph, "r1:4")).not.toBe(partOf(graph, "r1:2"));
    const [a, other] = [reviews.find((leaf) => leaf.calls?.includes("r1:4")), reviews.find((leaf) => !leaf.calls?.includes("r1:4"))];
    expect(a?.calls).toEqual(["r1:1", "r1:4"]);
    expect(a?.status).toBe("running");
    expect(other?.status).toBe("done");
    expect(pathTo(graph, partOf(graph, "r1:3").key)).toContain(partOf(graph, "r1:1"));
  });

  test('an unlabeled agent() and a step labeled "agent 3", run at once, are two nodes with their own turns', () => {
    // Both carry the label "agent 3" on the page, and each is send 1 of its own session.
    const x1 = agent(1, "agent 3", { status: "done", ...inSend(1, 1, 1) });
    const y1 = agent(2, "agent 3", { call: 2, status: "done", ...inSend(1, 1, 2) });
    const x2 = agent(3, "agent 3", { call: 3, ...inSend(1, 2, 1) });
    const y2 = agent(4, "agent 3", { call: 4, ...inSend(1, 2, 2) });
    const { graph } = runGraph({ steps: [x1, y1, x2, y2], status: "done" });
    const nodesOf = named(graph, "agent 3");
    expect(nodesOf).toHaveLength(2);
    expect(nodesOf.map((leaf) => leaf.calls).sort()).toEqual([
      ["r1:1", "r1:3"],
      ["r1:2", "r1:4"],
    ]);
  });

  test("the Steps view gives the send one row, with the helpers under it", () => {
    const { graph } = runGraph({ flow: text, steps: STEPS, status: "done" });
    const rows = planRows(graph, new Set());
    const rowOf = (stepKey: string) => rows.findIndex((r) => r.key === partOf(graph, stepKey).key);
    expect(rowOf("r1:1")).toBe(rowOf("r1:4"));
    expect(rows.filter((r) => r.key === partOf(graph, "r1:1").key)).toHaveLength(1);
    for (const helper of ["r1:2", "r1:3"]) expect(rows[rowOf(helper)]!.depth).toBeGreaterThan(rows[rowOf("r1:1")]!.depth);
  });
});

describe("what draws as before", () => {
  /** The graph's parts with the send numbers left out of the steps, to compare with. */
  const without = (steps: Step[]) => steps.map(({ inSend: _, ...rest }) => rest);

  test("a step with one turn", () => {
    const steps = [agent(1, "lead", inSend(1, 1, 1)), agent(2, "lead", { call: 2, ...inSend(2, 1, 2) })];
    expect(runGraph({ flow: text, steps, status: "done" })).toEqual(runGraph({ flow: text, steps: without(steps), status: "done" }));
    expect(runGraph({ steps, status: "done" })).toEqual(runGraph({ steps: without(steps), status: "done" }));
  });

  test("a room member's talk turns", () => {
    const roomText: Flow = { nodes: [{ t: "step", id: "p", line: 1, kind: "room", label: "plan", members: ["a", "b"], prompt: "Agree on a plan." }], notes: [] };
    const room: Room = { scope: "r1", name: "plan", call: 1, goal: "Agree on a plan.", members: ["a", "b"], turns: "together", hears: "all", rounds: 2, transcript: [], ended: "agreed" };
    // Each talk turn is a send of the member's session, as the engine numbers them. A member's send
    // runs a later turn after a repair, an answer or a working report, and that turn stays in its talk.
    const turn = (i: number, label: string, n: number) => agent(i, label, { call: n, room: { name: "plan", call: 1 }, ...inSend(n, 1, i) });
    const later = agent(5, "a", { call: 3, room: { name: "plan", call: 1 }, ...inSend(1, 2, 1) });
    const steps = [turn(1, "a", 1), turn(2, "b", 1), turn(3, "a", 2), turn(4, "b", 2), later];
    const now = Date.parse(iso(9000));
    for (const flow of [roomText, undefined]) {
      expect(runGraph({ flow, steps, rooms: [room], status: "done", now })).toEqual(runGraph({ flow, steps: without(steps), rooms: [room], status: "done", now }));
    }
  });
});

describe("a send's turns in its panel", () => {
  const details = [
    detail("lead", { kind: "agent", command: undefined, output: undefined, prompt: "Start the helpers." }),
    detail("fix-add", { kind: "agent", command: undefined, output: undefined, prompt: "Fix add." }),
  ];

  test("the panel opens on the latest turn and steps back to the first", async () => {
    serve([ended(STEPS)], details);
    open(`/runs/r1?step=${encodeURIComponent("r1:4")}`);
    const drop = await screen.findByRole("region", { name: "Details of lead" });
    const calls = within(drop).getByRole("group", { name: "Calls" });
    expect(calls).toHaveTextContent("Call 2 of 2");
    fireEvent.click(within(calls).getByRole("button", { name: "Earlier call" }));
    expect(calls).toHaveTextContent("Call 1 of 2");
  });

  test("a helper's link to the turn that started it opens the send's node on that turn", async () => {
    serve([ended(STEPS)], details);
    open(`/runs/r1?step=${encodeURIComponent("r1:2")}`);
    const helper = await screen.findByRole("region", { name: "Details of fix-add" });
    fireEvent.click(within(helper).getByRole("button", { name: "lead, call 1" }));
    const drop = await screen.findByRole("region", { name: "Details of lead" });
    expect(within(drop).getByRole("group", { name: "Calls" })).toHaveTextContent("Call 1 of 2");
  });
});
