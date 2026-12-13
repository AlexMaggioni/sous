import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";
import { catalogWorld } from "./helpers/catalog.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

// Each route of DESIGN.md section 2 but the run's, and the h1 its page shows. A Build detail
// page's h1 is the name of the thing it reads, from E's catalog.
test.each([
  ["/", "Home"],
  ["/start", "Start a run"],
  ["/start?size=workflow&workflow=implement-ticket&project=web", "Start a run"],
  ["/workflows/implement-ticket?project=%2Fwork%2Fbilling-api", "implement-ticket"],
  ["/agents/reviewer", "reviewer"],
  ["/skills/release-notes?project=%2Fwork%2Fweb", "release-notes"],
  ["/mcp/linear", "linear"],
  // The Build lists have no page of their own: the sidebar holds them.
  ["/workflows", "No such page"],
  ["/agents", "No such page"],
  ["/skills", "No such page"],
  ["/mcp", "No such page"],
])("%s renders its page, %s", async (path, heading) => {
  openAt(path, catalogWorld());
  const main = await screen.findByRole("main");
  expect(await within(main).findByRole("heading", { level: 1, name: heading })).toBeInTheDocument();
  expect(within(main).getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(router.state.location.href).toBe(path);
});

// The run's routes: the route they match, its params and the search it reads, and the run page,
// whose run head names the run's id and whose h1 is the run's title (helpers/run-views.ts).
test.each([
  ["/runs/r-7k2m", "/runs/$id", { id: "r-7k2m" }, {}],
  ["/runs/r-7k2m?from=implement&to=review", "/runs/$id", { id: "r-7k2m" }, { from: "implement", to: "review" }],
  ["/runs/r-7k2m?step=review", "/runs/$id", { id: "r-7k2m" }, { step: "review" }],
])("%s matches %s and renders the run page", async (path, routeId, params, search) => {
  openAt(path);
  const main = within(await screen.findByRole("main"));
  expect(await main.findByText("r-7k2m", { selector: ".run-top .meta .mono" })).toBeInTheDocument();
  expect(main.getByRole("heading", { level: 1, name: "TK-142 Add CSV export to the invoices page" })).toBeInTheDocument();
  expect(main.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  const match = router.state.matches.at(-1);
  expect(match?.routeId).toBe(routeId);
  expect(match?.params).toEqual(params);
  expect(match?.search).toEqual(search);
  expect(router.state.location.href).toBe(path);
});

// The routes under a run: an entry's transcript, the list of the run's artifacts and one artifact,
// each with its own h1 and its search.
test.each([
  ["/runs/r-7k2m/transcript?entry=review.1", "/runs/$id/transcript", { entry: "review.1" }, "Transcript of review.1"],
  ["/runs/r-8c1d/artifacts", "/runs/$id/artifacts", {}, "Artifacts"],
  ["/runs/r-8c1d/artifact?entry=build.1&file=report.md", "/runs/$id/artifact", { entry: "build.1", file: "report.md" }, "report.md"],
])("%s matches %s and renders its page", async (path, routeId, search, heading) => {
  openAt(path);
  const main = within(await screen.findByRole("main"));
  expect(await main.findByRole("heading", { level: 1, name: heading })).toBeInTheDocument();
  expect(main.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  const match = router.state.matches.at(-1);
  expect(match?.routeId).toBe(routeId);
  expect(match?.search).toEqual(search);
  expect(router.state.location.href).toBe(path);
});

// The search each page reads keeps the keys DESIGN.md section 2 names, as strings, and drops the
// rest, and a size that is not one of the two.
test.each([
  ["/start?size=workflow&workflow=implement-ticket&project=web", "/start", { size: "workflow", workflow: "implement-ticket", project: "web" }],
  ["/start?size=session", "/start", { size: "session" }],
  ["/start?size=huge&other=1", "/start", {}],
  // Team size is gone from Start, so a link that names it opens Start with no size.
  ["/start?size=team", "/start", {}],
  ["/runs/r-7k2m?from=implement&to=review&other=1", "/runs/$id", { from: "implement", to: "review" }],
  ["/runs/r-7k2m?step=42", "/runs/$id", { step: "42" }],
  ["/runs/r-7k2m?member=reviewer", "/runs/$id", {}],
  ["/runs/r-7k2m/transcript?entry=review.1&step=x", "/runs/$id/transcript", { entry: "review.1" }],
])("%s reads its search as %s's keys", async (path, routeId, search) => {
  openAt(path);
  await screen.findByRole("main");
  await waitFor(() => expect(router.state.matches.at(-1)?.routeId).toBe(routeId));
  expect(router.state.matches.at(-1)?.search).toEqual(search);
});

// A Build detail route reads ?project, a project's dir or ~ for the user's, as a string, and drops
// every other key and a value that is not a string. /mcp/$name reads ?project too, as a server of
// a project's .mcp.json is that project's.
test.each([
  ["/workflows/triage?project=%2Fwork%2Fweb", "/workflows/$name", { name: "triage" }, { project: "/work/web" }],
  ["/agents/writer?project=%2Fwork%2Fweb", "/agents/$name", { name: "writer" }, { project: "/work/web" }],
  ["/skills/release-notes?project=%2Fwork%2Fweb", "/skills/$name", { name: "release-notes" }, { project: "/work/web" }],
  ["/workflows/triage?project=%2Fwork%2Fweb&other=1", "/workflows/$name", { name: "triage" }, { project: "/work/web" }],
  ["/agents/writer?project=%2Fwork%2Fweb&member=x", "/agents/$name", { name: "writer" }, { project: "/work/web" }],
  ["/skills/release-notes?other=1", "/skills/$name", { name: "release-notes" }, {}],
  ["/agents/reviewer", "/agents/$name", { name: "reviewer" }, {}],
  ["/agents/reviewer?project=42", "/agents/$name", { name: "reviewer" }, {}],
  ["/mcp/linear?project=%7E", "/mcp/$name", { name: "linear" }, { project: "~" }],
  ["/mcp/slack?project=%2Fwork%2Fweb&other=1", "/mcp/$name", { name: "slack" }, { project: "/work/web" }],
  ["/mcp/linear?project=42", "/mcp/$name", { name: "linear" }, {}],
])("%s matches %s with its params and its project", async (path, routeId, params, search) => {
  openAt(path, catalogWorld());
  await screen.findByRole("main");
  await waitFor(() => expect(router.state.matches.at(-1)?.routeId).toBe(routeId));
  const match = router.state.matches.at(-1);
  expect(match?.params).toEqual(params);
  expect(match?.search).toEqual(search);
});

test.each(["/nowhere", "/runs", "/runs/r-7k2m/reviewer", "/runs/r-7k2m/transcript/more", "/workflow/implement-ticket"])(
  "an unknown path, %s, renders the not-found page inside the shell",
  async (path) => {
    openAt(path);
    const main = await screen.findByRole("main");
    expect(await within(main).findByRole("heading", { level: 1, name: "No such page" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toBeInTheDocument();
    expect(router.state.location.href).toBe(path);
  },
);
