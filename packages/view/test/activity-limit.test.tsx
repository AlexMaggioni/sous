import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { Activity } from "../src/api/contract.ts";
import { ActivityList } from "../src/pages/run/activity.tsx";

// A long feed shows its last 50 lines first. The lines of a subagent's group count each, so a
// group longer than that shows its last lines under its name, and the lines before wait behind
// "Show N earlier lines".

const LIMIT = 50;
const at = new Date().toISOString();
const said = (seq: number, text: string, subagent?: string): Activity => ({ seq, at, kind: "text", text, ...(subagent === undefined ? {} : { subagent }) });

/** The texts of the lines a part of the feed shows, in order. */
const textsIn = (part: HTMLElement) => within(part).queryAllByText(/^(own|sub) \d+$/).map((line) => line.textContent);

describe("a long feed with a subagent's group", () => {
  test("counts the group's lines each, shows the last 50, and shows the rest on Show earlier lines", () => {
    const own = Array.from({ length: 3 }, (_, i) => said(i + 1, `own ${i}`));
    const group = Array.from({ length: 60 }, (_, i) => said(i + 4, `sub ${i}`, "task-1"));
    const all = [...own, ...group].map((line) => line.text);
    const { container } = render(<ActivityList activity={[...own, ...group]} live={false} />);

    const hidden = all.length - LIMIT;
    expect(screen.getByRole("button", { name: `Show ${hidden} earlier lines` })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Activity of subagent task-1" })).toBeInTheDocument();
    expect(textsIn(container)).toEqual(all.slice(hidden));

    fireEvent.click(screen.getByRole("button", { name: `Show ${hidden} earlier lines` }));
    expect(textsIn(container)).toEqual(all);
    expect(screen.queryByRole("button", { name: /earlier line/ })).toBeNull();
  });

  test("a feed of 50 lines or fewer, a group's among them, shows each line and no button", () => {
    const own = Array.from({ length: 10 }, (_, i) => said(i + 1, `own ${i}`));
    const group = Array.from({ length: LIMIT - 10 }, (_, i) => said(i + 11, `sub ${i}`, "task-1"));
    const { container } = render(<ActivityList activity={[...own, ...group]} live={false} />);
    expect(textsIn(container)).toHaveLength(LIMIT);
    expect(screen.queryByRole("button", { name: /earlier line/ })).toBeNull();
  });
});
