import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { Status, Step } from "../src/api/contract.ts";
import { runGraph } from "../src/graph/overlay.ts";
import { rowId } from "../src/plan/steps-list.tsx";
import { STATUS_LABEL, StatusIcon } from "../src/ui/status-icon.tsx";
import { CAN, loaded, open, runPage, serve, step } from "./helpers/run-page.tsx";

// A call whose turn ended with no report to sous is silent, never done (scenario 7 of the engine
// protocol). The page shows it with an icon and a name of its own.

describe("a silent call", () => {
  test("has an icon of its own, named Silent", () => {
    const { container } = render(<StatusIcon status="silent" />);
    expect(STATUS_LABEL.silent).toBe("Silent");
    expect(screen.getByRole("img", { name: "Silent" })).toBeInTheDocument();
    expect(container.querySelector("svg")?.children.length).toBeGreaterThan(0);
  });

  test("shows as silent on its row in the Steps view, and the call that reported shows done", async () => {
    serve([
      runPage({
        status: "done",
        statusText: "Done",
        pauseReason: undefined,
        can: CAN,
        steps: [step(1, "build", { kind: "agent", status: "silent" }), step(2, "test", { kind: "agent", status: "done" })],
      }),
    ]);
    open("/runs/r1?view=steps");
    await loaded();
    const row = (key: string) => document.getElementById(rowId(key)) as HTMLElement;
    expect(within(row("/a")).getByRole("img", { name: "Silent" })).toBeInTheDocument();
    expect(within(row("/a")).queryByRole("img", { name: "Done" })).toBeNull();
    expect(within(row("/b")).getByRole("img", { name: "Done" })).toBeInTheDocument();
  });
});

describe("a box on the graph", () => {
  test("reads done while the run goes on, once a silent call's step went on to a done call", () => {
    const step = (scope: string, i: number, label: string, status: Status, call = 1): Step => ({
      key: `${scope}:${i}`,
      label,
      name: scope === "r1" ? label : `ticket A: ${label}`,
      scope,
      call,
      kind: "agent",
      status,
      startedAt: "2026-11-25T10:00:00Z",
      ...(status === "running" ? {} : { durationMs: 30_000 }),
    });
    const { graph } = runGraph({
      status: "running",
      steps: [step("r1.1", 1, "implementer", "silent"), step("r1.1", 2, "implementer", "done", 2), step("r1", 1, "commit", "running")],
    });
    const box = graph.items.find((part) => part.t === "box");
    expect(box).toMatchObject({ title: "ticket A", status: "done" });
  });
});
