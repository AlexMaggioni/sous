import type { FetchQueryOptions, QueryClient, QueryKey } from "@tanstack/react-query";
import { createRootRouteWithContext, createRoute, createRouter, defaultStringifySearch, useMatch } from "@tanstack/react-router";
import type { Size } from "./api/contract.ts";
import {
  agentQuery,
  agentsQuery,
  EACH_SECOND,
  homeQuery,
  mcpQuery,
  mcpServerQuery,
  runQuery,
  skillQuery,
  skillsQuery,
  workflowQuery,
  workflowsQuery,
} from "./api/queries.ts";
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
//
// A page's route reads the page's query in its loader, so a click keeps the page that shows until
// the next one has its answer, and a hover on a link reads it before the click (defaultPreload
// "intent"). The loader waits at most PATIENCE_MS: a slow read then shows its page, which waits
// for the answer as it did before. A loader never throws: a read that failed shows on its page.
// The root reads /api/home the same way, in parallel with the page's loader, so a page shows
// each path under the person's home folder as ~/... from its first paint (useShortPath). The home
// page has no loader of its own, as the root's reads what it shows.

/** What the routes share: the page's query client, which main.tsx gives the router. */
interface Context {
  queries?: QueryClient;
}

/** How long a loader waits for its read before its page shows anyway. */
const PATIENCE_MS = 1000;

/**
 * Reads `options` into the page's cache, for PATIENCE_MS at most, and never fails. An answer in the
 * cache that is a second old or more is read again, so a page that shows again, such as a run the
 * person left and comes back to, opens on what it holds now rather than on what it held then.
 */
async function preload<Data, Key extends QueryKey>(queries: QueryClient | undefined, options: FetchQueryOptions<Data, Error, Data, Key>): Promise<void> {
  if (!queries) return;
  let patience: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<void>((done) => {
    patience = setTimeout(done, PATIENCE_MS);
  });
  await Promise.race([queries.fetchQuery({ ...options, staleTime: EACH_SECOND }).then(
    () => undefined,
    () => undefined,
  ), waited]);
  clearTimeout(patience);
}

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

/** The shell, which reads /api/home before its first page shows, for PATIENCE_MS at most. */
const root = createRootRouteWithContext<Context>()({
  component: Shell,
  notFoundComponent: NotFound,
  loader: ({ context }) => preload(context.queries, homeQuery()),
});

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
  // The loader notes when the visit started, as it judges the cached run's age then, and RunPage
  // counts the run current from that time (RunPage's `visited`).
  loader: async ({ context, params }) => {
    const visited = Date.now();
    await preload(context.queries, runQuery(params.id));
    return { visited };
  },
  component: function Run() {
    const { id } = runRoute.useParams();
    const { visited } = runRoute.useLoaderData();
    const member = useMatch({ from: memberRoute.id, shouldThrow: false })?.params.member;
    return <RunPage key={id} id={id} member={member} search={runRoute.useSearch()} visited={visited} />;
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

/** Reads a Build list into the page's cache, as preload does. */
const LISTS: Record<ListKind, (queries?: QueryClient) => Promise<void>> = {
  workflows: (queries) => preload(queries, workflowsQuery()),
  agents: (queries) => preload(queries, agentsQuery()),
  skills: (queries) => preload(queries, skillsQuery()),
  mcp: (queries) => preload(queries, mcpQuery()),
};

/** A Build list, such as /agents. */
const list = (kind: ListKind) =>
  createRoute({
    getParentRoute: () => root,
    path: `/${kind}`,
    loader: ({ context }) => LISTS[kind](context.queries),
    component: () => <CatalogList key={kind} kind={kind} />,
  });

/** The project a Build page's loader reads with, as its search names it. */
const byProject = ({ search }: { search: ThingSearch }) => ({ project: search.project });

const workflowRoute = createRoute({
  getParentRoute: () => root,
  path: "/workflows/$name",
  validateSearch: thingSearch,
  loaderDeps: byProject,
  loader: ({ context, params, deps }) => preload(context.queries, workflowQuery(params.name, deps.project)),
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
  loaderDeps: byProject,
  loader: ({ context, params, deps }) => preload(context.queries, agentQuery(params.name, deps.project)),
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
  loaderDeps: byProject,
  loader: ({ context, params, deps }) => preload(context.queries, skillQuery(params.name, deps.project)),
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
  loader: ({ context, params }) => preload(context.queries, mcpServerQuery(params.name)),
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

// A preload's answer lives in the query cache, so the router keeps no loader answer of its own
// and runs a route's loader again on each visit, which finds the cache's answer. A visit waits for
// that loader, for PATIENCE_MS at most, even to a page the router still holds from a visit before,
// so a page the person comes back to opens on what it holds now (preload).
export const router = createRouter({
  routeTree,
  context: {},
  defaultPreload: "intent",
  defaultPreloadStaleTime: 0,
  defaultStaleReloadMode: "blocking",
  stringifySearch,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
