import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { Flow, Step } from "../src/api/contract.ts";
import { runGraph } from "../src/graph/overlay.ts";
import { findPart, pathTo, type Part, type Seq } from "../src/graph/tree.ts";
import { planRows } from "../src/plan/rows.ts";
import { CAN, detail, iso, loaded, open, runPage, serve, step } from "./helpers/run-page.tsx";

// A lead session's helpers on the run's page (scenario 11 of ACCEPTANCE.md): each helper's turns
// sit under the call of the session that started them, in the graph and in the Steps view, in the
// order they started, and a helper's own helpers one level deeper. A helper's panel names the
// session and the call that started it, with a link to that call.

/** The text: one session, the lead. */
const text: Flow = { nodes: [{ t: "step", id: "a", line: 2, kind: "agent", label: "lead" }], notes: [] };

const agent = (i: number, label: string, more: Partial<Step> = {}) => step(i, label, { kind: "agent", ...more });
const by = (session: string, key: string, turn: number) => ({ parent: { session, turn, key } });

/** The lead's call 1 started fix-add and fix-subtract, and fix-add's call 1 started check-add. */
const lead = agent(1, "lead", { endedAt: iso(9000), durationMs: 8000 });
const fixAdd = agent(2, "fix-add", { endedAt: iso(6000), durationMs: 4000, ...by("lead", "r1:1", 0) });
const fixSubtract = agent(3, "fix-subtract", by("lead", "r1:1", 0));
const checkAdd = agent(4, "check-add", by("fix-add", "r1:2", 1));
const STEPS = [lead, fixAdd, fixSubtract, checkAdd];

const ended = (steps: Step[], flow: Flow | undefined = text) => runPage({ status: "done", statusText: "Done", pauseReason: undefined, can: CAN, flow, steps });

/** The parts around the part that opens this run step, outermost first. */
function around(graph: Seq, stepKey: string): Part[] {
  const part = findPart(graph, stepKey);
  expect(part, `a part opens ${stepKey}`).toBeDefined();
  return pathTo(graph, part!.key) ?? [];
}

/** The run steps the parts around a step open, outermost first. */
const opensAround = (graph: Seq, stepKey: string) => around(graph, stepKey).flatMap((p) => (p.t === "box" && p.step ? [p.step] : []));

describe("a lead's helpers in the graph", () => {
  test("each helper sits inside the lead's call that started it, and a helper's helper inside that helper", () => {
    const { graph, asRan } = runGraph({ flow: text, steps: STEPS, status: "done" });
    expect(asRan).toBe(false);
    expect(opensAround(graph, "r1:1")).toEqual([]);
    expect(opensAround(graph, "r1:2")).toEqual(["r1:1"]);
    expect(opensAround(graph, "r1:3")).toEqual(["r1:1"]);
    expect(opensAround(graph, "r1:4")).toEqual(["r1:1", "r1:2"]);
  });

  test("helpers sit under the call that started them, not under a later call of the same session", () => {
    const later = agent(5, "lead", { call: 2 });
    const { graph } = runGraph({ steps: [lead, fixAdd, fixSubtract, later], status: "done" });
    expect(opensAround(graph, "r1:2")).toEqual(["r1:1"]);
    expect(opensAround(graph, "r1:3")).toEqual(["r1:1"]);
    expect(opensAround(graph, "r1:5")).toEqual([]);
  });
});

describe("a lead's helpers in the Steps view", () => {
  test("the rows nest: the helpers under the lead in the order they started, the helper's helper under its helper", () => {
    const { graph } = runGraph({ flow: text, steps: STEPS, status: "done" });
    const rows = planRows(graph, new Set());
    const rowOf = (stepKey: string) => {
      const key = findPart(graph, stepKey)!.key;
      const at = rows.findIndex((r) => r.key === key);
      expect(at, `a row opens ${stepKey}`).toBeGreaterThanOrEqual(0);
      return { at, depth: rows[at]!.depth };
    };
    const [l, a, s, c] = ["r1:1", "r1:2", "r1:3", "r1:4"].map(rowOf);
    expect(a!.depth).toBeGreaterThan(l!.depth);
    expect(s!.depth).toBe(a!.depth);
    expect(c!.depth).toBeGreaterThan(a!.depth);
    expect([l!.at, a!.at, c!.at, s!.at]).toEqual([...[l!.at, a!.at, c!.at, s!.at]].sort((x, y) => x - y));
  });

  test("folding the lead hides its helpers, and folding a helper hides only its own helper", async () => {
    serve([ended(STEPS)]);
    open("/runs/r1?view=steps");
    await loaded();
    // Each row's button holds its name first, then its time.
    const names = () => [...document.querySelectorAll('button[id^="plan-row-"]')].map((b) => b.querySelector("span")?.textContent);
    const shown = (name: string) => names().includes(name);
    for (const name of ["lead", "fix-add", "fix-subtract", "check-add"]) expect(shown(name), name).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Fold fix-add" }));
    expect(shown("check-add")).toBe(false);
    expect(shown("fix-subtract")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Fold lead" }));
    for (const name of ["fix-add", "fix-subtract"]) expect(shown(name), name).toBe(false);
    expect(shown("lead")).toBe(true);
  });
});

describe("a helper's panel", () => {
  /** The value beside a label in the panel's facts. */
  const valueOf = (inside: HTMLElement, label: string) => within(inside).getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement;
  const details = (name: string) => [detail(name, { kind: "agent", command: undefined, output: undefined, prompt: `Prompt of ${name}.` })];

  test("names the session and its call that started the helper, and the link opens that call", async () => {
    serve([ended(STEPS)], [...details("lead"), ...details("fix-add"), ...details("check-add")]);
    open(`/runs/r1?step=${encodeURIComponent("r1:2")}`);
    const drop = await screen.findByRole("region", { name: "Details of fix-add" });
    const by = valueOf(drop, "Started by");
    expect(by).toHaveTextContent(/^lead, call 1$/);
    fireEvent.click(within(by).getByRole("button", { name: "lead, call 1" }));
    const leadPanel = await screen.findByRole("region", { name: "Details of lead" });
    expect(within(leadPanel).queryByText("Started by", { selector: "dt" })).toBeNull();
  });

  test("a helper's helper names the helper that started it", async () => {
    serve([ended(STEPS)], details("check-add"));
    open(`/runs/r1?step=${encodeURIComponent("r1:4")}`);
    const drop = await screen.findByRole("region", { name: "Details of check-add" });
    expect(valueOf(drop, "Started by")).toHaveTextContent(/^fix-add, call 1$/);
  });

  test("a session label with a hidden character shows its code", async () => {
    const odd = "le‮ad";
    const steps = [agent(1, odd), agent(2, "fix-add", by(odd, "r1:1", 0))];
    serve([ended(steps, undefined)], details("fix-add"));
    open(`/runs/r1?step=${encodeURIComponent("r1:2")}`);
    const drop = await screen.findByRole("region", { name: "Details of fix-add" });
    expect(valueOf(drop, "Started by")).toHaveTextContent(/^le\\u\{202e\}ad, call 1$/);
  });

  test("a helper whose starting call the run doesn't have names the session alone, with no link", async () => {
    const steps = [agent(1, "fix-add", { parent: { session: "lead", turn: 0 } })];
    serve([ended(steps, undefined)], details("fix-add"));
    open(`/runs/r1?step=${encodeURIComponent("r1:1")}`);
    const drop = await screen.findByRole("region", { name: "Details of fix-add" });
    const by = valueOf(drop, "Started by");
    expect(by).toHaveTextContent(/^lead$/);
    expect(within(by).queryByRole("button")).toBeNull();
  });
});
