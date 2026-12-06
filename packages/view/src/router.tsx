import { createRootRoute, createRoute, createRouter, defaultStringifySearch, useMatch } from "@tanstack/react-router";
import type { Size } from "./api/contract.ts";
import { AgentPage } from "./pages/agent.tsx";
import { CatalogList, type ListKind } from "./pages/catalog-list.tsx";
import { HomePage } from "./pages/home.tsx";
import { McpPage } from "./pages/mcp.tsx";
import { NotFound } from "./pages/not-found.tsx";
import { RunPage, type RunSearch } from "./pages/run.tsx";
import { SkillPage } from "./pages/skill.tsx";
import { StartPage } from "./pages/start.tsx";
import { WorkflowPage } from "./pages/workflow.tsx";
import { Shell } from "./shell/shell.tsx";

// The routes of DESIGN.md section 2, as code routes on paths from /. A path that names no route
// shows the not-found page in the shell.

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

/** The search of a Build page that names one thing: the dir of the project whose thing it is, or ~ for the user's (G1). */
interface ThingSearch {
  project?: string;
}

/**
 * The search of /workflows/$name, /agents/$name and /skills/$name. ?project is kept only as a
 * string that is not empty: the router reads ?project=42 as the number 42, which names no dir, so
 * it is dropped, as is every other key.
 */
function thingSearch(search: Record<string, unknown>): ThingSearch {
  const kept: Record<string, string | undefined> = {};
  for (const key of Object.keys(search)) kept[key] = undefined;
  const { project } = search;
  kept.project = typeof project === "string" && project !== "" ? project : undefined;
  return kept;
}

/** A Build list, such as /agents. */
const list = (kind: ListKind) => createRoute({ getParentRoute: () => root, path: `/${kind}`, component: () => <CatalogList key={kind} kind={kind} /> });

const workflowRoute = createRoute({
  getParentRoute: () => root,
  path: "/workflows/$name",
  validateSearch: thingSearch,
  component: function Workflow() {
    const { name } = workflowRoute.useParams();
    const { project } = workflowRoute.useSearch();
    return <WorkflowPage key={`${name}\n${project ?? ""}`} name={name} project={project} />;
  },
});

const agentRoute = createRoute({
  getParentRoute: () => root,
  path: "/agents/$name",
  validateSearch: thingSearch,
  component: function Agent() {
    const { name } = agentRoute.useParams();
    const { project } = agentRoute.useSearch();
    return <AgentPage key={`${name}\n${project ?? ""}`} name={name} project={project} />;
  },
});

const skillRoute = createRoute({
  getParentRoute: () => root,
  path: "/skills/$name",
  validateSearch: thingSearch,
  component: function Skill() {
    const { name } = skillRoute.useParams();
    const { project } = skillRoute.useSearch();
    return <SkillPage key={`${name}\n${project ?? ""}`} name={name} project={project} />;
  },
});

// An MCP server has one page for all its configs, so /mcp/$name takes no search.
const mcpRoute = createRoute({
  getParentRoute: () => root,
  path: "/mcp/$name",
  validateSearch: (search: Record<string, unknown>) => strings(search, []),
  component: function Mcp() {
    const { name } = mcpRoute.useParams();
    return <McpPage key={name} name={name} />;
  },
});

const routeTree = root.addChildren([
  homeRoute,
  startRoute,
  runRoute.addChildren([memberRoute]),
  list("workflows"),
  workflowRoute,
  list("agents"),
  agentRoute,
  list("skills"),
  skillRoute,
  list("mcp"),
  mcpRoute,
]);

/**
 * The search of a URL the page makes, as TanStack Router writes it, but with "~" as it is. ~ needs
 * no escape in a URL, and URLSearchParams writes it as %7E, so a user's row would link with
 * ?project=%7E. A "%7E" of the text itself is written as %257E, so only a tilde changes.
 */
const stringifySearch = (search: Record<string, unknown>) => defaultStringifySearch(search).replaceAll("%7E", "~");

export const router = createRouter({ routeTree, stringifySearch });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
