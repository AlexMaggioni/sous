import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { homeWith, openAt, runRow } from "./helpers/app.tsx";
import { agentRows, catalogPaths, mcpRows, skillRows, workflowRows } from "./helpers/catalog.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** A window this many pixels wide: matchMedia answers min-width and max-width queries for it. */
function windowOf(width: number): void {
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    const max = /max-width:\s*(\d+)px/.exec(query);
    const matches = (!min || width >= Number(min[1])) && (!max || width <= Number(max[1]));
    return { matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false };
  });
}

const where = async () => within(await screen.findByRole("banner"));
const heading = async (name: string) => within(await screen.findByRole("main")).findByRole("heading", { level: 1, name });
const pathNow = () => window.location.pathname + window.location.search;

/**
 * The run page of `id` shows: the route /runs/$id matched with `id` and `search`, and the run head
 * names the id.
 */
async function runPage(id: string, search: Record<string, string> = {}) {
  await within(await screen.findByRole("main")).findByText(id, { selector: ".run-top .meta .mono" });
  const match = router.state.matches.at(-1);
  expect(match?.routeId).toBe("/runs/$id");
  expect(match?.params).toEqual({ id });
  expect(match?.search).toEqual(search);
}

// The sidebar. At a run's page the thread pane and its rail are labeled asides too.
const sidebar = () => screen.findByRole("complementary", { name: "Sidebar" });

const home = homeWith([
  runRow("r-7k2m", "Fix the invoice filter", "waiting"),
  runRow("r-4j9p", "Release notes for 0.9", "running"),
  runRow("r-2b8x", "Ticket ENG-412", "waiting"),
  runRow("r-1a1a", "Rename the flag", "done"),
]);

test("the switch moves Run to Build and back, and opens the last page of each mode", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/runs/r-7k2m?member=reviewer", home);
  await runPage("r-7k2m", { member: "reviewer" });
  expect(screen.getByRole("button", { name: "Run" })).toHaveAttribute("aria-pressed", "true");

  // Build has no last page yet, so it opens its first page.
  await user.click(screen.getByRole("button", { name: "Build" }));
  await heading("Workflows");
  expect(pathNow()).toBe("/workflows");
  expect(screen.getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true");

  await user.click(screen.getByRole("link", { name: "Agents" }));
  await heading("Agents");

  // Run opens the run it left, with its search.
  await user.click(screen.getByRole("button", { name: "Run" }));
  await runPage("r-7k2m", { member: "reviewer" });
  expect(pathNow()).toBe("/runs/r-7k2m?member=reviewer");
  expect(router.state.location.href).toBe("/runs/r-7k2m?member=reviewer");

  await user.click(screen.getByRole("button", { name: "Build" }));
  await heading("Agents");
  expect(pathNow()).toBe("/agents");
});

test("the switch opens / for a Run mode it never visited", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/agents/reviewer", home, { gets: catalogPaths() });
  await heading("reviewer");
  expect(screen.getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "Run" }));
  await heading("Home");
  expect(pathNow()).toBe("/");
});

test("the switch never reopens a path that matched the not-found page", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/nowhere", home);
  await heading("No such page");

  await user.click(screen.getByRole("button", { name: "Build" }));
  await heading("Workflows");
  await user.click(screen.getByRole("button", { name: "Run" }));
  await heading("Home");
  expect(pathNow()).toBe("/");
});

test("after a good run page, the switch skips a later not-found path and reopens the run page", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/runs/r-7k2m", home);
  await runPage("r-7k2m");
  await router.navigate({ href: "/nowhere" });
  await heading("No such page");

  await user.click(screen.getByRole("button", { name: "Build" }));
  await heading("Workflows");
  await user.click(screen.getByRole("button", { name: "Run" }));
  await runPage("r-7k2m");
  expect(pathNow()).toBe("/runs/r-7k2m");
});

test.each(["/runs/r-7k2m", "/runs/r-7k2m/reviewer", "/runs/r-7k2m?member=x", "/runs/r-7k2m/reviewer?member=x"])(
  "at %s the run's sidebar link is on and no other run's is",
  async (path) => {
    windowOf(1440);
    openAt(path, home);
    const side = within(await sidebar());
    expect(await side.findByRole("link", { name: "Fix the invoice filter" })).toHaveClass("on");
    expect(side.getByRole("link", { name: "Release notes for 0.9" })).not.toHaveClass("on");
    expect(side.getByRole("link", { name: /^Home/ })).not.toHaveClass("on");
  },
);

test("Run mode lists Home, Start a run and each run, and Build mode links its four pages with their counts", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/", home, { gets: catalogPaths() });
  const side = within(await screen.findByRole("complementary"));
  expect(side.getByRole("link", { name: /^Home/ })).toHaveAttribute("href", "/");
  expect(side.getByRole("link", { name: "Start a run" })).toHaveAttribute("href", "/start");
  for (const run of home.runs) {
    expect(await side.findByRole("link", { name: run.title })).toHaveAttribute("href", `/runs/${run.id}`);
  }

  await user.click(screen.getByRole("button", { name: "Build" }));
  await heading("Workflows");
  const build = within(screen.getByRole("complementary"));
  for (const [name, href] of [
    [`Workflows ${workflowRows.length}`, "/workflows"],
    [`Agents ${agentRows.length}`, "/agents"],
    [`Skills ${skillRows.length}`, "/skills"],
    [`MCP servers ${mcpRows.length}`, "/mcp"],
  ]) {
    const link = await build.findByRole("link", { name });
    expect(link).toHaveAttribute("href", href);
    expect(link.textContent).toBe(name);
  }
  expect(build.queryByRole("link", { name: "Fix the invoice filter" })).toBeNull();
});

test.each([
  ["/", "Home"],
  ["/start", "Start a run"],
  ["/runs/r-7k2m", "Fix the invoice filter"],
  ["/runs/r-7k2m/reviewer", "Fix the invoice filter"],
  ["/workflows", "Workflows"],
  ["/workflows/implement-ticket", "implement-ticket"],
  ["/agents", "Agents"],
  ["/agents/reviewer", "reviewer"],
  ["/skills", "Skills"],
  ["/skills/release-notes", "release-notes"],
  ["/mcp", "MCP servers"],
  ["/mcp/linear", "linear"],
])("at %s the where label reads %s", async (path, label) => {
  windowOf(375);
  openAt(path, home);
  expect(await (await where()).findByText(label)).toHaveClass("where");
});

test("with two runs that need the person, the needs count reads 2 and links home", async () => {
  windowOf(375);
  openAt("/agents", home);
  const count = await (await where()).findByTitle("2 runs need you");
  expect(count.textContent).toBe("2");
  expect(count).toHaveAttribute("href", "/");
});

test("Home in the sidebar shows the needs count", async () => {
  windowOf(1440);
  openAt("/start", home);
  const link = within(await screen.findByRole("complementary")).getByRole("link", { name: /^Home/ });
  expect(await within(link).findByText("2")).toBeInTheDocument();
});

test("at 375 wide the menu button opens the sidebar drawer, and a navigation closes it", async () => {
  windowOf(375);
  const user = userEvent.setup();
  openAt("/", home);
  await heading("Home");
  expect(screen.queryAllByRole("link", { name: "Start a run" }).filter((link) => !screen.getByRole("main").contains(link))).toEqual([]);

  await user.click(screen.getByRole("button", { name: "Open the sidebar" }));
  const drawer = await screen.findByRole("dialog");
  await user.click(within(drawer).getByRole("link", { name: "Start a run" }));

  await heading("Start a run");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByRole("link", { name: "Start a run" })).toBeNull();
});

test("above 760 wide the sidebar is a column and the topbar has no menu button", async () => {
  windowOf(1440);
  openAt("/", home);
  await heading("Home");
  expect(within(screen.getByRole("complementary")).getByRole("link", { name: "Start a run" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open the sidebar" })).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
});
