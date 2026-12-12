import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import type { HelperRow, MessageEntry, Run } from "../src/api/contract.ts";
import { Pane } from "../src/chat/pane.tsx";
import type { Selection } from "../src/pages/run.tsx";
import { renderInPage } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// The pane folded to its rail. Each of the rail's buttons opens the pane, and focus then moves to
// "Fold the thread", since the button clicked hides with the rail (DESIGN.md section 5, Panels).

afterEach(() => {
  vi.unstubAllGlobals();
});

// E's r-7k2m, whose reviewer asks the person a question.
const r7k2m = runs["r-7k2m"]!;
const asking: Run = {
  ...r7k2m,
  needs: [{ member: "reviewer", kind: "question", seq: 3, text: "Which invoices?", at: "2026-12-05T09:03:00.000Z" }],
};

/** The pane of `run`, folded at first, in a run view that sets .pane-closed as run.tsx does. */
function Folded({ run, onSelect = () => {} }: { run: Run; onSelect?: (selection: Selection) => void }) {
  const [folded, setFolded] = useState(true);
  return (
    <div className={`runview${folded ? " pane-closed" : ""}`} id="runview">
      <Pane run={run} selection={null} aim={null} folded={folded} onFold={() => setFolded((was) => !was)} onSelect={onSelect} onHover={() => {}} />
    </div>
  );
}

test("the rail's needs button unfolds the pane and focuses Fold the thread", async () => {
  const user = userEvent.setup();
  renderInPage(<Folded run={asking} />);
  await user.click(screen.getByTitle("reviewer waits for you"));
  expect(document.getElementById("runview")).not.toHaveClass("pane-closed");
  expect(screen.getByRole("button", { name: "Fold the thread" })).toHaveFocus();
});

test("the rail's message count unfolds the pane and focuses Fold the thread", async () => {
  const user = userEvent.setup();
  renderInPage(<Folded run={asking} />);
  await user.click(screen.getByTitle(`${asking.thread.length} messages`));
  expect(document.getElementById("runview")).not.toHaveClass("pane-closed");
  expect(screen.getByRole("button", { name: "Fold the thread" })).toHaveFocus();
});

test("the rail's needs button shows the waiting icon only, named for the member that waits", () => {
  const two: Run = { ...asking, needs: [...asking.needs, { member: "verifier", kind: "approval", seq: 4, text: "Commit it.", at: "2026-12-05T09:04:00.000Z" }] };
  renderInPage(<Folded run={two} />);
  const rail = screen.getByRole("complementary", { name: "Thread, folded" });
  const needs = within(rail).getByRole("button", { name: "reviewer waits for you" });
  expect(needs).toHaveAttribute("title", "reviewer waits for you");
  expect(needs).toHaveTextContent("");
  expect(needs.querySelector("svg")).not.toBeNull();
});

test("a rail avatar of a helper opens the helper's card by its id, and a member's selects the member", async () => {
  const user = userEvent.setup();
  const helper: HelperRow = {
    id: "r-9h1c",
    name: "explore",
    member: "implementer",
    status: "running",
    needsYou: false,
    depth: 1,
    task: "Find where the invoices page builds its table.",
    joined: false,
    join: { run: "r-9h1c", member: "explore", can: true, command: "sous join r-9h1c explore" },
    kind: "session",
    members: [{ name: "explore", harness: "claude" }],
    place: "folder",
    folder: "/work/web",
  };
  const said = (seq: number, from: string, to: string, text: string): MessageEntry => ({
    kind: "message",
    seq,
    seqs: [seq],
    from,
    to: [to],
    text,
    at: `2026-12-05T09:0${seq}:00.000Z`,
    steered: false,
    read: true,
    everyone: false,
  });
  const run: Run = { ...asking, helpers: [helper], thread: [said(1, "implementer", "reviewer", "Added the export."), said(2, "explore", "implementer", "The table is in table.tsx.")] };
  const onSelect = vi.fn<(selection: Selection) => void>();
  renderInPage(<Folded run={run} onSelect={onSelect} />);
  const rail = screen.getByRole("complementary", { name: "Thread, folded" });

  await user.click(within(rail).getByRole("button", { name: "explore" }));
  expect(onSelect).toHaveBeenLastCalledWith({ member: "r-9h1c" });
  await user.click(within(rail).getByRole("button", { name: "implementer" }));
  expect(onSelect).toHaveBeenLastCalledWith({ member: "implementer" });
  expect(onSelect).toHaveBeenCalledTimes(2);
});
