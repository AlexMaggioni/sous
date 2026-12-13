import { screen, waitFor, type waitForOptions, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { homeWith, openAt, runRow } from "./helpers/app.tsx";
import { agentViews, catalogWorld, mcpViews, skillViews, workflowViews } from "./helpers/catalog.ts";
import { windowOf } from "./helpers/window.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const where = async () => within(await screen.findByRole("banner"));
// `wait` sets how long each wait for the page allows, testing-library's 1 s when it is left out.
const heading = async (name: string, wait?: waitForOptions) =>
  within(await screen.findByRole("main", undefined, wait)).findByRole("heading", { level: 1, name }, wait);
const pathNow = () => window.location.pathname + window.location.search;

/**
 * The run page of `id` shows: the route /runs/$id matched with `id` and `search`, and the run head
 * names the id. `wait` sets how long each wait for the page allows, as for `heading`.
 */
async function runPage(id: string, search: Record<string, string> = {}, wait?: waitForOptions) {
  await within(await screen.findByRole("main", undefined, wait)).findByText(id, { selector: ".run-top .meta .mono" }, wait);
  const match = router.state.matches.at(-1);
  expect(match?.routeId).toBe("/runs/$id");
  expect(match?.params).toEqual({ id });
  expect(match?.search).toEqual(search);
}

// The sidebar. At a run's page the thread pane and its rail are labeled asides too.
const sidebar = () => screen.findByRole("complementary", { name: "Sidebar" });

const runs = [
  runRow("r-7k2m", "Fix the invoice filter", "waiting"),
  runRow("r-4j9p", "Release notes for 0.9", "running"),
  runRow("r-2b8x", "Ticket ENG-412", "waiting"),
  runRow("r-1a1a", "Rename the flag", "done"),
];

// The runs alone: GET /projects lists their one folder, and each GET /catalog answers no thing.
const home = homeWith(runs);

// The runs with E's catalog: the user's things and those of billing-api, web and sous.
const built = catalogWorld(runs);

// Five pages open in turn, and the run page, the workflow page and the agent page each render for
// the first time in this worker. That takes about 0.5 s on an idle machine and up to 5.6 s while
// the tests of four packages run at once, so the test allows 20 s. One wait for the run page took
// up to 1.5 s under that load, longer than testing-library's 1 s, so each wait here allows 5 s.
test("the switch moves Run to Build and back, and opens the last page of each mode", { timeout: 20_000 }, async () => {
  const slow = { timeout: 5_000 };
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/runs/r-7k2m?step=review", built);
  await runPage("r-7k2m", { step: "review" }, slow);
  expect(screen.getByRole("button", { name: "Run" })).toHaveAttribute("aria-pressed", "true");

  // Build has no last page yet and no page of its own, so it opens the first workflow.
  await user.click(screen.getByRole("button", { name: "Build" }));
  await heading("implement-ticket", slow);
  expect(pathNow()).toBe("/workflows/implement-ticket?project=%2Fwork%2Fbilling-api");
  expect(screen.getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true");

  await router.navigate({ href: "/agents/reviewer" });
  await heading("reviewer", slow);

  // Run opens the run it left, with its search.
  await user.click(screen.getByRole("button", { name: "Run" }));
  await runPage("r-7k2m", { step: "review" }, slow);
  expect(pathNow()).toBe("/runs/r-7k2m?step=review");
  expect(router.state.location.href).toBe("/runs/r-7k2m?step=review");

  await user.click(screen.getByRole("button", { name: "Build" }));
  await heading("reviewer", slow);
  expect(pathNow()).toBe("/agents/reviewer");
});

test("with nothing in Build, the switch shows the Build lists over the open page, and Run shows its own again", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/runs/r-7k2m", home);
  await runPage("r-7k2m");
  const side = within(await sidebar());

  await user.click(screen.getByRole("button", { name: "Build" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true"));
  expect(await side.findByRole("button", { name: "Workflows 0" })).toBeInTheDocument();
  expect(side.queryByRole("link", { name: "Fix the invoice filter" })).toBeNull();
  expect(pathNow()).toBe("/runs/r-7k2m");

  await user.click(screen.getByRole("button", { name: "Run" }));
  expect(await side.findByRole("link", { name: "Fix the invoice filter" })).toBeInTheDocument();
  expect(pathNow()).toBe("/runs/r-7k2m");
});

test("the switch opens / for a Run mode it never visited", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/agents/reviewer", built);
  await heading("reviewer");
  expect(screen.getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "Run" }));
  await heading("Home");
  expect(pathNow()).toBe("/");
});

test("the switch never reopens a path that matched the not-found page", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/nowhere", built);
  await heading("No such page");

  await user.click(screen.getByRole("button", { name: "Build" }));
  await heading("implement-ticket");
  await user.click(screen.getByRole("button", { name: "Run" }));
  await heading("Home");
  expect(pathNow()).toBe("/");
});

test("after a good run page, the switch skips a later not-found path and reopens the run page", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/runs/r-7k2m", built);
  await runPage("r-7k2m");
  await router.navigate({ href: "/nowhere" });
  await heading("No such page");

  await user.click(screen.getByRole("button", { name: "Build" }));
  await heading("implement-ticket");
  await user.click(screen.getByRole("button", { name: "Run" }));
  await runPage("r-7k2m");
  expect(pathNow()).toBe("/runs/r-7k2m");
});

test.each(["/runs/r-7k2m", "/runs/r-7k2m/transcript?entry=review.1", "/runs/r-7k2m?step=x", "/runs/r-7k2m/artifacts"])(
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

test("Run mode lists Home, Start a run and each run, and Build mode heads its four lists with their counts", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/", built);
  const side = within(await screen.findByRole("complementary"));
  expect(side.getByRole("link", { name: /^Home/ })).toHaveAttribute("href", "/");
  expect(side.getByRole("link", { name: "Start a run" })).toHaveAttribute("href", "/start");
  for (const run of runs) {
    expect(await side.findByRole("link", { name: run.title })).toHaveAttribute("href", `/runs/${run.id}`);
  }

  await user.click(screen.getByRole("button", { name: "Build" }));
  await heading("implement-ticket");
  const build = within(await sidebar());
  // Each head is the button that folds its list. No head links to a page.
  for (const name of [
    `Workflows ${Object.keys(workflowViews).length}`,
    `Agents ${Object.keys(agentViews).length}`,
    `Skills ${Object.keys(skillViews).length}`,
    `MCP servers ${Object.keys(mcpViews).length}`,
  ]) {
    const head = await build.findByRole("button", { name });
    expect(head.textContent).toBe(` ${name}`);
    expect(head).toHaveAttribute("aria-expanded", "true");
  }
  for (const name of ["Workflows", "Agents", "Skills", "MCP servers"]) expect(build.queryByRole("link", { name: new RegExp(`^${name}`) })).toBeNull();
  expect(build.queryByRole("link", { name: "Fix the invoice filter" })).toBeNull();
});

test.each([
  ["/", "Home"],
  ["/start", "Start a run"],
  ["/runs/r-7k2m", "Fix the invoice filter"],
  ["/runs/r-7k2m/transcript?entry=review.1", "Fix the invoice filter"],
  ["/runs/r-7k2m/artifact?entry=implement.1&file=notes.md", "Fix the invoice filter"],
  ["/workflows/implement-ticket", "implement-ticket"],
  ["/agents/reviewer", "reviewer"],
  ["/skills/release-notes", "release-notes"],
  ["/mcp/linear", "linear"],
])("at %s the where label reads %s", async (path, label) => {
  windowOf(375);
  openAt(path, home);
  expect(await (await where()).findByText(label)).toHaveClass("where");
});

test("with two runs that need the person, the needs count reads 2 and links home", async () => {
  windowOf(375);
  openAt("/agents/reviewer", home);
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
