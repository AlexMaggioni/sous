import { focusManager } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { fetched, openAt } from "./helpers/app.tsx";
import { agentViews, catalogHome, catalogPaths, detailPath, web } from "./helpers/catalog.ts";

afterEach(() => {
  vi.useRealTimers();
  focusManager.setFocused(undefined);
  vi.unstubAllGlobals();
  localStorage.clear();
});

const main = async () => within(await screen.findByRole("main"));
const reads = (path: string) => fetched.filter((one) => one === path).length;

// A Build list has no page of its own: its path shows the not-found page, and the sidebar still
// reads every list.
test.each([["/workflows"], ["/agents"], ["/skills"], ["/mcp"]])("%s shows the not-found page, and the sidebar reads the lists", async (path) => {
  openAt(path, catalogHome, { gets: catalogPaths() });
  expect(await (await main()).findByRole("heading", { level: 1, name: "No such page" })).toBeInTheDocument();
  for (const read of ["/api/workflows", "/api/agents", "/api/skills", "/api/mcp"]) await waitFor(() => expect(fetched).toContain(read));
  expect(router.state.matches.at(-1)?.routeId).not.toBe(path);
});

// Each Build detail page reads its thing and shows its name as E's h1.
test.each([
  ["/workflows/implement-ticket?project=%2Fwork%2Fbilling-api", "/api/workflows/implement-ticket?project=%2Fwork%2Fbilling-api", "implement-ticket"],
  ["/agents/reviewer", "/api/agents/reviewer", "reviewer"],
  ["/skills/release-notes?project=%2Fwork%2Fweb", "/api/skills/release-notes?project=%2Fwork%2Fweb", "release-notes"],
  ["/mcp/linear", "/api/mcp/linear", "linear"],
])("%s reads %s and shows E's h1, %s", async (path, read, heading) => {
  openAt(path, catalogHome, { gets: catalogPaths() });
  const h1 = await (await main()).findByRole("heading", { level: 1, name: heading });
  expect(h1.closest(".head")).not.toBeNull();
  expect(fetched).toContain(read);
});

test("a detail page with ?project reads the thing of that project, with the dir encoded", async () => {
  const projectReviewer = { ...agentViews.reviewer, project: web, file: `${web.dir}/.claude/agents/reviewer.md` };
  openAt("/agents/reviewer?project=/work/web", catalogHome, { gets: { ...catalogPaths(), [detailPath("agents", "reviewer", web)]: projectReviewer } });
  expect(await (await main()).findByRole("heading", { level: 1, name: "reviewer" })).toBeInTheDocument();
  expect(fetched).toContain("/api/agents/reviewer?project=%2Fwork%2Fweb");
  expect(fetched).not.toContain("/api/agents/reviewer");
});

test("a detail page with no ?project reads the thing with no query string", async () => {
  openAt("/agents/reviewer", catalogHome, { gets: catalogPaths() });
  expect(await (await main()).findByRole("heading", { level: 1, name: "reviewer" })).toBeInTheDocument();
  const detail = fetched.filter((path) => path.startsWith("/api/agents/"));
  expect(detail.length).toBeGreaterThan(0);
  expect(detail.every((path) => path === "/api/agents/reviewer")).toBe(true);
});

// A name the catalog does not hold answers 404, and the page shows E's words for its kind.
test.each([
  ["/workflows/nope", "No such workflow"],
  ["/agents/nope", "No such agent"],
  ["/skills/nope", "No such skill"],
  ["/mcp/nope", "No such server"],
])("a 404 at %s shows %s", async (path, words) => {
  openAt(path, catalogHome, { gets: catalogPaths() });
  const page = await main();
  expect(await page.findByRole("heading", { level: 1, name: words })).toBeInTheDocument();
  expect(page.getAllByRole("heading", { level: 1 })).toHaveLength(1);
});

// Any other refusal shows sous serve's words for it, and no "No such" page.
test.each([
  ["/workflows/implement-ticket", "/api/workflows/implement-ticket"],
  ["/agents/reviewer", "/api/agents/reviewer"],
  ["/skills/reviewing", "/api/skills/reviewing"],
  ["/mcp/linear", "/api/mcp/linear"],
])("a 500 at %s shows its text and not No such", async (path, read) => {
  const error = `The catalog could not read ${read}.`;
  openAt(path, catalogHome, { gets: { ...catalogPaths(), [read]: { error } }, statuses: { [read]: 500 } });
  const page = await main();
  expect(await page.findByText(error)).toBeInTheDocument();
  expect(page.queryByText(/No such/)).toBeNull();
});

test("a Build page's sidebar reads its list again when the window comes back into focus, and not on a timer", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  openAt("/agents/reviewer", catalogHome, { gets: catalogPaths() });
  await (await main()).findByRole("heading", { level: 1, name: "reviewer" });
  await waitFor(() => expect(reads("/api/agents")).toBeGreaterThan(0));
  const before = reads("/api/agents");

  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await waitFor(() => expect(reads("/api/agents")).toBeGreaterThan(before));

  const after = reads("/api/agents");
  await vi.advanceTimersByTimeAsync(3000);
  expect(reads("/api/agents")).toBe(after);
});
