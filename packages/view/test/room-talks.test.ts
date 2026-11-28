// Each talk() of a room is a box of its own on the run page, matched by its talk number. A talk
// that ran no turn, quiet or at its limit at once, still has its box, with how it ended, and the
// talks after it keep their own boxes.
import { describe, expect, test } from "vitest";
import type { Flow, FlowStep, Room, Step } from "../src/api/contract.ts";
import { runGraph } from "../src/graph/overlay.ts";
import { kidsOf, type Box, type Leaf, type Part } from "../src/graph/tree.ts";

let n = 0;
const talkNode = (): FlowStep => ({ t: "step", id: `n${++n}`, line: n, kind: "room", label: "plan", members: ["a", "b"] });
const NOW = Date.parse("2026-11-25T10:00:00Z");

/** Room turns as the engine records them, each tagged with its talk, one minute apart. */
const ran = (list: Array<[label: string, talk: number]>): Step[] =>
  list.map(([label, talk], i) => ({
    key: `r1:${i + 1}`,
    label,
    name: label,
    scope: "r1",
    call: 1,
    kind: "agent",
    status: "done",
    startedAt: new Date(NOW - (list.length - i) * 60_000).toISOString(),
    durationMs: 30_000,
    room: { name: "plan", call: 1, talk },
  }));

const boxes = (p: Part): Box[] => [...(p.t === "box" ? [p] : []), ...kidsOf(p).flatMap(boxes)];
const leaves = (p: Part): Leaf[] => (p.t === "leaf" ? [p] : kidsOf(p).flatMap(leaves));

describe("the talks of one room", () => {
  test("a talk with no turn keeps its box, and the talk after it stays in its own", () => {
    const flow: Flow = { nodes: [talkNode(), talkNode(), talkNode()], notes: [] };
    const record: Room = {
      scope: "r1",
      name: "plan",
      call: 1,
      goal: "Agree on a plan.",
      members: ["a", "b"],
      turns: "together",
      hears: "all",
      rounds: 2,
      transcript: [],
      ended: "quiet",
      talks: [
        { rounds: 1, ended: "quiet" },
        { rounds: 0, ended: "quiet" },
        { rounds: 1, ended: "quiet" },
      ],
    };
    const { graph } = runGraph({ flow, steps: ran([["a", 1], ["b", 1], ["b", 3]]), rooms: [record], status: "done", now: NOW });
    const talks = boxes(graph).filter((b) => b.kind === "room");
    expect(talks.map((b) => [b.node, b.room?.talk, b.sub])).toEqual([
      [flow.nodes[0]!.id, 1, "went quiet, 1 round"],
      [flow.nodes[1]!.id, 2, "went quiet, 0 rounds"],
      [flow.nodes[2]!.id, 3, "went quiet, 1 round"],
    ]);
    expect(talks.map((b) => leaves(b).map((l) => [l.label, l.step]))).toEqual([
      [["a", "r1:1"], ["b", "r1:2"]],
      [["a", undefined], ["b", undefined]],
      [["a", undefined], ["b", "r1:3"]],
    ]);
    expect(talks[1]?.status).toBe("done");
  });
});
