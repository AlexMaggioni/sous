import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { MessageEntry, Run } from "../src/api/contract.ts";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// The run page with its real graph, thread and cards: what a click on the graph does to the route,
// the thread and the card, the order Escape closes them in, and the strip's Answer.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const at = (minute: number) => `2026-12-05T09:${String(minute).padStart(2, "0")}:00.000Z`;

/** A message of one line, read unless `read` says otherwise. */
function message(seq: number, kind: "message" | "question", from: string, to: string, text: string, read = true): MessageEntry {
  return { kind, seq, seqs: [seq], from, to: [to], text, at: at(seq), steered: false, read, everyone: false };
}

const ADDED = "Added the export.";
const CHANGES = "Two changes, most important first.";
const QUESTION = "Do you mean the invoices in the current filter?";

// A copy of E's r-7k2m with a thread and the reviewer's open question. helpers/runs.ts stays as it is.
const base = runs["r-7k2m"];
if (!base) throw new Error("helpers/runs.ts has no r-7k2m");
const r7k2m: Run = {
  ...base,
  thread: [message(1, "message", "implementer", "reviewer", ADDED), message(2, "message", "reviewer", "implementer", CHANGES), message(3, "question", "reviewer", "person", QUESTION, false)],
  needs: [{ member: "reviewer", kind: "question", seq: 3, text: QUESTION, at: at(3) }],
};
runs["r-7k2m"] = r7k2m;

/** The thread pane, once it shows. */
const paneOf = () => screen.findByRole("complementary", { name: "Thread" });

/** The thread pane as it is now. */
const pane = () => screen.getByRole("complementary", { name: "Thread" });

/** The node of the graph E marks with `attr`, such as data-member="reviewer". */
function nodeOf(attr: string): HTMLElement {
  const found = document.querySelector(`#canvas .node[${attr}]`);
  if (!(found instanceof HTMLElement)) throw new Error(`no node with ${attr}`);
  return found;
}

/** The run page's root, E's #runview. */
function runview(): HTMLElement {
  const found = document.getElementById("runview");
  if (!(found instanceof HTMLElement)) throw new Error("no #runview");
  return found;
}

test("clicking an edge sets ?from&to and filters the thread to that route", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  expect(within(await paneOf()).getByText(CHANGES)).toBeInTheDocument();

  await user.click(await screen.findByRole("button", { name: /^Route implementer to reviewer\b/ }));
  await waitFor(() => expect(router.state.location.search).toEqual({ from: "implementer", to: "reviewer" }));
  expect(router.state.location.pathname).toBe("/runs/r-7k2m");
  expect(await within(pane()).findByText("Only")).toBeInTheDocument();
  expect(within(pane()).getByText(ADDED)).toBeInTheDocument();
  expect(within(pane()).queryByText(CHANGES)).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("clicking the reviewer node opens its card at /runs/r-7k2m/reviewer and filters the same thread by reviewer", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  const before = await paneOf();
  await waitFor(() => nodeOf('data-member="reviewer"'));

  await user.click(nodeOf('data-member="reviewer"'));
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-7k2m/reviewer"));
  const card = await screen.findByRole("dialog");
  expect(within(card).getByRole("heading", { level: 3, name: "reviewer" })).toBeInTheDocument();
  await waitFor(() => expect(pane().querySelector(".filter")).toHaveTextContent("Only what reviewer sent or got"));
  expect(within(pane()).getByText(CHANGES)).toBeInTheDocument();
  expect(nodeOf('data-member="reviewer"')).toHaveClass("sel");
  // The run page stays mounted, so the pane that filters is the one that showed before the click.
  expect(pane()).toBe(before);
});

test("clicking done opens the end card with no filter, and only done is selected", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  await paneOf();
  await waitFor(() => nodeOf('data-end="done"'));

  await user.click(nodeOf('data-end="done"'));
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-7k2m/done"));
  const card = await screen.findByRole("dialog");
  expect(within(card).getByRole("heading", { level: 3, name: "done" })).toBeInTheDocument();
  expect(pane().querySelector(".filter")).toBeNull();
  expect(within(pane()).getByText(ADDED)).toBeInTheDocument();
  expect(within(pane()).getByText(CHANGES)).toBeInTheDocument();
  // E's markGraph marks the end node whose card is open.
  const selected = [...document.querySelectorAll("#canvas .node.sel")];
  expect(selected).toEqual([nodeOf('data-end="done"')]);
});

test("clicking done while the thread is filtered by a member clears the filter, as E's clearSel does", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m?member=reviewer");
  await paneOf();
  await waitFor(() => expect(pane().querySelector(".filter")).not.toBeNull());
  await waitFor(() => nodeOf('data-end="done"'));

  await user.click(nodeOf('data-end="done"'));
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-7k2m/done"));
  expect(router.state.location.search).toEqual({});
  await screen.findByRole("dialog");
  expect(pane().querySelector(".filter")).toBeNull();
  expect(within(pane()).getByText(ADDED)).toBeInTheDocument();
  expect(nodeOf('data-member="reviewer"')).not.toHaveClass("sel");
  expect(nodeOf('data-end="done"')).toHaveClass("sel");
});

test("Escape closes a member's card and its filter at once, and with no card clears the route filter, as E's clearSel does", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m?from=implementer&to=reviewer");
  expect(await within(await paneOf()).findByText("Only")).toBeInTheDocument();

  await user.keyboard("{Escape}");
  await waitFor(() => expect(router.state.location.search).toEqual({}));
  expect(router.state.location.pathname).toBe("/runs/r-7k2m");
  expect(pane().querySelector(".filter")).toBeNull();
  expect(within(pane()).getByText(CHANGES)).toBeInTheDocument();

  await user.click(nodeOf('data-member="reviewer"'));
  const card = await screen.findByRole("dialog");
  expect(within(card).getByRole("heading", { level: 3, name: "reviewer" })).toBeInTheDocument();
  await waitFor(() => expect(pane().querySelector(".filter")).not.toBeNull());

  await user.keyboard("{Escape}");
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(router.state.location.pathname).toBe("/runs/r-7k2m");
  expect(router.state.location.search).toEqual({});
  expect(pane().querySelector(".filter")).toBeNull();
  expect(document.querySelectorAll("#canvas .node.sel")).toHaveLength(0);
});

test("clicking done while the thread is filtered by a route clears the filter and opens the card", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m?from=implementer&to=reviewer");
  expect(await within(await paneOf()).findByText("Only")).toBeInTheDocument();
  await waitFor(() => expect(document.querySelectorAll("#canvas .e.on")).toHaveLength(1));

  await user.click(nodeOf('data-end="done"'));
  const card = await screen.findByRole("dialog");
  expect(within(card).getByRole("heading", { level: 3, name: "done" })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/runs/r-7k2m/done");
  expect(router.state.location.search).toEqual({});
  expect(pane().querySelector(".filter")).toBeNull();
  expect(document.querySelectorAll("#canvas .elabel.on, #canvas .e.on")).toHaveLength(0);

  await user.keyboard("{Escape}");
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(router.state.location.pathname).toBe("/runs/r-7k2m");
  expect(router.state.location.search).toEqual({});
});

test("opening and closing a card keeps a folded pane folded, since the run page stays mounted", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  await paneOf();
  await user.click(screen.getByRole("button", { name: "Fold the thread" }));
  const view = runview();
  expect(view).toHaveClass("pane-closed");

  await user.click(nodeOf('data-member="reviewer"'));
  const card = await screen.findByRole("dialog");
  expect(runview()).toBe(view);
  expect(view).toHaveClass("pane-closed");

  await user.keyboard("{Escape}");
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(router.state.location.pathname).toBe("/runs/r-7k2m");
  expect(runview()).toBe(view);
  expect(view).toHaveClass("pane-closed");
});

test("the strip's Answer unfolds the pane and focuses the box with no scroll", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  await paneOf();
  await user.click(screen.getByRole("button", { name: "Fold the thread" }));
  expect(runview()).toHaveClass("pane-closed");
  const focus = vi.spyOn(HTMLElement.prototype, "focus");

  const strip = document.querySelector("button.peek");
  if (!(strip instanceof HTMLElement)) throw new Error("no strip");
  expect(strip).toHaveTextContent("Answer");
  await user.click(strip);
  await waitFor(() => expect(runview()).not.toHaveClass("pane-closed"));
  const box = screen.getByRole("textbox", { name: "Your answer" });
  await waitFor(() => expect(box).toHaveFocus());
  const calls = focus.mock.contexts.flatMap((context, index) => (context === box ? [focus.mock.calls[index]] : []));
  expect(calls).not.toHaveLength(0);
  expect(calls.filter((call) => call?.[0]?.preventScroll !== true)).toEqual([]);
});

test("the person card's Answer closes the card, unfolds the pane and focuses the box, as the strip does", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  await paneOf();
  await user.click(screen.getByRole("button", { name: "Fold the thread" }));
  expect(runview()).toHaveClass("pane-closed");

  await waitFor(() => nodeOf('data-end="person"'));
  await user.click(nodeOf('data-end="person"'));
  const card = await screen.findByRole("dialog");
  await user.click(within(card).getByRole("button", { name: "Answer" }));
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(router.state.location.pathname).toBe("/runs/r-7k2m");
  await waitFor(() => expect(runview()).not.toHaveClass("pane-closed"));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Your answer" })).toHaveFocus());
});

/** The #canvas the graph sits in. */
function canvas(): HTMLElement {
  const found = document.getElementById("canvas");
  if (!(found instanceof HTMLElement)) throw new Error("no #canvas");
  return found;
}

/** The names on the box's chips, in order. */
const chips = () => [...document.querySelectorAll("#composer .rchip")].map((chip) => chip.querySelector(":scope > span:not(.stack)")?.textContent);

test("a click on the empty canvas closes the open card, and clears a route filter, as E's clearSel does", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  await paneOf();
  await waitFor(() => nodeOf('data-member="reviewer"'));
  await user.click(nodeOf('data-member="reviewer"'));
  const card = await screen.findByRole("dialog");

  await user.click(canvas());
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(router.state.location.pathname).toBe("/runs/r-7k2m");
  expect(router.state.location.search).toEqual({});

  await user.click(await screen.findByRole("button", { name: /^Route implementer to reviewer\b/ }));
  await waitFor(() => expect(router.state.location.search).toEqual({ from: "implementer", to: "reviewer" }));
  await user.click(canvas());
  await waitFor(() => expect(router.state.location.search).toEqual({}));
  expect(router.state.location.pathname).toBe("/runs/r-7k2m");
  expect(pane().querySelector(".filter")).toBeNull();
});

test("See its messages filters by the member and opens the folded thread on its tab, with no focus on the box", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  await paneOf();
  await user.click(screen.getByRole("button", { name: "Fold the thread" }));
  expect(runview()).toHaveClass("pane-closed");
  await waitFor(() => nodeOf('data-member="implementer"'));
  await user.click(nodeOf('data-member="implementer"'));
  const card = await screen.findByRole("dialog");

  await user.click(within(card).getByRole("button", { name: "See its messages" }));
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(router.state.location.pathname).toBe("/runs/r-7k2m");
  expect(router.state.location.search).toEqual({ member: "implementer" });
  await waitFor(() => expect(runview()).not.toHaveClass("pane-closed"));
  expect(runview()).toHaveClass("tab-thread");
  expect(screen.getByRole("textbox", { name: "Your answer" })).not.toHaveFocus();
});

test("Message on a member with no need closes its card, keeps its filter, opens the folded pane and writes to it", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-3f9a");
  await paneOf();
  expect(chips()).toEqual(["implementer"]);
  await user.click(screen.getByRole("button", { name: "Fold the thread" }));
  await waitFor(() => nodeOf('data-member="reviewer"'));
  await user.click(nodeOf('data-member="reviewer"'));
  const card = await screen.findByRole("dialog");

  await user.click(within(card).getByRole("button", { name: "Message" }));
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(router.state.location.pathname).toBe("/runs/r-3f9a");
  expect(router.state.location.search).toEqual({ member: "reviewer" });
  expect(pane().querySelector(".filter")).toHaveTextContent("Only what reviewer sent or got");
  await waitFor(() => expect(runview()).not.toHaveClass("pane-closed"));
  expect(chips()).toEqual(["reviewer"]);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus());
});

test("Message on the member whose need is open puts the box back to the answer", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  await paneOf();
  await user.click(screen.getByRole("button", { name: "Write to someone else" }));
  await screen.findByRole("textbox", { name: "Message" });
  await waitFor(() => nodeOf('data-member="reviewer"'));
  await user.click(nodeOf('data-member="reviewer"'));
  const card = await screen.findByRole("dialog");

  await user.click(within(card).getByRole("button", { name: "Message" }));
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(router.state.location.search).toEqual({ member: "reviewer" });
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Your answer" })).toHaveFocus());
  expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
});

test("Message on another member while a need is open writes to that member instead of answering", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  await paneOf();
  await screen.findByRole("textbox", { name: "Your answer" });
  await waitFor(() => nodeOf('data-member="implementer"'));
  await user.click(nodeOf('data-member="implementer"'));
  const card = await screen.findByRole("dialog");

  await user.click(within(card).getByRole("button", { name: "Message" }));
  await waitFor(() => expect(card).not.toBeInTheDocument());
  expect(router.state.location.search).toEqual({ member: "implementer" });
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus());
  expect(chips()).toEqual(["implementer"]);
  expect(screen.getByRole("button", { name: "Back to your answer" })).toBeInTheDocument();
});

test("Message on a session's solo card opens the folded pane, focuses the box to its member and stays on the run", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-8c1d");
  await paneOf();
  await user.click(screen.getByRole("button", { name: "Fold the thread" }));
  await waitFor(() => expect(runview()).toHaveClass("pane-closed"));
  const solo = document.querySelector(".solo");
  if (!(solo instanceof HTMLElement)) throw new Error("no solo card");

  await user.click(within(solo).getByRole("button", { name: "Message" }));
  await waitFor(() => expect(runview()).not.toHaveClass("pane-closed"));
  expect(router.state.location.pathname).toBe("/runs/r-8c1d");
  expect(router.state.location.search).toEqual({});
  expect(chips()).toEqual(["agent"]);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus());
});

/** The hrefs of the page's links to `path`, with whatever search each carries. */
const hrefsTo = (path: string) =>
  [...document.querySelectorAll("a")].map((link) => link.getAttribute("href") ?? "").filter((href) => href.split("?")[0] === path);

test("the run head's workflow link opens the workflow with the run's project as ?project", async () => {
  openAt("/runs/r-7k2m");
  await paneOf();
  const workflow = `/workflows/${r7k2m.workflow?.name}`;
  await waitFor(() => expect(hrefsTo(workflow)).toEqual([`${workflow}?project=${encodeURIComponent(r7k2m.project.dir)}`]));
});

test("a member card's Agent link opens the agent with the run's project as ?project", async () => {
  openAt("/runs/r-7k2m/reviewer");
  const card = await screen.findByRole("dialog");
  await within(card).findByRole("heading", { level: 3, name: "reviewer" });
  const agent = within(card).getByRole("link", { name: "reviewer" });
  expect(agent).toHaveAttribute("href", `/agents/reviewer?project=${encodeURIComponent(r7k2m.project.dir)}`);
});
