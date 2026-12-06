import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

// Each route of DESIGN.md section 2 but the run's, and the h1 its page shows. A placeholder's h1 is
// the screen, then each param.
test.each([
  ["/", "Home"],
  ["/start", "Start a run"],
  ["/start?size=workflow&workflow=implement-ticket&project=web", "Start a run"],
  ["/workflows", "Workflows"],
  ["/workflows/implement-ticket?project=billing-api", "Workflow, name implement-ticket"],
  ["/agents", "Agents"],
  ["/agents/reviewer", "Agent, name reviewer"],
  ["/skills", "Skills"],
  ["/skills/release-notes", "Skill, name release-notes"],
  ["/mcp", "MCP servers"],
  ["/mcp/linear", "MCP server, name linear"],
])("%s renders its placeholder, %s", async (path, heading) => {
  openAt(path);
  const main = await screen.findByRole("main");
  expect(await within(main).findByRole("heading", { level: 1, name: heading })).toBeInTheDocument();
  expect(within(main).getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(router.state.location.href).toBe(path);
});

// The run's routes: the route they match, its params and the search it reads, and the run page,
// whose run head names the run's id and whose h1 is the run's title (helpers/runs.ts).
test.each([
  ["/runs/r-7k2m", "/runs/$id", { id: "r-7k2m" }, {}],
  ["/runs/r-7k2m?from=implementer&to=reviewer", "/runs/$id", { id: "r-7k2m" }, { from: "implementer", to: "reviewer" }],
  ["/runs/r-7k2m?member=reviewer", "/runs/$id", { id: "r-7k2m" }, { member: "reviewer" }],
  ["/runs/r-7k2m/reviewer", "/runs/$id/$member", { id: "r-7k2m", member: "reviewer" }, {}],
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

// The search each page reads keeps the keys DESIGN.md section 2 names, as strings, and drops the
// rest, and a size that is not one of the three.
test.each([
  ["/start?size=workflow&workflow=implement-ticket&project=web", "/start", { size: "workflow", workflow: "implement-ticket", project: "web" }],
  ["/start?size=session", "/start", { size: "session" }],
  ["/start?size=huge&other=1", "/start", {}],
  ["/runs/r-7k2m?from=implementer&to=reviewer&other=1", "/runs/$id", { from: "implementer", to: "reviewer" }],
  ["/runs/r-7k2m?member=42", "/runs/$id", { member: "42" }],
])("%s reads its search as %s's keys", async (path, routeId, search) => {
  openAt(path);
  await screen.findByRole("main");
  await waitFor(() => expect(router.state.matches.at(-1)?.routeId).toBe(routeId));
  expect(router.state.matches.at(-1)?.search).toEqual(search);
});

test.each(["/nowhere", "/runs", "/runs/r-7k2m/reviewer/more", "/workflow/implement-ticket"])(
  "an unknown path, %s, renders the not-found page inside the shell",
  async (path) => {
    openAt(path);
    const main = await screen.findByRole("main");
    expect(await within(main).findByRole("heading", { level: 1, name: "No such page" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toBeInTheDocument();
    expect(router.state.location.href).toBe(path);
  },
);
