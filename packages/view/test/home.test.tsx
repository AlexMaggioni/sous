import type { Avatar, RunRow, Waits } from "@sous-run/sdk";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { AvatarSvg, type AvatarKind } from "../src/ui/avatar.tsx";
import { acts, fetched, holdPolls, homeReads, homeWith, openAt, refusePosts, runRow, settledHomeReads } from "./helpers/app.tsx";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

// E's runs of shared/data.js as GET /runs lists them: r-7k2m's review step asks a question, and
// r-2b7e's approval step waits with two exits and the notes its writer saved. r-3f9a's implement
// step runs the tests.

const BILLING = "/work/billing-api";
const WEB = "/work/web";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const QUESTION =
  'The ticket says "export all invoices". Do you mean the invoices in the current filter, or every invoice of the account? The filtered list is what the page shows, so I lean that way, but it changes what the tests check.';
const DRAFT = "Draft for v2.4.0: 2 new, 1 fixed. Ship it, or send it back with a note.";
const REVISE_WHEN = "The draft needs changes. The note says which.";

const REVIEWER: Avatar = { shape: "hex", color: "lavender" };
const IMPLEMENTER: Avatar = { shape: "blob", color: "sage" };

// RelativeTime counts from a 15 second step, so half a minute more keeps its words at "3m ago".
// The review step runs the agent critic, so its card draws a C (decision 102).
const question: Waits = { kind: "question", entry: "review.1", text: QUESTION, since: minutesAgo(3.5), avatar: REVIEWER, agent: "critic" };
const approval: Waits = {
  kind: "approval",
  entry: "approve.1",
  text: DRAFT,
  since: minutesAgo(9),
  exits: [
    { name: "ship", to: "post", taken: 0 },
    { name: "revise", to: "write", when: REVISE_WHEN, taken: 0 },
  ],
  artifacts: [{ entry: "write.1", file: "notes.md", path: "/home/me/.sous/worktrees/r-2b7e/.sous/out/r-2b7e/write.1/notes.md", bytes: 120, at: minutesAgo(9) }],
};

const ticket: RunRow = {
  ...runRow("r-7k2m", "TK-142 Add CSV export to the invoices page", "waiting"),
  project: BILLING,
  waits: [question],
  at: ["review.1"],
};

const release: RunRow = { ...runRow("r-2b7e", "Release notes since v2.3.0", "waiting"), project: WEB, waits: [approval], at: [] };

const running: RunRow = {
  ...runRow("r-3f9a", "TK-139 Retry failed webhooks with backoff", "running"),
  project: BILLING,
  createdAt: minutesAgo(18),
  at: ["implement.2"],
  avatar: IMPLEMENTER,
  now: "running pnpm test -- webhooks",
};

/** The main area, once Home shows its h1. */
async function home(rows: RunRow[]) {
  openAt("/", homeWith(rows));
  const main = await screen.findByRole("main");
  await within(main).findByRole("heading", { level: 1, name: "Home" });
  return within(main);
}

/** The first needs card of the run titled `title`. */
async function card(main: ReturnType<typeof within>, title: string): Promise<HTMLElement> {
  return (await main.findAllByRole("article", { name: title }))[0] as HTMLElement;
}

/** The svg AvatarSvg draws for `spec`, as a card's head or a row's line draws it. */
function avatarOf(spec: Avatar | { kind: AvatarKind }, size: number, letter?: string): Element {
  const { container } = render(<AvatarSvg spec={spec} size={size} {...(letter ? { letter } : {})} />);
  const svg = container.firstElementChild as Element;
  container.remove();
  return svg;
}

test("r-7k2m's question and r-2b7e's approval show as needs cards, each with its run's folder, its entry, its avatar, when it began to wait and its text", async () => {
  const main = await home([ticket, release, running]);
  expect(main.getByRole("heading", { level: 2, name: "Needs you 2" })).toBeInTheDocument();

  const askedCard = await card(main, ticket.title);
  const asked = within(askedCard);
  expect(asked.getByRole("link", { name: ticket.title })).toHaveAttribute("href", "/runs/r-7k2m");
  expect(asked.getByText("billing-api")).toHaveClass("muted");
  expect(asked.getByText("review.1")).toBeInTheDocument();
  expect(asked.getByText("asks you")).toBeInTheDocument();
  expect(asked.getByText(QUESTION)).toBeInTheDocument();
  expect(asked.getByRole("textbox", { name: "Your answer" })).toHaveAttribute("placeholder", "Your answer goes to review.1");
  expect(asked.getByRole("button", { name: "Send answer" })).toBeInTheDocument();
  // The asking agent's avatar, with the first letter of its agent, as the run view draws an entry's.
  const reviewer = askedCard.querySelector(".ihead svg.av");
  expect(reviewer?.isEqualNode(avatarOf(REVIEWER, 22, "C")), reviewer?.outerHTML).toBe(true);
  expect(askedCard.querySelector(".ihead .when time")).toHaveAttribute("datetime", question.since);
  expect(askedCard.querySelector(".ihead .when")).toHaveTextContent(/^3m ago$/);

  const approveCard = await card(main, release.title);
  const approve = within(approveCard);
  expect(approve.getByRole("link", { name: release.title })).toHaveAttribute("href", "/runs/r-2b7e");
  expect(approve.getByText("web")).toHaveClass("muted");
  expect(approve.getByText("approve.1")).toBeInTheDocument();
  expect(approve.getByText("waits for your approval")).toBeInTheDocument();
  expect(approve.queryByText("asks for your approval")).toBeNull();
  expect(approve.getByText(DRAFT)).toBeInTheDocument();
  // An approval step has no agent, so its card draws the approval's mark.
  const mark = approveCard.querySelector(".ihead svg.av");
  expect(mark?.isEqualNode(avatarOf({ kind: "approval" }, 22)), mark?.outerHTML).toBe(true);
  expect(approveCard.querySelector(".ihead .when time")).toHaveAttribute("datetime", approval.since);
  expect(approve.getByRole("textbox", { name: "Note for approve.1" })).toHaveAttribute("placeholder", "A note for the next step, if you want one.");
  expect(approve.getByText("Pick an exit.")).toBeInTheDocument();
  expect(approve.queryByRole("button", { name: "Send answer" })).toBeNull();

  // One button per exit, with the exit's name, its target and its when in the title.
  const exits = [...approveCard.querySelectorAll("button[data-exit]")];
  expect(exits.map((button) => button.getAttribute("data-exit"))).toEqual(["ship", "revise"]);
  expect(exits[0]).toHaveAttribute("title", "ship to post");
  expect(exits[0]).toHaveTextContent(/^ship$/);
  expect(exits[1]).toHaveAttribute("title", `revise to write. ${REVISE_WHEN}`);
  expect(exits[1]?.querySelector(".xw")).toHaveTextContent("The draft needs changes\u2026");

  // The approval shows the artifacts saved with it, each a link to the artifact view.
  expect(approve.getByRole("link", { name: "notes.md" })).toHaveAttribute("href", "/runs/r-2b7e/artifact?entry=write.1&file=notes.md");

  // A running run is no needs card.
  expect(main.queryByRole("article", { name: running.title })).toBeNull();
});

test("a click on a needs card's run opens that run's page", async () => {
  const user = userEvent.setup();
  const main = await home([ticket, release]);
  await user.click(within(await card(main, ticket.title)).getByRole("link", { name: ticket.title }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-7k2m"));
  const page = within(await screen.findByRole("main"));
  expect(await page.findByText("r-7k2m", { selector: ".run-top .meta .mono" })).toBeInTheDocument();
  expect(page.getByRole("heading", { level: 1, name: ticket.title })).toBeInTheDocument();
});

test("with no waits, Home says Nothing needs you. and shows no card", async () => {
  const main = await home([running]);
  expect(await main.findByText("Nothing needs you.")).toBeInTheDocument();
  expect(main.getByRole("heading", { level: 2, name: "Needs you 0" })).toBeInTheDocument();
  expect(main.queryAllByRole("article")).toEqual([]);
});

test("a question card posts its answer to its entry with tell, and an empty answer posts nothing", async () => {
  const user = userEvent.setup();
  const main = await home([ticket]);
  const asked = within(await card(main, ticket.title));
  const box = asked.getByRole("textbox", { name: "Your answer" });

  await user.click(asked.getByRole("button", { name: "Send answer" }));
  expect(box).toHaveFocus();
  await user.type(box, "   ");
  await user.click(asked.getByRole("button", { name: "Send answer" }));
  expect(acts()).toEqual([]);

  await user.clear(box);
  await user.type(box, "  The filtered list.  ");
  await user.click(asked.getByRole("button", { name: "Send answer" }));
  await waitFor(() => expect(acts()).toHaveLength(1));
  expect(acts()[0]).toMatchObject({ method: "POST", path: "/api/v1/runs/r-7k2m/tell", body: { text: "The filtered list.", entry: "review.1" } });
  await waitFor(() => expect(box).toHaveValue(""));
});

test("an approval card's exit approves its entry with that exit, and with the note when one is written", async () => {
  const user = userEvent.setup();
  const main = await home([release]);
  const approveCard = await card(main, release.title);
  const note = within(approveCard).getByRole("textbox", { name: "Note for approve.1" });
  const exit = (name: string) => approveCard.querySelector(`button[data-exit="${name}"]`) as HTMLElement;

  await user.click(exit("ship"));
  await waitFor(() => expect(acts()).toHaveLength(1));
  expect(acts()[0]).toMatchObject({ method: "POST", path: "/api/v1/runs/r-2b7e/approve", body: { entry: "approve.1", exit: "ship" } });
  expect(acts()[0]?.body).not.toHaveProperty("note");
  await waitFor(() => expect(exit("revise")).toBeEnabled());

  await user.type(note, "  Drop the dark mode line.  ");
  await user.click(exit("revise"));
  await waitFor(() => expect(acts()).toHaveLength(2));
  expect(acts()[1]).toMatchObject({ method: "POST", path: "/api/v1/runs/r-2b7e/approve", body: { entry: "approve.1", exit: "revise", note: "Drop the dark mode line." } });
  await waitFor(() => expect(note).toHaveValue(""));
});

test("a refused answer shows the server's words in a toast and keeps the text", async () => {
  const user = userEvent.setup();
  const main = await home([ticket, release]);
  refusePosts("The question at review.1 was already answered.");
  const asked = within(await card(main, ticket.title));
  const box = asked.getByRole("textbox", { name: "Your answer" });
  await user.type(box, "The filtered list.");
  await user.click(asked.getByRole("button", { name: "Send answer" }));
  expect(await screen.findByText("The question at review.1 was already answered.")).toBeInTheDocument();
  expect(box).toHaveValue("The filtered list.");
});

test("a refused approval shows the server's words in a toast and keeps the note", async () => {
  const user = userEvent.setup();
  const main = await home([release]);
  refusePosts("The approval at approve.1 was already answered.");
  const approveCard = await card(main, release.title);
  const note = within(approveCard).getByRole("textbox", { name: "Note for approve.1" });
  await user.type(note, "Ship it.");
  await user.click(approveCard.querySelector('button[data-exit="ship"]') as HTMLElement);
  expect(await screen.findByText("The approval at approve.1 was already answered.")).toBeInTheDocument();
  expect(note).toHaveValue("Ship it.");
});

/** A second question of r-7k2m, asked after the first. */
const later: Waits = { kind: "question", entry: "implement.2", text: "Should the CSV have a header row?", since: minutesAgo(1), avatar: IMPLEMENTER };

test("a run with two waits shows a card for each, newest first, and Needs you counts the cards", async () => {
  const main = await home([{ ...ticket, waits: [question, later] }]);
  expect(main.getByRole("heading", { level: 2, name: "Needs you 2" })).toBeInTheDocument();
  const cards = main.getAllByRole("article", { name: ticket.title });
  expect(cards).toHaveLength(2);
  expect(within(cards[0] as HTMLElement).getByText(later.text)).toBeInTheDocument();
  expect(within(cards[0] as HTMLElement).getByRole("textbox", { name: "Your answer" })).toHaveAttribute("placeholder", "Your answer goes to implement.2");
  expect(within(cards[1] as HTMLElement).getByText(QUESTION)).toBeInTheDocument();
  expect(within(cards[1] as HTMLElement).getByRole("textbox", { name: "Your answer" })).toHaveAttribute("placeholder", "Your answer goes to review.1");
  // A step that names no agent draws the first letter of the step, as the run view does.
  const drawn = (cards[0] as HTMLElement).querySelector(".ihead svg.av");
  expect(drawn?.isEqualNode(avatarOf(IMPLEMENTER, 22, "I")), drawn?.outerHTML).toBe(true);
});

test("each of two cards of one run answers its own entry", async () => {
  const user = userEvent.setup();
  const main = await home([{ ...ticket, waits: [question, later] }]);
  const second = within(main.getAllByRole("article", { name: ticket.title }).find((each) => within(each).queryByText(later.text)) as HTMLElement);
  await user.type(second.getByRole("textbox", { name: "Your answer" }), "Yes, with the column names.");
  await user.click(second.getByRole("button", { name: "Send answer" }));
  await waitFor(() => expect(acts()).toHaveLength(1));
  expect(acts()[0]).toMatchObject({ path: "/api/v1/runs/r-7k2m/tell", body: { text: "Yes, with the column names.", entry: "implement.2" } });
});

test("the needs cards come newest need first, whatever order GET /runs lists the runs in", async () => {
  const main = await home([release, running, ticket]);
  const titles = main.getAllByRole("article").map((each) => each.getAttribute("aria-label"));
  expect(titles).toEqual([ticket.title, release.title]);
});

test("a waiting run with no wait for the person has no card and shows under Running", async () => {
  const main = await home([{ ...ticket, waits: [] }]);
  expect(main.getByRole("heading", { level: 2, name: "Needs you 0" })).toBeInTheDocument();
  expect(main.queryAllByRole("article")).toEqual([]);
  expect(main.getByRole("heading", { level: 2, name: "Running 1" })).toBeInTheDocument();
  expect(main.getByRole("link", { name: new RegExp(ticket.title) })).toHaveAttribute("href", "/runs/r-7k2m");
});

test("a running run shows its folder, when it started, and its entry at work with its avatar and what it does now; one with none at work shows no such line", async () => {
  const idle: RunRow = { ...runRow("r-8d2e", "Fix the failing date test", "running"), project: WEB, createdAt: minutesAgo(6), at: [] };
  // Entries at work with no now line, as a script step's: the line names them.
  const two: RunRow = { ...runRow("r-9p2l", "Review PR 88", "running"), project: BILLING, createdAt: minutesAgo(18), at: ["review.1/correctness/correctness.1", "review.1/style/style.1"] };
  const main = await home([running, idle, two]);
  expect(main.getByRole("heading", { level: 2, name: "Running 3" })).toBeInTheDocument();

  const row = main.getByRole("link", { name: new RegExp(running.title) });
  expect(row).toHaveAttribute("href", "/runs/r-3f9a");
  expect(row.querySelector(".r")).toHaveTextContent(/^billing-api, started 18m ago$/);
  expect(row.querySelector(".s")).toHaveTextContent(/^implement\.2 is running pnpm test -- webhooks$/);
  const drawn = row.querySelector(".s svg.av");
  expect(drawn?.isEqualNode(avatarOf(IMPLEMENTER, 16)), drawn?.outerHTML).toBe(true);

  const quiet = main.getByRole("link", { name: new RegExp(idle.title) });
  expect(quiet.querySelector(".r")).toHaveTextContent(/^web, started 6m ago$/);
  expect(quiet.querySelector(".s")).toBeNull();

  const both = main.getByRole("link", { name: new RegExp(two.title) });
  expect(both.querySelector(".s")).toHaveTextContent(/^At work: review\.1\/correctness\/correctness\.1, review\.1\/style\/style\.1$/);
  expect(both.querySelector(".s svg")).toBeNull();
});

test("Finished lists the runs at rest, latest end first, each with its folder, its status, when it ended and its result or reason", async () => {
  const done: RunRow = { ...runRow("r-9d4c", "Bump the parser", "done"), project: "/work/sous", createdAt: minutesAgo(95), endedAt: minutesAgo(61), result: "The parser is at 3.1." };
  const failed: RunRow = { ...runRow("r-1c5f", "Upgrade to Node 24", "failed"), project: BILLING, createdAt: minutesAgo(40), endedAt: minutesAgo(10), reason: "pnpm test failed with code 1." };
  // A blocked run has not ended, so its time is its start.
  const blocked: RunRow = { ...runRow("r-6e0b", "Retry the flaky test", "blocked"), project: WEB, createdAt: minutesAgo(30), reason: "The step test was entered 3 times, its cap." };
  const main = await home([done, failed, blocked, running]);
  expect(main.getByRole("heading", { level: 2, name: "Finished 3" })).toBeInTheDocument();
  expect(main.getByRole("heading", { level: 2, name: "Running 1" })).toBeInTheDocument();

  const finished = main.getByRole("heading", { level: 2, name: "Finished 3" }).parentElement as HTMLElement;
  const rows = within(finished).getAllByRole("link");
  expect(rows.map((row) => row.getAttribute("href"))).toEqual(["/runs/r-1c5f", "/runs/r-6e0b", "/runs/r-9d4c"]);
  expect(rows.map((row) => row.querySelector(".r")?.textContent)).toEqual(["billing-api, failed 10m ago", "web, blocked 30m ago", "sous, done 1h ago"]);
  expect(rows.map((row) => row.querySelector(".t")?.textContent)).toEqual([failed.title, blocked.title, done.title]);
  expect(rows.map((row) => row.querySelector(".s")?.textContent)).toEqual([failed.reason, blocked.reason, done.result]);
});

test("a stopped run with an open question shows once, under Finished, and Needs you leaves it out", async () => {
  const stopped: RunRow = {
    ...runRow("r-5c1d", "TK-150 Paginate the invoices export", "stopped"),
    project: BILLING,
    endedAt: minutesAgo(20),
    reason: "Stopped from the page.",
    waits: [{ ...question, entry: "review.2" }],
    at: [],
  };
  const main = await home([ticket, stopped]);
  expect(main.getByRole("heading", { level: 2, name: "Needs you 1" })).toBeInTheDocument();
  expect(main.getAllByRole("article")).toHaveLength(1);
  expect(main.queryByRole("article", { name: stopped.title })).toBeNull();
  expect(main.getByRole("heading", { level: 2, name: "Finished 1" })).toBeInTheDocument();
  const links = main.getAllByRole("link", { name: new RegExp(stopped.title) });
  expect(links).toHaveLength(1);
  expect(links[0]).toHaveAttribute("href", "/runs/r-5c1d");
});

test("at 375 wide Home's head has Start a run", async () => {
  vi.stubGlobal("matchMedia", (query: string) => {
    const max = /max-width:\s*(\d+)px/.exec(query);
    const min = /min-width:\s*(\d+)px/.exec(query);
    const matches = (!min || 375 >= Number(min[1])) && (!max || 375 <= Number(max[1]));
    return { matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false };
  });
  const main = await home([ticket]);
  const head = main.getByRole("heading", { level: 1, name: "Home" }).parentElement as HTMLElement;
  expect(within(head).getByRole("link", { name: "Start a run" })).toHaveAttribute("href", "/start");
});

test("a send from a needs card makes Home's list read again", async () => {
  const undo = holdPolls();
  try {
    const user = userEvent.setup();
    const main = await home([ticket]);
    const asked = within(await card(main, ticket.title));
    const before = await settledHomeReads();
    await user.type(asked.getByRole("textbox", { name: "Your answer" }), "The filtered list.");
    await user.click(asked.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(acts()).toHaveLength(1));
    expect(acts()[0]?.path).toBe("/api/v1/runs/r-7k2m/tell");
    await waitFor(() => expect(homeReads()).toBeGreaterThan(before));
  } finally {
    undo();
  }
});

test("Home reads only the API's v1 paths and has no schedules section", async () => {
  const main = await home([ticket, release, running]);
  await settledHomeReads();
  expect(fetched.length).toBeGreaterThan(0);
  for (const path of fetched) expect(path).toMatch(/^\/api\/v1\//);
  expect(fetched.filter((path) => /schedule/i.test(path))).toEqual([]);
  expect(main.queryByRole("heading", { level: 2, name: /^Next/ })).toBeNull();
  expect(main.queryByText(/sous service install/)).toBeNull();
  expect(main.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Needs you 2", "Running 1", "Finished 0"]);
});
