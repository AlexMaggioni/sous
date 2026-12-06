import { screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

// Each route of DESIGN.md section 2, and the h1 its placeholder shows: the screen, then each param.
test.each([
  ["/", "Home"],
  ["/start", "Start a run"],
  ["/start?size=workflow&workflow=implement-ticket&project=web", "Start a run"],
  ["/runs/r-7k2m", "Run, id r-7k2m"],
  ["/runs/r-7k2m?from=implementer&to=reviewer", "Run, id r-7k2m"],
  ["/runs/r-7k2m/reviewer", "Run, id r-7k2m, member reviewer"],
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
