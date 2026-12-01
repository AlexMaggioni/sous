import { expect, test } from "vitest";
import type { Flow, NestedRun, Step } from "../src/api/contract.ts";
import { runGraph } from "../src/graph/overlay.ts";
import { findPart, pathTo } from "../src/graph/tree.ts";
import { CAN, iso, loaded, open, rowOf, runPage, serve, step } from "./helpers/run-page.tsx";

// A group's row in the Steps view spans every step inside it, a session's call that started helpers
// included: a nested run whose lead started two helpers starts when the lead's first call starts.

const text: Flow = {
  nodes: [
    { t: "step", id: "a", line: 1, kind: "agent", label: "prep" },
    { t: "step", id: "b", line: 2, kind: "workflow", label: "sub", workflow: "inner" },
  ],
  notes: [],
};
const inner: Flow = { nodes: [{ t: "step", id: "c", line: 1, kind: "agent", label: "lead" }], notes: [] };

/** A step of the nested run r2, which the root run named "sub". */
const nested = (i: number, label: string, more: Partial<Step> = {}) => step(i, label, { key: `r2:${i}`, scope: "r2", name: `sub: ${label}`, kind: "agent", ...more });
const parent = { parent: { session: "lead", turn: 0, key: "r2:2" } };
const STEPS = [
  step(1, "prep", { kind: "agent" }),
  nested(2, "lead", { endedAt: iso(9000), durationMs: 7000 }),
  nested(3, "fix-add", parent),
  nested(4, "fix-subtract", parent),
];

const NESTED: NestedRun[] = [{ id: "r2", parent: "r1", workflow: "inner", label: "sub" }];

/** The bar in the timeline of the row of the part with this key. */
function barOf(key: string): HTMLElement {
  const bar = rowOf(key)?.closest("li")?.querySelector<HTMLElement>('span[style*="width"]');
  expect(bar, `the bar of ${key}`).toBeTruthy();
  return bar!;
}

test("a nested run's row starts with the lead's first call, which started its helpers", async () => {
  // The lead's call is a box with its helpers inside, in the box of the nested run.
  const { graph } = runGraph({ flow: text, flows: { inner }, nested: NESTED, steps: STEPS, status: "done" });
  const lead = findPart(graph, "r2:2")!;
  const sub = pathTo(graph, lead.key)!.find((part) => part.t === "box" && part.kind === "workflow")!;
  serve([runPage({ status: "done", statusText: "Done", pauseReason: undefined, can: CAN, flow: text, flows: { inner }, nested: NESTED, steps: STEPS })]);
  open("/runs/r1?view=steps");
  await loaded();
  expect(barOf(sub.key).style.left).toBe(barOf(lead.key).style.left);
});
