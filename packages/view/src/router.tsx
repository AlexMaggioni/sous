import { createRootRoute, createRoute, createRouter, useMatch, useParams } from "@tanstack/react-router";
import type { Size } from "./api/contract.ts";
import { HomePage } from "./pages/home.tsx";
import { NotFound } from "./pages/not-found.tsx";
import { Placeholder } from "./pages/placeholder.tsx";
import { RunPage, type RunSearch } from "./pages/run.tsx";
import { StartPage } from "./pages/start.tsx";
import { Shell } from "./shell/shell.tsx";

// The routes of DESIGN.md section 2, as code routes on paths from /. A Build screen is a
// placeholder until its stage builds it. A path that names no route shows the not-found page in
// the shell.

const root = createRootRoute({ component: Shell, notFoundComponent: NotFound });

/** The search of /start: the size picked, and the workflow and project to start with. */
interface StartSearch {
  size?: Size;
  workflow?: string;
  project?: string;
}

const SIZES: readonly string[] = ["session", "team", "workflow"] satisfies Size[];

/**
 * The keys of a parsed search that a route reads, as strings. The router reads a search with JSON,
 * so ?member=42 is the number 42 until this makes it "42" again. The router lays a route's search
 * over the raw one, so every other key of the raw search, and a kept key with no value, comes back
 * undefined, and the route's search holds only its own keys.
 */
function strings<K extends string>(search: Record<string, unknown>, keys: readonly K[]): Partial<Record<K, string>> {
  const kept: Record<string, string | undefined> = {};
  for (const key of Object.keys(search)) kept[key] = undefined;
  for (const key of keys) {
    const value = search[key];
    kept[key] = value === undefined || value === null || value === "" ? undefined : String(value);
  }
  return kept as Partial<Record<K, string>>;
}

const homeRoute = createRoute({ getParentRoute: () => root, path: "/", component: HomePage });

const startRoute = createRoute({
  getParentRoute: () => root,
  path: "/start",
  validateSearch: (search: Record<string, unknown>): StartSearch => {
    const { size, ...rest } = strings(search, ["size", "workflow", "project"]);
    return { ...rest, size: size !== undefined && SIZES.includes(size) ? (size as Size) : undefined };
  },
  component: StartPage,
});

// /runs/$id/$member is a child of /runs/$id, so opening or closing a card keeps the run page
// mounted, with its fold, its tab and its scroll (W1). The child draws nothing: the run page reads
// its member and opens that card.
const runRoute = createRoute({
  getParentRoute: () => root,
  path: "/runs/$id",
  validateSearch: (search: Record<string, unknown>): RunSearch => strings(search, ["from", "to", "member"]),
  component: function Run() {
    const { id } = runRoute.useParams();
    const member = useMatch({ from: memberRoute.id, shouldThrow: false })?.params.member;
    return <RunPage key={id} id={id} member={member} search={runRoute.useSearch()} />;
  },
});
const memberRoute = createRoute({ getParentRoute: () => runRoute, path: "$member", component: () => null });

/** A Build screen with no params. */
function page<P extends string>(path: P, screen: string) {
  return createRoute({ getParentRoute: () => root, path, component: () => <Placeholder screen={screen} /> });
}

/** A Build page that names one thing, such as /agents/$name. */
function named<P extends `/${string}/$name`>(path: P, screen: string) {
  return createRoute({
    getParentRoute: () => root,
    path,
    component: function Named() {
      const { name = "" } = useParams({ strict: false });
      return <Placeholder screen={screen} params={{ name }} />;
    },
  });
}

const routeTree = root.addChildren([
  homeRoute,
  startRoute,
  runRoute.addChildren([memberRoute]),
  page("/workflows", "Workflows"),
  named("/workflows/$name", "Workflow"),
  page("/agents", "Agents"),
  named("/agents/$name", "Agent"),
  page("/skills", "Skills"),
  named("/skills/$name", "Skill"),
  page("/mcp", "MCP servers"),
  named("/mcp/$name", "MCP server"),
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
