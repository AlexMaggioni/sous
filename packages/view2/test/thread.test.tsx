import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { HelperRow, MessageEntry, Run, ThreadEntry } from "../src/api/contract.ts";
import type { TeamGraphProps } from "../src/graph/team-graph.tsx";
import { selMatches } from "../src/chat/filter-bar.tsx";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// The graph stands in for its ticket: it shows what a hover on a thread row lights, as JSON.
vi.mock("../src/graph/team-graph.tsx", () => ({
  TeamGraph: ({ lit }: TeamGraphProps) => <output aria-label="lit">{JSON.stringify(lit)}</output>,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const at = (minute: number) => `2026-12-05T09:${String(minute).padStart(2, "0")}:00.000Z`;

const QUESTION = "Do you mean the invoices in the current filter?\nOr every invoice of the account?";
const REFUSED = "Should amounts stay in cents?";
const GROUPED = "Keep the CSV columns in the table's order.";

const thread: ThreadEntry[] = [
  message(1, "brief", "person", ["implementer"], "Implement TK-142."),
  message(2, "setup", "setup", ["implementer"], "Readied the worktree."),
  { kind: "failed", from: "implementer", to: "reviewer", check: { command: "pnpm test", code: 1, output: "Tests: 1 failed", ms: 38_000 }, at: at(3) },
  {
    ...message(3, "message", "implementer", ["reviewer"], "Added the export."),
    check: { command: "pnpm test", code: 0, output: "Tests: 215 passed", ms: 41_000 },
  },
  message(4, "message", "reviewer", ["implementer"], "Two changes, most important first."),
  { kind: "refused", from: "reviewer", nobody: REFUSED, at: at(5) },
  { kind: "note", text: "sous resumed the run.", at: at(6) },
  { ...message(5, "message", "person", ["implementer", "reviewer"], GROUPED), seqs: [5, 6] },
  message(7, "message", "implementer", ["reviewer"], "Moved the writer to​csv.ts."),
  message(8, "question", "reviewer", ["person"], QUESTION, false),
];

/** A message entry of one line, read unless `read` says otherwise. */
function message(seq: number, kind: "brief" | "setup" | "message" | "question", from: string, to: string[], text: string, read = true): MessageEntry {
  return { kind, seq, seqs: [seq], from, to, text, at: at(seq), steered: false, read, everyone: false };
}

// E's r-7k2m, with the thread above. The implementer to reviewer route was taken once and failed once.
const base = runs["r-7k2m"]!;
const team = base.team!;
const t3: Run = {
  ...base,
  id: "r-t3",
  thread,
  team: {
    ...team,
    routes: team.routes.map((route) => (route.from === "implementer" && route.to === "reviewer" ? { ...route, taken: 1, failed: 1 } : route)),
  },
  needs: [
    { member: "reviewer", kind: "question", seq: 8, text: QUESTION, at: at(8) },
    { member: "verifier", kind: "approval", seq: 9, text: "Commit the export.", at: at(9) },
  ],
};
runs["r-t3"] = t3;

/** The thread of r-t3's run page, once it shows. */
async function openThread(path = "/runs/r-t3"): Promise<HTMLElement> {
  openAt(path);
  return screen.findByRole("complementary", { name: "Thread" });
}

/** The row of the thread that holds `text`. */
function rowOf(pane: HTMLElement, text: string | RegExp, row = ".msg"): HTMLElement {
  const found = within(pane).getByText(text).closest(row);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${row} holds ${String(text)}`);
  return found;
}

test("a person's message is mine: E's .msg.me, headed You to", async () => {
  const pane = await openThread();
  const row = rowOf(pane, GROUPED);
  expect(row).toHaveClass("msg", "me");
  expect(within(row).getByText("You to")).toBeInTheDocument();
});

test("a gate entry renders one gate line with its command, passed in its time, and toggles its output", async () => {
  const user = userEvent.setup();
  const pane = await openThread();
  const row = rowOf(pane, "Added the export.");
  const gates = within(row).getAllByRole("button", { name: /pnpm test/ });
  expect(gates).toHaveLength(1);
  const gate = gates[0]!;
  expect(gate).toHaveTextContent("passed in 41s");
  expect(gate).toHaveAttribute("aria-expanded", "false");
  expect(within(row).queryByText("Tests: 215 passed")).toBeNull();
  await user.click(gate);
  expect(gate).toHaveAttribute("aria-expanded", "true");
  expect(within(row).getByText("Tests: 215 passed")).toBeVisible();
});

test("a failed handoff renders one gray row that says the work stayed, with a failed gate line", async () => {
  const pane = await openThread();
  const lines = within(pane).getAllByText(/did not go through/);
  expect(lines).toHaveLength(1);
  const row = rowOf(pane, /did not go through/, ".line");
  expect(row).toHaveClass("line", "failed");
  expect(row).toHaveTextContent("implementer to reviewer did not go through, so the work stayed with implementer.");
  expect(within(row).getByRole("button", { name: /pnpm test/ })).toHaveTextContent("failed");
});

test("a refused question says nobody could answer, with the question below it in gray", async () => {
  const pane = await openThread();
  const said = within(pane).getByText("reviewer asked you, but nobody could answer, so it went on alone.");
  const row = said.closest(".line");
  expect(row).toBeInstanceOf(HTMLElement);
  const question = within(row as HTMLElement).getByText(REFUSED);
  expect(question).toHaveClass("muted");
});

test("a message to several members renders once, with a chip for each", async () => {
  const pane = await openThread();
  expect(within(pane).getAllByText(GROUPED)).toHaveLength(1);
  const chips = rowOf(pane, GROUPED).querySelectorAll(".tochip");
  expect([...chips].map((chip) => chip.textContent)).toEqual(["implementer", "reviewer"]);
});

test("?from=implementer&to=reviewer keeps only that route's entries, and Show all clears it in place", async () => {
  const user = userEvent.setup();
  const pane = await openThread("/runs/r-t3?from=implementer&to=reviewer");
  await within(pane).findByText("Added the export.");
  expect(within(pane).getByText(/did not go through/)).toBeInTheDocument();
  expect(within(pane).queryByText("Two changes, most important first.")).toBeNull();
  expect(within(pane).queryByText("Implement TK-142.")).toBeNull();
  expect(within(pane).queryByText(GROUPED)).toBeNull();
  const bar = pane.querySelector(".filter");
  expect(bar).toBeInstanceOf(HTMLElement);
  expect(bar).toHaveTextContent("pnpm test must pass first. Taken once, and 1 attempt failed.");

  const entries = window.history.length;
  await user.click(within(pane).getByRole("button", { name: "Show all" }));
  await waitFor(() => expect(router.state.location.search).toEqual({}));
  expect(router.state.location.pathname).toBe("/runs/r-t3");
  expect(window.history.length).toBe(entries);
  expect(await within(pane).findByText("Two changes, most important first.")).toBeInTheDocument();
  expect(pane.querySelector(".filter")).toBeNull();
});

test("hovering a message lights its route, and leaving it lights nothing", async () => {
  const user = userEvent.setup();
  const pane = await openThread();
  const lit = screen.getByRole("status", { name: "lit" });
  await user.hover(rowOf(pane, "Two changes, most important first."));
  expect(JSON.parse(lit.textContent ?? "")).toEqual({ from: "reviewer", to: "implementer" });
  await user.unhover(rowOf(pane, "Two changes, most important first."));
  expect(JSON.parse(lit.textContent ?? "")).toBeNull();
});

test("folded, the rail shows the message and needs counts, and the strip shows the reviewer's question with Answer", async () => {
  const user = userEvent.setup();
  await openThread();
  await user.click(screen.getByRole("button", { name: "Fold the thread" }));
  const rail = screen.getByRole("complementary", { name: "Thread, folded" });
  expect(within(rail).getByTitle(`${thread.length} messages`)).toHaveTextContent(String(thread.length));
  // E's rail shows the waiting icon only, with no count (app.js 615).
  const needs = within(rail).getByRole("button", { name: "reviewer waits for you" });
  expect(needs).toHaveTextContent("");
  expect(needs.querySelector("svg")).not.toBeNull();

  const strip = screen.getByRole("button", { name: /^reviewer asks you/ });
  expect(strip).toHaveClass("peek", "needs");
  expect(strip).toHaveTextContent(QUESTION.split("\n")[0]!);
  expect(strip).toHaveTextContent("Answer");
  await user.click(strip);
  expect(document.getElementById("runview")).not.toHaveClass("pane-closed");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Your answer" })).toHaveFocus());
});

test("a zero-width space in a message shows as its code", async () => {
  const pane = await openThread();
  expect(within(pane).getByText("Moved the writer to\\u{200b}csv.ts.")).toBeInTheDocument();
});

test("a helper's name in the thread is a button that opens the helper's card at its id", async () => {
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
  runs["r-t3h"] = { ...t3, id: "r-t3h", helpers: [helper], thread: [...thread, { kind: "helper", helper, at: at(9) }] };
  const pane = await openThread("/runs/r-t3h");
  const row = rowOf(pane, /started a helper/, ".line");
  const name = within(row).getByRole("button", { name: "explore" });
  expect(name).toHaveClass("who");
  expect(name).toHaveAttribute("data-helper", "r-9h1c");
  expect(within(row).getByRole("button", { name: "implementer" })).toHaveClass("who");

  await user.click(name);
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-t3h/r-9h1c"));
  const card = await screen.findByRole("dialog");
  expect(within(card).getByText("helper of implementer")).toBeInTheDocument();
});

test("a route filter keeps a message by its first receiver only, as E's selMatches does", () => {
  const both = message(10, "message", "implementer", ["reviewer", "verifier"], "Both of you, read the diff.");
  expect(selMatches(both, { from: "implementer", to: "reviewer" })).toBe(true);
  expect(selMatches(both, { from: "implementer", to: "verifier" })).toBe(false);
});
