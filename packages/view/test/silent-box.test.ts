import { describe, expect, test } from "vitest";
import type { Status, Step } from "../src/api/contract.ts";
import { runGraph } from "../src/graph/overlay.ts";

// A silent call is never done (scenario 7 of the engine protocol), so a box on the graph never
// reads done for a silent call alone. It counts as done only when a later call of its step follows.

/** A call of the run r1, or of its nested run r1.1 named "ticket A". */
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

const box = (status: Status, steps: Step[]) => runGraph({ status, steps }).graph.items.find((part) => part.t === "box");

describe("a box whose step's last call was silent", () => {
  test("reads running while the run goes on, though the other step in it is done", () => {
    const steps = [step("r1.1", 1, "implementer", "silent"), step("r1.1", 2, "reviewer", "done"), step("r1", 1, "commit", "running")];
    expect(box("running", steps)).toMatchObject({ title: "ticket A", status: "running" });
  });

  test("reads stopped, not done, once the run ended", () => {
    const steps = [step("r1.1", 1, "implementer", "silent"), step("r1", 1, "commit", "failed")];
    expect(box("failed", steps)).toMatchObject({ title: "ticket A", status: "stopped" });
  });

  test("reads failed when a later call of the same step failed", () => {
    const steps = [step("r1.1", 1, "implementer", "silent"), step("r1.1", 2, "implementer", "failed", 2), step("r1", 1, "commit", "running")];
    expect(box("running", steps)).toMatchObject({ title: "ticket A", status: "failed" });
  });
});
