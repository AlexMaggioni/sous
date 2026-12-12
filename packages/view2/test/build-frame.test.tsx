import { focusManager } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { fetched, openAt } from "./helpers/app.tsx";
import { agentViews, catalogWorld, detailPath, projects, web } from "./helpers/catalog.ts";

afterEach(() => {
  vi.useRealTimers();
  focusManager.setFocused(undefined);
  vi.unstubAllGlobals();
  localStorage.clear();
});

const main = async () => within(await screen.findByRole("main"));
const reads = (path: string) => fetched.filter((one) => one === path).length;

/** The reads of the Build lists: the user's catalog, the projects, and each project's catalog. */
const LISTS = ["/api/v1/catalog", "/api/v1/projects", ...projects.map((project) => `/api/v1/catalog?project=${encodeURIComponent(project.dir)}`)];

// A Build list has no page of its own: its path shows the not-found page, and the sidebar still
// reads every list.
test.each([["/workflows"], ["/agents"], ["/skills"], ["/mcp"]])("%s shows the not-found page, and the sidebar reads the lists", async (path) => {
  openAt(path, catalogWorld());
  expect(await (await main()).findByRole("heading", { level: 1, name: "No such page" })).toBeInTheDocument();
  for (const read of LISTS) await waitFor(() => expect(fetched).toContain(read));
  expect(router.state.matches.at(-1)?.routeId).not.toBe(path);
});

// Each Build detail page reads its thing and shows its name as E's h1.
test.each([
  ["/workflows/implement-ticket?project=%2Fwork%2Fbilling-api", "/api/v1/workflows/implement-ticket?project=%2Fwork%2Fbilling-api", "implement-ticket"],
  ["/agents/reviewer", "/api/v1/agents/reviewer", "reviewer"],
  ["/skills/release-notes?project=%2Fwork%2Fweb", "/api/v1/skills/release-notes?project=%2Fwork%2Fweb", "release-notes"],
  ["/mcp/linear", "/api/v1/mcp/linear", "linear"],
  ["/mcp/slack?project=%2Fwork%2Fweb", "/api/v1/mcp/slack?project=%2Fwork%2Fweb", "slack"],
])("%s reads %s and shows E's h1, %s", async (path, read, heading) => {
  openAt(path, catalogWorld());
  const h1 = await (await main()).findByRole("heading", { level: 1, name: heading });
  expect(h1.closest(".head")).not.toBeNull();
  expect(fetched).toContain(read);
});

test("a detail page with ?project reads the thing of that project, with the dir encoded", async () => {
  const projectReviewer = { ...agentViews.reviewer, file: `${web.dir}/.claude/agents/reviewer.md` };
  const world = catalogWorld();
  world.details = { ...world.details, [detailPath("agents", "reviewer", web.dir)]: projectReviewer };
  openAt("/agents/reviewer?project=/work/web", world);
  expect(await (await main()).findByRole("heading", { level: 1, name: "reviewer" })).toBeInTheDocument();
  expect(fetched).toContain("/api/v1/agents/reviewer?project=%2Fwork%2Fweb");
  expect(fetched).not.toContain("/api/v1/agents/reviewer");
});

test("a detail page with no ?project reads the thing with no query string", async () => {
  openAt("/agents/reviewer", catalogWorld());
  expect(await (await main()).findByRole("heading", { level: 1, name: "reviewer" })).toBeInTheDocument();
  const detail = fetched.filter((path) => path.startsWith("/api/v1/agents/"));
  expect(detail.length).toBeGreaterThan(0);
  expect(detail.every((path) => path === "/api/v1/agents/reviewer")).toBe(true);
});

// A name the catalog does not hold answers 404, and the page shows E's words for its kind.
test.each([
  ["/workflows/nope", "No such workflow"],
  ["/agents/nope", "No such agent"],
  ["/skills/nope", "No such skill"],
  ["/mcp/nope", "No such server"],
])("a 404 at %s shows %s", async (path, words) => {
  openAt(path, catalogWorld());
  const page = await main();
  expect(await page.findByRole("heading", { level: 1, name: words })).toBeInTheDocument();
  expect(page.getAllByRole("heading", { level: 1 })).toHaveLength(1);
});

// Any other refusal shows sous serve's words for it, and no "No such" page.
test.each([
  ["/workflows/implement-ticket", "/workflows/implement-ticket"],
  ["/agents/reviewer", "/agents/reviewer"],
  ["/skills/reviewing", "/skills/reviewing"],
  ["/mcp/linear", "/mcp/linear"],
])("a 500 at %s shows its text and not No such", async (path, read) => {
  const error = `The catalog could not read /api/v1${read}.`;
  const world = catalogWorld();
  world.details = { ...world.details, [read]: { error } };
  world.statuses = { [read]: 500 };
  openAt(path, world);
  const page = await main();
  expect(await page.findByText(error)).toBeInTheDocument();
  expect(page.queryByText(/No such/)).toBeNull();
});

test("a Build page's sidebar reads its list again when the window comes back into focus, and not on a timer", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  openAt("/agents/reviewer", catalogWorld());
  await (await main()).findByRole("heading", { level: 1, name: "reviewer" });
  await waitFor(() => expect(reads("/api/v1/catalog")).toBeGreaterThan(0));
  const before = reads("/api/v1/catalog");

  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await waitFor(() => expect(reads("/api/v1/catalog")).toBeGreaterThan(before));

  const after = reads("/api/v1/catalog");
  await vi.advanceTimersByTimeAsync(3000);
  expect(reads("/api/v1/catalog")).toBe(after);
});
