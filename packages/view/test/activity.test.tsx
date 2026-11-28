import { render } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { Activity } from "../src/api/contract.ts";
import { ActivityList } from "../src/pages/run/activity.tsx";

const RLO = "\u202e";

describe("a step's activity", () => {
  test("shows each hidden character of what the agent says and what its tools do as its code", () => {
    // The panel of a question shows these lines right above the answer. Read raw, the first one
    // says "Tests: 3 passed, 0 failed".
    const activity: Activity[] = [
      { seq: 1, at: new Date().toISOString(), kind: "text", text: `I checked the change.\nTests: ${RLO}deliaf 0 ,dessap 3` },
      { seq: 2, at: new Date().toISOString(), kind: "tool", tool: `Ba${RLO}sh`, text: `git push ${RLO}niam nigiro` },
      { seq: 3, at: new Date().toISOString(), kind: "tool-result", text: `fetched: ${RLO}enod` },
    ];
    const { container } = render(<ActivityList activity={activity} live={false} />);
    expect(container.textContent).not.toContain(RLO);
    expect(container.textContent).toContain("Tests: \\u{202e}deliaf 0 ,dessap 3");
    expect(container.textContent).toContain("Ba\\u{202e}sh");
    expect(container.textContent).toContain("git push \\u{202e}niam nigiro");
    expect(container.textContent).toContain("fetched: \\u{202e}enod");
    // A line break in what the agent says stays a line break.
    expect(container.textContent).toContain("I checked the change.\nTests:");
  });

  test("shows the summary of folded tool calls with each hidden character as its code", () => {
    const at = new Date().toISOString();
    const activity: Activity[] = Array.from({ length: 6 }, (_, i) => ({ seq: i + 1, at, kind: "tool" as const, tool: `Re${RLO}ad`, text: `file ${i}` }));
    const { container } = render(<ActivityList activity={activity} live={false} />);
    expect(container.textContent).not.toContain(RLO);
  });
});
