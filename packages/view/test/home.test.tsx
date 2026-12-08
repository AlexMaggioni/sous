import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { Avatar, Color, HelperRow, MemberAvatar, Need, RunRow, Shape } from "../src/api/contract.ts";
import { router } from "../src/router.tsx";
import { AvatarSvg } from "../src/ui/avatar.tsx";
import { holdPolls, homeReads, homeWith, openAt, posts, runRow, settledHomeReads } from "./helpers/app.tsx";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

// E's runs of shared/data.js as /api/home lists them: r-7k2m's reviewer asks a question, and
// r-2b7e's writer waits for an approval whose route to done runs scripts/post-release.sh.

const billing = { name: "billing-api", dir: "/work/billing-api" };
const web = { name: "web", dir: "/work/web" };

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const avatar = (shape: Shape, color: Color): Avatar => ({ shape, color, picked: { shape: false, color: false } });
const member = (name: string, shape: Shape, color: Color): MemberAvatar => ({ member: name, agent: name, avatar: avatar(shape, color) });

const QUESTION =
  'The ticket says "export all invoices". Do you mean the invoices in the current filter, or every invoice of the account? The filtered list is what the page shows, so I lean that way, but it changes what the tests check.';
const DRAFT = "Draft for v2.4.0: 2 new, 1 fixed. I will post it to #releases once you approve.";

const question: Need = { member: "reviewer", kind: "question", seq: 9, text: QUESTION, at: minutesAgo(3) };
const approval: Need = { member: "writer", kind: "approval", seq: 2, text: DRAFT, at: minutesAgo(9), next: "scripts/post-release.sh" };

const ticket: RunRow = {
  ...runRow("r-7k2m", "TK-142 Add CSV export to the invoices page", "waiting"),
  project: billing,
  needs: [question],
  avatars: [member("implementer", "blob", "sage"), member("reviewer", "hex", "lavender"), member("verifier", "square", "teal")],
};

/** r-2b7e, with the approval it waits on. */
const release = (need: Need): RunRow => ({
  ...runRow("r-2b7e", "Release notes since v2.3.0", "waiting"),
  project: web,
  needs: [need],
  avatars: [member("writer", "drop", "rose")],
});

const running: RunRow = {
  ...runRow("r-3f9a", "TK-139 Retry failed webhooks with backoff", "running"),
  project: billing,
  holder: { member: "implementer", state: "working", now: "running pnpm test -- webhooks" },
  avatars: [member("implementer", "blob", "sage")],
};

/** The main area, once Home shows its h1. */
async function home(rows: RunRow[]) {
  openAt("/", homeWith(rows));
  const main = await screen.findByRole("main");
  await within(main).findByRole("heading", { level: 1, name: "Home" });
  return within(main);
}

/** The needs card of the run titled `title`. */
async function card(main: ReturnType<typeof within>, title: string): Promise<HTMLElement> {
  return main.findByRole("article", { name: title });
}

/** The avatar E's needsCard draws for `spec`: av(from, { run }, 22), with the name's first letter. */
function avatarOf(spec: Avatar, name: string): Element {
  const { container } = render(<AvatarSvg spec={spec} letter={name.charAt(0).toUpperCase()} size={22} />);
  const svg = container.firstElementChild as Element;
  container.remove();
  return svg;
}

test("r-7k2m's question and r-2b7e's approval show as needs cards, each with its member's avatar", async () => {
  const main = await home([ticket, release(approval), running]);
  expect(main.getByRole("heading", { level: 2, name: "Needs you 2" })).toBeInTheDocument();

  const asked = within(await card(main, ticket.title));
  expect(asked.getByText("reviewer")).toBeInTheDocument();
  expect(asked.getByText("asks you")).toBeInTheDocument();
  expect(asked.getByText(QUESTION)).toBeInTheDocument();
  expect(asked.getByRole("textbox", { name: "Your answer" })).toHaveAttribute("placeholder", "Your answer goes to reviewer");
  expect(asked.getByRole("button", { name: "Send answer" })).toBeInTheDocument();
  const reviewer = (await card(main, ticket.title)).querySelector(".ihead svg.av");
  expect(reviewer?.isEqualNode(avatarOf(avatar("hex", "lavender"), "reviewer")), reviewer?.outerHTML).toBe(true);

  const approve = within(await card(main, "Release notes since v2.3.0"));
  expect(approve.getByText("writer")).toBeInTheDocument();
  expect(approve.getByText("asks for your approval")).toBeInTheDocument();
  expect(approve.getByText(DRAFT)).toBeInTheDocument();
  expect(approve.getByRole("textbox", { name: "Note for writer" })).toBeInTheDocument();
  expect(approve.getByRole("button", { name: "Approve" })).toBeInTheDocument();
  expect(approve.getByRole("button", { name: "Send back" })).toBeInTheDocument();
  const writer = (await card(main, "Release notes since v2.3.0")).querySelector(".ihead svg.av");
  expect(writer?.isEqualNode(avatarOf(avatar("drop", "rose"), "writer")), writer?.outerHTML).toBe(true);

  // A running run is no needs card.
  expect(main.queryByRole("article", { name: running.title })).toBeNull();
});

test("the approval card's hint names the command its next route runs", async () => {
  const main = await home([release(approval)]);
  const hint = within(await card(main, "Release notes since v2.3.0")).getByText("scripts/post-release.sh");
  expect(hint).toHaveClass("mono");
  expect(hint.parentElement).toHaveTextContent(/^Approve runs scripts\/post-release\.sh next\.$/);
});

test("an approval whose need has no next shows no hint", async () => {
  const { next: _next, ...withoutNext } = approval;
  const main = await home([release(withoutNext)]);
  const approve = await card(main, "Release notes since v2.3.0");
  expect(within(approve).getByText(DRAFT)).toBeInTheDocument();
  expect(approve).not.toHaveTextContent(/Approve runs/);
});

test("a click on a needs card's run opens that run's page", async () => {
  const user = userEvent.setup();
  const main = await home([ticket, release(approval)]);
  await user.click(within(await card(main, ticket.title)).getByRole("link", { name: ticket.title }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-7k2m"));
  const page = within(await screen.findByRole("main"));
  expect(await page.findByText("r-7k2m", { selector: ".run-top .meta .mono" })).toBeInTheDocument();
  expect(page.getByRole("heading", { level: 1, name: ticket.title })).toBeInTheDocument();
});

test("with no needs, Home says Nothing needs you. and shows no card", async () => {
  const main = await home([running]);
  expect(await main.findByText("Nothing needs you.")).toBeInTheDocument();
  expect(main.getByRole("heading", { level: 2, name: "Needs you 0" })).toBeInTheDocument();
  expect(main.queryAllByRole("article")).toEqual([]);
});

test("a card's buttons post as the box does: an empty answer or send back posts nothing", async () => {
  const user = userEvent.setup();
  const main = await home([ticket, release(approval)]);
  const asked = within(await card(main, ticket.title));
  const approve = within(await card(main, "Release notes since v2.3.0"));

  await user.click(asked.getByRole("button", { name: "Send answer" }));
  await user.click(approve.getByRole("button", { name: "Send back" }));
  expect(approve.getByRole("textbox", { name: "Note for writer" })).toHaveFocus();
  expect(posts).toEqual([]);

  await user.type(asked.getByRole("textbox", { name: "Your answer" }), "The filtered list.");
  await user.click(asked.getByRole("button", { name: "Send answer" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ path: "/runs/r-7k2m/tell", contentType: "application/json", body: { text: "The filtered list.", member: "reviewer" } });

  await user.click(approve.getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]).toEqual({ path: "/runs/r-2b7e/approve", contentType: "application/json", body: { member: "writer" } });

  await user.type(approve.getByRole("textbox", { name: "Note for writer" }), "Drop the dark mode line.");
  await user.click(approve.getByRole("button", { name: "Send back" }));
  await waitFor(() => expect(posts).toHaveLength(3));
  expect(posts[2]).toEqual({ path: "/runs/r-2b7e/tell", contentType: "application/json", body: { text: "Drop the dark mode line.", member: "writer" } });
});

test("Approve with a note sends the note", async () => {
  const user = userEvent.setup();
  const main = await home([release(approval)]);
  const approve = within(await card(main, "Release notes since v2.3.0"));
  await user.type(approve.getByRole("textbox", { name: "Note for writer" }), "  Ship it.  ");
  await user.click(approve.getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ path: "/runs/r-2b7e/approve", contentType: "application/json", body: { member: "writer", note: "Ship it." } });
});

test("a run with two needs shows one card, with its oldest need and 1 of 2, and Needs you counts the cards", async () => {
  const later: Need = { member: "implementer", kind: "question", seq: 11, text: "Should the CSV have a header row?", at: minutesAgo(1) };
  const main = await home([{ ...ticket, needs: [question, later] }]);
  expect(main.getByRole("heading", { level: 2, name: "Needs you 1" })).toBeInTheDocument();
  expect(main.getAllByRole("article")).toHaveLength(1);
  const asked = within(await card(main, ticket.title));
  expect(asked.getByText(QUESTION)).toBeInTheDocument();
  expect(asked.queryByText(later.text)).toBeNull();
  expect(asked.getByText("reviewer")).toBeInTheDocument();
  expect(asked.getByText("1 of 2")).toHaveClass("muted");
});

test("a run with one need shows no count of its needs", async () => {
  const main = await home([ticket]);
  expect(await card(main, ticket.title)).not.toHaveTextContent(/\d of \d/);
});

test("a waiting run whose only need sits in a helper has no card and shows under Running", async () => {
  const helper: HelperRow = {
    id: "r-9h1c",
    name: "explore",
    member: "implementer",
    status: "waiting",
    needsYou: true,
    depth: 1,
    task: "Find where the invoices page builds its table.",
    joined: false,
    join: { run: "r-9h1c", member: "explore", can: true, command: "sous join r-9h1c explore" },
    kind: "session",
    members: [{ name: "explore", harness: "claude" }],
    place: "folder",
    folder: "/work/web",
  };
  const main = await home([{ ...ticket, needs: [], needsYou: true, helpers: [helper] }]);
  expect(main.getByRole("heading", { level: 2, name: "Needs you 0" })).toBeInTheDocument();
  expect(main.queryAllByRole("article")).toEqual([]);
  expect(main.getByRole("heading", { level: 2, name: "Running 1" })).toBeInTheDocument();
  expect(main.getByRole("link", { name: new RegExp(ticket.title) })).toHaveAttribute("href", "/runs/r-7k2m");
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
  const release = holdPolls();
  try {
    const user = userEvent.setup();
    const main = await home([ticket]);
    const asked = within(await card(main, ticket.title));
    const before = await settledHomeReads();
    await user.type(asked.getByRole("textbox", { name: "Your answer" }), "The filtered list.");
    await user.click(asked.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.path).toBe("/runs/r-7k2m/tell");
    await waitFor(() => expect(homeReads()).toBeGreaterThan(before));
  } finally {
    release();
  }
});

test("a stopped run with an open question shows once, under Finished, and Needs you leaves it out", async () => {
  const stopped: RunRow = {
    ...runRow("r-5c1d", "TK-150 Paginate the invoices export", "stopped"),
    project: billing,
    endedAt: minutesAgo(20),
    reason: "Stopped from the page.",
    needs: [{ ...question, seq: 4 }],
    avatars: [member("reviewer", "hex", "lavender")],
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

test("a running session with no holder says its member is idle, with its avatar", async () => {
  const session: RunRow = {
    ...runRow("r-8d2e", "Fix the failing date test", "running"),
    size: "session",
    project: billing,
    avatars: [member("setup", "circle", "slate"), member("overseer", "square", "olive"), member("agent", "blob", "teal")],
  };
  const main = await home([session]);
  expect(main.getByRole("heading", { level: 2, name: "Running 1" })).toBeInTheDocument();
  const row = main.getByRole("link", { name: new RegExp(session.title) });
  const line = row.querySelector(".s");
  expect(line).toHaveTextContent(/^agent is idle$/);
  const drawn = line?.querySelector("svg.av");
  const { container } = render(<AvatarSvg spec={avatar("blob", "teal")} size={16} />);
  const expected = container.firstElementChild as Element;
  container.remove();
  expect(drawn?.isEqualNode(expected), drawn?.outerHTML).toBe(true);
});

test("the needs cards come newest need first, whatever order sous serve lists the runs in", async () => {
  const notes = release(approval);
  const main = await home([notes, running, ticket]);
  const titles = main.getAllByRole("article").map((each) => each.getAttribute("aria-label"));
  expect(titles).toEqual([ticket.title, notes.title]);
});
