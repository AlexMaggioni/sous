import type { EventView, RunView } from "@sous-run/sdk";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";
import { APPROVAL_TEXT, ASK_CORRECTNESS, BLOCKED_REASON, HANDOFF_MESSAGE, QUESTION, REFUSED_TEXT, runViews } from "./helpers/run-views.ts";

// The run's thread (brief item 4): each kind of event of design 17.3 has its own row, with its kind
// in data-kind, a handoff's message shows as Markdown and its artifacts as links to the artifact
// view, and a click on a step or an exit shows only its events.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** Opens the run page at `path` and returns the thread pane, once its first row shows. */
async function thread(path: string, views?: Record<string, RunView>): Promise<HTMLElement> {
  openAt(path, undefined, views ? { views } : {});
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  await waitFor(() => expect(pane.querySelector("[data-kind]")).not.toBeNull());
  return pane;
}

/** The rows of the thread, as their data-kind, in order. */
const kinds = (pane: HTMLElement) => [...pane.querySelectorAll(".msgs [data-kind]")].map((row) => row.getAttribute("data-kind"));

/** The row of the thread at `index` among those of `kind`. */
function row(pane: HTMLElement, kind: string, index = 0): HTMLElement {
  const found = pane.querySelectorAll<HTMLElement>(`.msgs [data-kind="${kind}"]`)[index];
  if (!found) throw new Error(`no ${kind} row ${index}`);
  return found;
}

test("r-7k2m's thread has a row for each of its events, in order, then the line of the entry at work", async () => {
  const pane = await thread("/runs/r-7k2m");
  expect(kinds(pane)).toEqual(["script", "entered", "script", "handoff", "entered", "tell", "note"]);
  expect(within(pane).getByRole("heading", { level: 2, name: "Thread" }).nextElementSibling).toHaveTextContent("7");
  expect(row(pane, "script", 0)).toHaveTextContent("The setup script .sous/scripts/setup.sh exited with code 0 in 116ms.");
  expect(row(pane, "entered", 0).querySelector(".lt")).toHaveTextContent(/^implement\.1 started\.$/);
  expect(row(pane, "script", 1)).toHaveTextContent("The handoff script .sous/scripts/check.sh of implement.1 exited with code 0 in 812ms.");
  expect(row(pane, "entered", 1).querySelector(".lt")).toHaveTextContent(/^review\.1 started, after implement\.1 took review\.$/);
  expect(row(pane, "tell")).toHaveTextContent("You to review.1");
  expect(row(pane, "tell")).toHaveTextContent("Check the header row too.");
  expect(row(pane, "note")).toHaveTextContent("The run's worktree is on the branch sous/r-7k2m.");
  expect(pane.querySelector(".line.live")).toHaveTextContent("review.1 is Reading src/export.ts");
});

test("a handoff shows its message as Markdown, its exit, and each artifact as a link to the artifact view", async () => {
  const pane = await thread("/runs/r-7k2m");
  const handoff = row(pane, "handoff");
  expect(handoff.querySelector(".mh")).toHaveTextContent(/^implement\.1 handed off to review/);
  expect(handoff.querySelector(".tag")).toHaveTextContent("review");
  const message = handoff.querySelector<HTMLElement>(".mt")!;
  expect(within(message).getByRole("heading", { level: 2, name: "Done" })).toBeInTheDocument();
  expect(within(message).getByText("CSV").tagName).toBe("STRONG");
  expect(message).not.toHaveTextContent("##");
  expect(HANDOFF_MESSAGE).toContain("**CSV**");
  const link = within(handoff).getByRole("link", { name: "notes.md" });
  expect(link).toHaveAttribute("href", "/runs/r-7k2m/artifact?entry=implement.1&file=notes.md");
});

test("a link of a handoff opens the artifact view of its file", async () => {
  const user = userEvent.setup();
  const pane = await thread("/runs/r-7k2m");
  await user.click(within(row(pane, "handoff")).getByRole("link", { name: "notes.md" }));
  const main = within(await screen.findByRole("main"));
  expect(await main.findByRole("heading", { level: 1, name: "notes.md" })).toBeInTheDocument();
  expect(router.state.location.href).toBe("/runs/r-7k2m/artifact?entry=implement.1&file=notes.md");
});

test("a question that waits shows as one that asks you, and the status line says the run waits", async () => {
  const pane = await thread("/runs/r-3f9a");
  expect(kinds(pane)).toEqual(["entered", "question", "status"]);
  const question = row(pane, "question");
  expect(question).toHaveClass("msg", "asks");
  expect(question.querySelector(".needs-t")).toHaveTextContent("asks you");
  expect(question.querySelector(".mt")).toHaveTextContent(QUESTION);
  expect(row(pane, "status")).toHaveTextContent("The run waits for you.");
});

test("an approval that waits names its exits and the files it shows", async () => {
  const pane = await thread("/runs/r-2b7e");
  const approval = row(pane, "approval");
  expect(approval).toHaveClass("asks");
  expect(approval.querySelector(".needs-t")).toHaveTextContent("waits for your approval");
  expect(approval.querySelector(".mt")).toHaveTextContent(APPROVAL_TEXT);
  expect(approval.querySelector(".exits-l")).toHaveTextContent("Exits: ship, revise. Files: draft/draft.md");
  expect(row(pane, "entered", 1)).toHaveTextContent("check.1 started, after draft.1 took ready.");
});

test("a blocked entry shows its reason, and so does the run's status line", async () => {
  const pane = await thread("/runs/r-6e0b");
  expect(kinds(pane)).toEqual(["entered", "handoff", "entered", "handoff", "blocked", "status"]);
  const blocked = row(pane, "blocked");
  expect(blocked).toHaveClass("line", "failed");
  expect(blocked).toHaveTextContent(`review.1 is blocked. ${BLOCKED_REASON}`);
  expect(row(pane, "status")).toHaveTextContent(`The run is blocked. ${BLOCKED_REASON}`);
});

test("a refused handoff shows what sous told the agent, and the handoff to done lists every artifact", async () => {
  const pane = await thread("/runs/r-8c1d");
  expect(kinds(pane)).toEqual(["entered", "refused", "handoff", "status"]);
  const refused = row(pane, "refused");
  expect(refused).toHaveClass("failed");
  expect(refused).toHaveTextContent("The handoff of build.1 did not go through.");
  expect(refused.querySelector(".out-text")).toHaveTextContent(REFUSED_TEXT);
  const links = within(row(pane, "handoff")).getAllByRole("link");
  expect(links.map((link) => link.textContent)).toEqual(["report.md", "words.txt", "data.json", "chart.png", "bundle.zip"]);
  expect(row(pane, "handoff")).toHaveTextContent("handed off to done");
  expect(row(pane, "status")).toHaveTextContent("The run is done.");
  expect(pane.querySelector(".line.live")).toBeNull();
});

test("a helper's start and end each have a row, and the helper's own events show in the thread", async () => {
  const pane = await thread("/runs/r-n3st");
  expect(kinds(pane)).toEqual(["entered", "helper", "entered", "handoff", "helper", "handoff", "entered", "entered"]);
  expect(row(pane, "helper", 0)).toHaveTextContent("implement.1 started the helper scout.");
  expect(row(pane, "helper", 1)).toHaveTextContent("implement.1 has its helper back: scout.");
  expect(row(pane, "entered", 1)).toHaveTextContent("implement.1/~scout/main.1 started.");
  expect(row(pane, "entered", 3)).toHaveTextContent("wrap-up.1/summary.1 started.");
  expect(pane.querySelector(".line.live")).toHaveTextContent("wrap-up.1/summary.1 is Writing the summary");
});

test("two questions that wait both show as asking you", async () => {
  const pane = await thread("/runs/r-p4r1");
  expect(pane.querySelectorAll('.msgs [data-kind="question"].asks')).toHaveLength(2);
  expect(row(pane, "question", 0)).toHaveTextContent(ASK_CORRECTNESS);
});

test("a helper's approval that waits shows as one that waits for your approval", async () => {
  const run = runViews["r-7k2m"]!;
  const last = run.events.at(-1)!;
  const text = "review.1 asks to start the helper scout.";
  const approval: EventView = { kind: "approval", seq: last.seq + 1, at: last.at, frame: "", entry: "review.1", text, exits: ["approve", "refuse"], inputs: [], helper: "review.1/~scout" };
  const exits = [
    { name: "approve", to: "review.1/~scout", taken: 0 },
    { name: "refuse", to: "review.1", taken: 0 },
  ];
  const waiting = { ...run, events: [...run.events, approval], waits: [{ kind: "approval" as const, entry: "review.1/~scout", text, since: last.at, exits, artifacts: [] }] };
  const pane = await thread("/runs/r-7k2m", { ...runViews, "r-7k2m": waiting });
  expect(row(pane, "approval")).toHaveClass("asks");
  expect(row(pane, "approval").querySelector(".needs-t")).toHaveTextContent("waits for your approval");
  expect(row(pane, "approval").querySelector(".exits-l")).toHaveTextContent("Starts the helper scout. Exits: approve, refuse");
});

/** An event with no seq, at or frame, of any kind. */
type Body<E = EventView> = E extends EventView ? Omit<E, "seq" | "at" | "frame"> : never;

/** r-7k2m with an event of each kind its fixture lacks, after its own. */
function withEveryKind(): Record<string, RunView> {
  const run = runViews["r-7k2m"]!;
  const more: Body[] = [
    { kind: "question", entry: "review.1", text: "Which date format?", to: "overseer" },
    { kind: "answer", entry: "review.1", text: "ISO 8601.", by: "overseer" },
    { kind: "tell", entry: "review.1", text: "Look at the footer.", by: "implement.1" },
    { kind: "approval", entry: "review.1", text: "Old approval.", exits: ["ship"], inputs: [], helper: "review.1/~scout" },
    { kind: "approved", entry: "review.1", exit: "ship", note: "Go **now**." },
    { kind: "approved", entry: "review.1", helper: "review.1/~scout", exit: "refuse", note: "Not now." },
    { kind: "script", entry: "review.1", phase: "step", command: "scripts/report.sh", code: 0, ms: 2400, changed: true, problems: ["It did not save report.json."] },
    { kind: "refused", entry: "review.1", why: "script", text: "lint failed" },
    { kind: "helper", entry: "review.1", name: "scout", what: "refused", why: "It is not in the step's helpers" },
    { kind: "helper", entry: "review.1", name: "scout", what: "stopped" },
  ];
  const last = run.events.at(-1)!;
  const events = [...run.events, ...more.map((body, i) => ({ ...body, seq: last.seq + 1 + i, at: last.at, frame: "" }) as EventView)];
  return { ...runViews, "r-7k2m": { ...run, events } };
}

test("each other kind of event has its own row and words", async () => {
  const pane = await thread("/runs/r-7k2m", withEveryKind());
  expect(row(pane, "question")).toHaveTextContent("asks the overseer");
  expect(row(pane, "question")).not.toHaveClass("asks");
  expect(row(pane, "answer")).toHaveTextContent("overseer to review.1");
  expect(row(pane, "answer").querySelector(".tag")).toHaveTextContent("answer");
  expect(row(pane, "answer")).toHaveTextContent("ISO 8601.");
  expect(row(pane, "tell", 1)).toHaveTextContent("implement.1 to review.1");
  expect(row(pane, "approval").querySelector(".tag")).toHaveTextContent(/^approval$/);
  expect(row(pane, "approval")).toHaveTextContent("Starts the helper scout. Exits: ship");
  expect(row(pane, "approved")).toHaveTextContent("You picked ship at review.1.");
  expect(within(row(pane, "approved")).getByText("now").tagName).toBe("STRONG");
  expect(row(pane, "approved", 1)).toHaveTextContent("You picked refuse for the helper scout of review.1.Not now.");
  const script = row(pane, "script", 2);
  expect(script).toHaveTextContent("The script scripts/report.sh of review.1 exited with code 0 in 2s. The agent changed the script file, and sous ran its own copy.");
  expect(within(script).getByRole("listitem")).toHaveTextContent("It did not save report.json.");
  expect(script.querySelector(".bad")).not.toBeNull();
  expect(row(pane, "refused", 0)).toHaveTextContent("lint failed");
  expect(row(pane, "helper", 0)).toHaveTextContent("review.1 could not start the helper scout: It is not in the step's helpers");
  expect(row(pane, "helper", 1)).toHaveTextContent("review.1 had its helper stopped: scout.");
});

test("a click on a step shows only its events, and Show all shows every one again", async () => {
  const user = userEvent.setup();
  const pane = await thread("/runs/r-7k2m");
  await user.click(document.querySelector<HTMLElement>('button.node.step[data-step="implement"]')!);
  await waitFor(() => expect(router.state.location.href).toBe("/runs/r-7k2m?step=implement"));
  expect(pane.querySelector(".filter")).toHaveTextContent("Only the step implement");
  expect(kinds(pane)).toEqual(["entered", "script", "handoff", "entered"]);
  expect(pane.querySelector(".line.live")).toBeNull();
  await user.click(within(pane).getByRole("button", { name: "Show all" }));
  await waitFor(() => expect(router.state.location.href).toBe("/runs/r-7k2m"));
  expect(kinds(pane)).toHaveLength(7);
});

test("an exit's label shows only the events of that exit, with its when and how often it was taken", async () => {
  const user = userEvent.setup();
  const pane = await thread("/runs/r-7k2m");
  await user.click(screen.getByRole("button", { name: /^Exit review from implement to review\./ }));
  await waitFor(() => expect(router.state.location.href).toBe("/runs/r-7k2m?from=implement&to=review"));
  const filter = pane.querySelector(".filter")!;
  expect(filter.querySelector(".fl")).toHaveTextContent("Only implement review Show all");
  expect(filter.querySelector(".fs")).toHaveTextContent("review: The tests pass. Taken once.");
  expect(kinds(pane)).toEqual(["handoff", "entered"]);
});

test("an exit not taken yet says so, and shows no event", async () => {
  openAt("/runs/r-7k2m?from=verify&to=done%3A");
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  await waitFor(() => expect(pane.querySelector(".filter .fl")).toHaveTextContent("Only verify done"));
  expect(pane.querySelector(".filter .fs")).toHaveTextContent("pass. Not taken yet.");
  expect(within(pane).getByText("Nothing on this exit yet.")).toBeInTheDocument();
});

test("an entry's name in a row selects its step", async () => {
  const user = userEvent.setup();
  const pane = await thread("/runs/r-7k2m");
  await user.click(within(row(pane, "handoff")).getByRole("button", { name: "implement.1" }));
  await waitFor(() => expect(router.state.location.href).toBe("/runs/r-7k2m?step=implement"));
});

test("hovering a handoff lights the arrow it took, and hovering a tell lights its step", async () => {
  const pane = await thread("/runs/r-7k2m");
  fireEvent.mouseEnter(row(pane, "handoff"));
  await waitFor(() => expect(document.querySelector('path.e.hl[data-key="implement>review"]')).not.toBeNull());
  fireEvent.mouseLeave(row(pane, "handoff"));
  await waitFor(() => expect(document.querySelector("path.e.hl")).toBeNull());
  fireEvent.mouseEnter(row(pane, "tell"));
  await waitFor(() => expect(document.querySelector('button.node.hl[data-step="review"]')).not.toBeNull());
});

test("the strip under the canvas shows the last handoff's first line as plain words, or what waits", async () => {
  await thread("/runs/r-7k2m");
  const strip = document.querySelector<HTMLElement>(".canvas-wrap .peek")!;
  expect(strip.querySelector(".ph1")).toHaveTextContent("implement.1 handed off to review");
  expect(strip.querySelector(".pt")).toHaveTextContent(/^Done$/);
  expect(strip.querySelector(".go")).toHaveTextContent("Open the thread");
});

test("the strip of a run with two waits names the first and counts them", async () => {
  await thread("/runs/r-p4r1");
  const strip = document.querySelector<HTMLElement>(".canvas-wrap .peek.needs")!;
  expect(strip.querySelector(".ph1")).toHaveTextContent("asks you");
  expect(strip.querySelector(".pt")).toHaveTextContent(`${ASK_CORRECTNESS} 1 of 2`);
  expect(strip.querySelector(".go")).toHaveTextContent("Answer");
});
