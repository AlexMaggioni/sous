import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { AgentRow, Home, Project, RunRow, RunStatus } from "../src/api/contract.ts";
import { router } from "../src/router.tsx";
import { fetched, openAt, runRow } from "./helpers/app.tsx";
import { agentRows, billing, catalogHome, catalogPaths, skillRows, web } from "./helpers/catalog.ts";
import { platformOf, windowOf } from "./helpers/window.ts";

// The search palette: a dialog over the page that finds runs, workflows, agents, skills and MCP
// servers, opened by Cmd+K on a Mac (Ctrl+K elsewhere), by the sidebar's Search row, and on a phone
// by the topbar's search button. Enter or a click opens the thing's page and closes it.

let undoPlatform = () => {};

afterEach(() => {
  undoPlatform();
  undoPlatform = () => {};
  vi.unstubAllGlobals();
  localStorage.clear();
});

const LABEL = "Search runs, workflows, agents, skills and MCP servers";

/** A top run of /api/home in `project`, made `hour` o'clock on E's day. */
const row = (id: string, title: string, status: RunStatus, project: Project, hour: number): RunRow => ({
  ...runRow(id, title, status),
  project,
  createdAt: `2026-12-05T${String(hour).padStart(2, "0")}:00:00.000Z`,
});

// Seven runs, newest first as /api/home lists them. Two need the person, and both are older than
// the newest five.
const runs = [
  row("r-2", "Release notes for 0.9", "running", web, 14),
  row("r-4", "Rename the flag", "done", billing, 13),
  row("r-5", "Bump the lockfile", "failed", web, 12),
  row("r-6", "Upgrade to Node 24", "stopped", billing, 11),
  row("r-7", "Retry webhooks", "done", web, 10),
  row("r-1", "Fix the invoice filter", "waiting", billing, 9),
  row("r-3", "Ticket ENG-412", "waiting", web, 8),
];
const home: Home = { ...catalogHome, runs };

// A second agent named reviewer, billing-api's, beside the user's reviewer.
const userReviewer = agentRows.find((agent) => agent.name === "reviewer") as AgentRow;
const billingReviewer: AgentRow = { ...userReviewer, project: billing, file: "/work/billing-api/.claude/agents/reviewer.md", description: "Checks billing changes" };
const gets = () => ({ ...catalogPaths(), "/api/agents": [...agentRows, billingReviewer] });

const pathNow = () => window.location.pathname + window.location.search;
const heading = async (name: string) => within(await screen.findByRole("main")).findByRole("heading", { level: 1, name });
const field = () => screen.getByRole("combobox", { name: LABEL });
const palette = () => screen.queryByRole("dialog", { name: "Search" });

/** The text of `element` that a screen reader reads: its text without the parts hidden from it, such as an avatar's letter. */
function spokenText(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent ?? "";
}

/** The options of the group under `heading`, by their accessible names. */
const groupOptions = (heading: string) => within(screen.getByRole("group", { name: heading })).getAllByRole("option").map(spokenText);

/** The options whose name is `name`: the name then the muted part, or the name alone. */
const optionsNamed = (name: string) => screen.queryAllByRole("option").filter((option) => option.querySelector(".t")?.textContent === name);

/** Opens the page at `path` at 1440 wide on `platform`, and waits for its heading. */
async function openPage(path: string, title: string, platform = "MacIntel") {
  windowOf(1440);
  undoPlatform = platformOf(platform);
  openAt(path, home, { gets: gets() });
  await heading(title);
}

/** Opens the palette by its Search row and types `query`. */
async function search(user: ReturnType<typeof userEvent.setup>, query: string) {
  await user.click(screen.getByRole("button", { name: "Search" }));
  await waitFor(() => expect(field()).toHaveFocus());
  if (query) await user.type(field(), query);
}

test("on a Mac Cmd+K opens the palette from a field and prevents the default, and Cmd+K again closes it", async () => {
  await openPage("/start?size=session", "Start a run");
  const user = userEvent.setup();
  const prompt = await screen.findByPlaceholderText("Fix the failing date test.");
  await user.click(prompt);

  await user.keyboard("{Control>}k{/Control}");
  expect(palette()).toBeNull();
  await user.keyboard("{Meta>}k{/Meta}");
  expect(await screen.findByRole("dialog", { name: "Search" })).toBeInTheDocument();
  await waitFor(() => expect(field()).toHaveFocus());

  await user.keyboard("{Meta>}k{/Meta}");
  await waitFor(() => expect(palette()).toBeNull());
  await waitFor(() => expect(prompt).toHaveFocus());
});

test("elsewhere Ctrl+K opens the palette, and the keydown's default is prevented", async () => {
  await openPage("/", "Home", "Linux x86_64");
  const event = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true });
  document.body.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(await screen.findByRole("dialog", { name: "Search" })).toBeInTheDocument();
});

test("the Search row shows the shortcut and opens the palette, and Escape closes it and gives the focus back", async () => {
  await openPage("/", "Home");
  const user = userEvent.setup();
  const rowButton = within(document.getElementById("side") as HTMLElement).getByRole("button", { name: "Search" });
  expect(within(rowButton).getByText("⌘K")).toBeInTheDocument();

  await search(user, "");
  expect(screen.getByRole("dialog", { name: "Search" })).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(palette()).toBeNull());
  await waitFor(() => expect(rowButton).toHaveFocus());
});

test("at 375 wide the topbar's search button opens the palette, and so does the drawer's Search row", async () => {
  windowOf(375);
  openAt("/", home, { gets: gets() });
  await heading("Home");
  const user = userEvent.setup();

  await user.click(within(screen.getByRole("banner")).getByRole("button", { name: "Search" }));
  await waitFor(() => expect(field()).toHaveFocus());
  await user.keyboard("{Escape}");
  await waitFor(() => expect(palette()).toBeNull());

  await user.click(screen.getByRole("button", { name: "Open the sidebar" }));
  const drawer = await screen.findByRole("dialog");
  await user.click(within(drawer).getByRole("button", { name: "Search" }));
  await waitFor(() => expect(field()).toHaveFocus());
  expect(screen.getByRole("dialog", { name: "Search" })).toBeInTheDocument();
});

test("the Build lists load once the first page has shown, after its home, with the palette never opened", async () => {
  await openPage("/", "Home");
  const lists = ["/api/workflows", "/api/agents", "/api/skills", "/api/mcp"];
  await waitFor(() => expect(lists.every((path) => fetched.includes(path))).toBe(true));
  expect(palette()).toBeNull();
  // The page read its home before any list.
  expect(fetched.indexOf("/api/home")).toBeGreaterThanOrEqual(0);
  expect(fetched.slice(0, fetched.indexOf("/api/home") + 1).filter((path) => lists.includes(path))).toEqual([]);
});

test("with an empty query it lists the runs that need you, then the newest, then the Build groups, 5 each at most", async () => {
  await openPage("/", "Home");
  const user = userEvent.setup();
  await search(user, "");
  await screen.findByRole("group", { name: "MCP servers" });

  const waiting = runs.filter((run) => run.needsYou);
  const rest = runs.filter((run) => !run.needsYou);
  const titles = [...waiting, ...rest].slice(0, 5).map((run) => run.title);
  expect(groupOptions("Runs").map((text) => titles.find((title) => text.startsWith(title)))).toEqual(titles);
  expect(groupOptions("Workflows")).toHaveLength(3);
  expect(groupOptions("Agents")).toHaveLength(5);
  expect(groupOptions("Skills")).toHaveLength(Math.min(5, skillRows.length));
  expect(groupOptions("MCP servers")).toHaveLength(3);
});

test.each([
  ["Runs", "invoice", "Fix the invoice filter"],
  ["Runs", "r-3", "Ticket ENG-412"],
  ["Runs", "billing-api", "Upgrade to Node 24"],
  ["Runs", "failed", "Bump the lockfile"],
  ["Runs", "needs you", "Ticket ENG-412"],
  ["Workflows", "implement-ticket", "implement-ticket"],
  ["Workflows", "get them approved", "release-notes"],
  ["Agents", "verifier", "verifier"],
  ["Agents", "fresh context", "reviewer"],
  ["Agents", "web", "writer"],
  ["Skills", "qa-proof", "qa-proof"],
  ["Skills", "security problems", "security-review"],
  ["MCP servers", "linear", "linear"],
  ["MCP servers", "web", "slack"],
])("under %s the query %s finds %s", async (group, query, name) => {
  await openPage("/", "Home");
  const user = userEvent.setup();
  await search(user, query);
  await waitFor(() => expect(groupOptions(group).some((text) => text.startsWith(name))).toBe(true));
});

test("a row shows its project or its description as its muted part", async () => {
  await openPage("/", "Home");
  const user = userEvent.setup();
  await search(user, "implement-ticket");
  const [flow] = await waitFor(() => {
    const found = optionsNamed("implement-ticket");
    expect(found).toHaveLength(1);
    return found;
  });
  expect(flow?.textContent).toContain("billing-api");
  await user.clear(field());
  await user.type(field(), "invoice");
  const [run] = await waitFor(() => {
    const found = optionsNamed("Fix the invoice filter");
    expect(found).toHaveLength(1);
    return found;
  });
  expect(run?.textContent).toContain("billing-api");
});

test("two agents named reviewer in two projects both show, and each opens its own page", async () => {
  await openPage("/", "Home");
  const user = userEvent.setup();
  await search(user, "reviewer");
  await waitFor(() => expect(optionsNamed("reviewer")).toHaveLength(2));
  const billingRow = optionsNamed("reviewer").find((option) => option.textContent?.includes("billing-api"));
  expect(billingRow).toBeDefined();
  await user.click(billingRow as HTMLElement);
  await waitFor(() => expect(pathNow()).toBe(`/agents/reviewer?project=${encodeURIComponent(billing.dir)}`));
  await waitFor(() => expect(palette()).toBeNull());

  await search(user, "reviewer");
  await waitFor(() => expect(optionsNamed("reviewer")).toHaveLength(2));
  const userRow = optionsNamed("reviewer").find((option) => !option.textContent?.includes("billing-api"));
  await user.click(userRow as HTMLElement);
  await waitFor(() => expect(pathNow()).toBe("/agents/reviewer?project=~"));
});

test("the arrow keys move the highlight, and Enter opens the highlighted page with its ?project and closes the palette", async () => {
  await openPage("/", "Home");
  const user = userEvent.setup();
  await search(user, "release-notes");
  await waitFor(() => expect(optionsNamed("release-notes")).toHaveLength(2));
  const selected = () => screen.getAllByRole("option").filter((option) => option.getAttribute("aria-selected") === "true");
  await waitFor(() => expect(selected()).toHaveLength(1));
  const first = selected()[0];
  await user.keyboard("{ArrowDown}");
  expect(selected()).toHaveLength(1);
  expect(selected()[0]).not.toBe(first);
  await user.keyboard("{ArrowUp}");
  expect(selected()[0]).toBe(first);

  // Down to the workflow release-notes, under Workflows.
  const flow = within(screen.getByRole("group", { name: "Workflows" })).getAllByRole("option")[0] as HTMLElement;
  for (let step = 0; step < 10 && selected()[0] !== flow; step += 1) await user.keyboard("{ArrowDown}");
  expect(selected()[0]).toBe(flow);
  await user.keyboard("{Enter}");
  await waitFor(() => expect(pathNow()).toBe(`/workflows/release-notes?project=${encodeURIComponent(web.dir)}`));
  expect(router.state.location.search).toEqual({ project: web.dir });
  await waitFor(() => expect(palette()).toBeNull());
});

test("Enter on a run opens its page, and on an MCP server opens its page with no ?project", async () => {
  await openPage("/", "Home");
  const user = userEvent.setup();
  await search(user, "lockfile");
  await waitFor(() => expect(optionsNamed("Bump the lockfile")).toHaveLength(1));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(pathNow()).toBe("/runs/r-5"));

  await search(user, "github");
  await waitFor(() => expect(optionsNamed("github")).toHaveLength(1));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(pathNow()).toBe("/mcp/github"));
});

test("with a query the best match comes first and has the highlight, whatever its group", async () => {
  await openPage("/", "Home");
  const user = userEvent.setup();
  // "writ" starts the agent writer's name, and its letters also come one by one in implement-ticket's
  // description, a weak match in a group above Agents.
  await search(user, "writ");
  await waitFor(() => expect(optionsNamed("writer")).toHaveLength(1));
  const options = screen.getAllByRole("option");
  expect(options[0]?.querySelector(".t")?.textContent).toBe("writer");
  expect(options[0]).toHaveAttribute("aria-selected", "true");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(pathNow()).toBe(`/agents/writer?project=${encodeURIComponent(web.dir)}`));
});

test("a query that starts a name ranks above one that starts a later word", async () => {
  await openPage("/", "Home");
  const user = userEvent.setup();
  // "review" starts the agent reviewer's name. It also starts a word of the descriptions of
  // implement-ticket and implementer, which come first in their lists.
  await search(user, "review");
  await waitFor(() => expect(optionsNamed("implementer")).toHaveLength(1));
  const first = screen.getAllByRole("option")[0];
  expect(first?.querySelector(".t")?.textContent).toBe("reviewer");
  expect(first).toHaveAttribute("aria-selected", "true");
  const agents = groupOptions("Agents");
  expect(agents.findIndex((text) => text.startsWith("reviewer"))).toBeLessThan(agents.findIndex((text) => text.startsWith("implementer")));
});

test('with no match the palette says Nothing matches "<query>".', async () => {
  await openPage("/", "Home");
  const user = userEvent.setup();
  await search(user, "zzqqxx");
  expect(await within(screen.getByRole("dialog", { name: "Search" })).findByText('Nothing matches "zzqqxx".')).toBeInTheDocument();
  expect(screen.queryAllByRole("option")).toEqual([]);
});

test("the no-match line sits in a polite status region, there before the person types, so a screen reader hears it", async () => {
  await openPage("/", "Home");
  const user = userEvent.setup();
  await search(user, "");
  const status = within(screen.getByRole("dialog", { name: "Search" })).getByRole("status");
  expect(status).toHaveTextContent("");
  await user.type(field(), "zzqqxx");
  await waitFor(() => expect(status).toHaveTextContent('Nothing matches "zzqqxx".'));
  await user.clear(field());
  await user.type(field(), "writ");
  await waitFor(() => expect(status).toHaveTextContent(""));
});

test("search never matches the text of a run's need or message", async () => {
  windowOf(1440);
  undoPlatform = platformOf("MacIntel");
  const asking: RunRow = {
    ...row("r-9", "Fix the invoice filter", "waiting", billing, 15),
    needs: [{ member: "reviewer", kind: "question", seq: 3, text: "Should the quokka export keep its header?", at: "2026-12-05T15:00:00.000Z" }],
  };
  openAt("/", { ...home, runs: [asking, ...runs] }, { gets: gets() });
  await heading("Home");
  const user = userEvent.setup();
  await search(user, "quokka");
  expect(await within(screen.getByRole("dialog", { name: "Search" })).findByText('Nothing matches "quokka".')).toBeInTheDocument();
  expect(screen.queryAllByRole("option")).toEqual([]);
});

test("at 375 wide, closing the palette opened from the drawer gives the focus to the menu button, as the drawer is gone", async () => {
  windowOf(375);
  openAt("/", home, { gets: gets() });
  await heading("Home");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Open the sidebar" }));
  const drawer = await screen.findByRole("dialog");
  await user.click(within(drawer).getByRole("button", { name: "Search" }));
  await waitFor(() => expect(field()).toHaveFocus());
  await user.keyboard("{Escape}");
  await waitFor(() => expect(palette()).toBeNull());
  await waitFor(() => expect(screen.getByRole("button", { name: "Open the sidebar" })).toHaveFocus());
});
