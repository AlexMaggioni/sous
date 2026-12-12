import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { MessageEntry, Run } from "../src/api/contract.ts";
import { NeedsCard } from "../src/pages/needs-card.tsx";
import { openAt, renderAt, runRow } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// What the thread's entries say: a pending approval's draft as Home's card shows it, the brief's
// first paragraph with E's "The full brief" toggle, and setup's note on the place it readied.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const at = (minute: number) => `2026-12-05T09:${String(minute).padStart(2, "0")}:00.000Z`;

function message(seq: number, kind: MessageEntry["kind"], from: string, to: string[], text: string): MessageEntry {
  return { kind, seq, seqs: [seq], from, to, text, at: at(seq), steered: false, read: true, everyone: false };
}

const DRAFT =
  "Draft for v2.4.0:\n\n## New\n- Export invoices as CSV from the invoices page.\n- Dark mode follows the system setting.\n\n## Fixed\n- Dates near midnight UTC showed the wrong day.\n\nI will post it to #releases once you approve.";

// A one-paragraph brief, r-9d4c's, with two sentences: it shows whole.
const QUEUE = "Show the queue position in sous status. A run that waits for a slot should say where it stands in the queue.";

// A one-paragraph brief that runs over a line end: it shows whole.
const RELEASE = "Write the release notes for every change since v2.3.0. Hand the draft to the person for\napproval, then post it to #releases.";

// A brief whose first paragraph is its first line.
const TICKET_FIRST = "Implement this ticket in the current folder.";
const TICKET = `${TICKET_FIRST}\n\nTicket: TK-139 Retry failed webhooks with backoff\n\nA webhook that fails is dropped today.`;

// A brief that is one numbered list: it shows whole, as a list.
const STEPS = ["Fix the date parser so it reads ISO weeks", "Add tests", "Run pnpm test"];
const LIST = STEPS.map((step, at) => `${at + 1}. ${step}`).join("\n");

// A brief whose first paragraph holds "e.g." and that says 21 characters more after it.
const EG_FIRST = "e.g. the date parser fails on ISO weeks, so fix it.";
const EG = `${EG_FIRST}\n\nThen run the tests.`;

// A brief of one paragraph, two sentences, that says at most 20 characters more than its first sentence.
const SHORT_FIRST = "Why does the date test fail?";
const SHORT = `${SHORT_FIRST} Fix it.`;

const SETUP_SAID = "Installed the packages, copied .env from the project, and ran the tests once: 212 passed.";
// Setup's text with its first letter lowercased, as the note reads it after "readied the worktree: ".
const SETUP_READ = `${SETUP_SAID.charAt(0).toLowerCase()}${SETUP_SAID.slice(1)}`;
// Setup's texts whose first letter stays: a capital before a capital, and "I" before a space.
const SETUP_TICKET = "TK-139's branch is checked out, and the packages are installed.";
const SETUP_I = "I installed the packages and ran the tests once.";

const base = runs["r-7k2m"]!;

/** A run of E's ticket team with `thread`, its brief, its place and its open needs. */
function runWith(id: string, brief: string, more: Partial<Run>): Run {
  const run: Run = { ...base, id, brief, needs: [], ...more };
  runs[id] = run;
  return run;
}

runWith("r-y1-draft", "Write the release notes.", {
  thread: [message(1, "approval", "verifier", ["person"], DRAFT)],
  needs: [{ member: "verifier", kind: "approval", seq: 1, text: DRAFT, at: at(1) }],
});
runWith("r-y1-queue", QUEUE, { thread: [message(1, "brief", "person", ["implementer"], QUEUE)] });
runWith("r-y1-release", RELEASE, { place: "folder", thread: [message(1, "brief", "person", ["implementer"], RELEASE)] });
runWith("r-y1-list", LIST, { thread: [message(1, "brief", "person", ["implementer"], LIST)] });
runWith("r-y1-eg", EG, { thread: [message(1, "brief", "person", ["implementer"], EG)] });
runWith("r-y1-setup-tk", TICKET, {
  thread: [message(1, "brief", "person", ["implementer"], TICKET), message(2, "setup", "setup", ["implementer"], SETUP_TICKET)],
});
runWith("r-y1-setup-i", TICKET, {
  thread: [message(1, "brief", "person", ["implementer"], TICKET), message(2, "setup", "setup", ["implementer"], SETUP_I)],
});
runWith("r-y1-ticket", TICKET, {
  thread: [message(1, "brief", "person", ["implementer"], TICKET), message(2, "setup", "setup", ["implementer"], SETUP_SAID)],
});
runWith("r-y1-short", SHORT, {
  place: "folder",
  thread: [message(1, "brief", "person", ["implementer"], SHORT), message(2, "setup", "setup", ["implementer"], SETUP_SAID)],
});

async function openThread(id: string): Promise<HTMLElement> {
  openAt(`/runs/${id}`);
  return screen.findByRole("complementary", { name: "Thread" });
}

/** The closest `row` around the text `text` in the pane. */
async function rowOf(pane: HTMLElement, text: string | RegExp, row: string): Promise<HTMLElement> {
  const found = (await within(pane).findByText(text)).closest(row);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${row} holds ${String(text)}`);
  return found;
}

/** The text of the brief's bubble, without its toggle. */
function bubbleText(pane: HTMLElement): string {
  const bubble = pane.querySelector(".msg.me .bubble");
  if (!(bubble instanceof HTMLElement)) throw new Error("no brief bubble");
  const copy = bubble.cloneNode(true) as HTMLElement;
  copy.querySelector(".gate-w")?.remove();
  return copy.textContent ?? "";
}

test("a pending approval's draft shows its text as written, in E's .draft, as Home's card does", async () => {
  const pane = await openThread("r-y1-draft");
  const draft = await rowOf(pane, /^Draft for v2\.4\.0:/, ".draft");
  expect(draft.textContent).toBe(DRAFT);
  expect(draft.closest(".msg")).toHaveClass("asks");
  expect(within(draft).queryAllByRole("heading")).toHaveLength(0);
  expect(within(draft).queryAllByRole("listitem")).toHaveLength(0);

  // Home's card of the same need shows the same text in its .draft.
  const need = runs["r-y1-draft"]!.needs[0]!;
  const { container } = await renderAt(<NeedsCard run={runRow("r-y1-draft", "Write the release notes.", "waiting")} need={need} count={1} />, "/");
  expect(container.querySelector(".needs-card .draft")?.textContent).toBe(draft.textContent);
});

test("a one-paragraph brief of two sentences shows whole, with no toggle", async () => {
  const pane = await openThread("r-y1-queue");
  await within(pane).findByText("brief");
  expect(bubbleText(pane)).toBe(QUEUE);
  expect(within(pane).queryByRole("button", { name: "The full brief" })).toBeNull();
});

test("a one-paragraph brief that runs over a line end shows whole, with no toggle", async () => {
  const pane = await openThread("r-y1-release");
  await within(pane).findByText("brief");
  expect(bubbleText(pane).replace(/\s+/g, " ")).toBe(RELEASE.replace(/\s+/g, " "));
  expect(within(pane).queryByRole("button", { name: "The full brief" })).toBeNull();
});

test("a brief shows its first paragraph, and The full brief shows the whole brief", async () => {
  const user = userEvent.setup();
  const pane = await openThread("r-y1-ticket");
  await within(pane).findByText("brief");
  expect(bubbleText(pane)).toBe(TICKET_FIRST);
  const toggle = within(pane).getByRole("button", { name: "The full brief" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  await user.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  const whole = pane.querySelector(".out.prose");
  if (!(whole instanceof HTMLElement)) throw new Error("no whole brief");
  expect([...whole.querySelectorAll("p")].map((paragraph) => paragraph.textContent)).toEqual(TICKET.split("\n\n"));
});

test("a brief that is one numbered list shows the whole list, with no toggle", async () => {
  const pane = await openThread("r-y1-list");
  await within(pane).findByText("brief");
  const bubble = pane.querySelector(".msg.me .bubble");
  if (!(bubble instanceof HTMLElement)) throw new Error("no brief bubble");
  expect(within(bubble).getAllByRole("listitem").map((item) => item.textContent)).toEqual(STEPS);
  expect(within(pane).queryByRole("button", { name: "The full brief" })).toBeNull();
});

test("a brief whose first paragraph holds e.g. shows that whole paragraph, and the toggle", async () => {
  expect(EG.length - EG_FIRST.length).toBeGreaterThan(20);
  const pane = await openThread("r-y1-eg");
  await within(pane).findByText("brief");
  expect(bubbleText(pane)).toBe(EG_FIRST);
  expect(within(pane).getByRole("button", { name: "The full brief" })).toBeInTheDocument();
});

test("a one-paragraph brief at most 20 characters longer than its first sentence shows whole with no toggle", async () => {
  expect(SHORT.length - SHORT_FIRST.length).toBeLessThanOrEqual(20);
  const pane = await openThread("r-y1-short");
  await within(pane).findByText("brief");
  expect(within(pane).queryByRole("button", { name: "The full brief" })).toBeNull();
  expect(bubbleText(pane)).toBe(SHORT);
});

test("setup's note reads that it readied the worktree, in a run whose place is a worktree", async () => {
  const pane = await openThread("r-y1-ticket");
  const line = await rowOf(pane, /installed the packages, copied/, ".line");
  expect(line.querySelector(".lt")?.textContent).toBe(`setup readied the worktree: ${SETUP_READ}`);
});

test("setup's note reads that it readied the folder, in a run whose place is a folder", async () => {
  const pane = await openThread("r-y1-short");
  const line = await rowOf(pane, /installed the packages, copied/, ".line");
  expect(line.querySelector(".lt")?.textContent).toBe(`setup readied the folder: ${SETUP_READ}`);
});

test("setup's note keeps a capital first letter that a capital follows", async () => {
  const line = await rowOf(await openThread("r-y1-setup-tk"), /branch is checked out/, ".line");
  expect(line.querySelector(".lt")?.textContent).toBe(`setup readied the worktree: ${SETUP_TICKET}`);
});

test("setup's note keeps an I that a space follows", async () => {
  const line = await rowOf(await openThread("r-y1-setup-i"), /installed the packages and ran/, ".line");
  expect(line.querySelector(".lt")?.textContent).toBe(`setup readied the worktree: ${SETUP_I}`);
});
