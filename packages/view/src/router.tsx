import type { FetchQueryOptions, QueryClient, QueryKey } from "@tanstack/react-query";
import { createRootRouteWithContext, createRoute, createRouter, defaultStringifySearch } from "@tanstack/react-router";
import { agentQuery, EACH_SECOND, healthQuery, mcpServerQuery, projectCatalogQuery, runsQuery, skillQuery, workflowQuery } from "./api/queries.ts";
import { artifactQuery, artifactsQuery, runViewQuery } from "./api/run-queries.ts";
import { AgentPage } from "./pages/agent.tsx";
import { HomePage } from "./pages/home.tsx";
import { McpPage } from "./pages/mcp.tsx";
import { NotFound } from "./pages/not-found.tsx";
import { SkillPage } from "./pages/skill.tsx";
import { StartPage } from "./pages/start.tsx";
import { WorkflowPage } from "./pages/workflow.tsx";
import { ArtifactPage, ArtifactsPage } from "./run/artifact.tsx";
import { RunPage, type RunSearch } from "./run/page.tsx";
import { TranscriptPage } from "./run/transcript.tsx";
import { Shell } from "./shell/shell.tsx";

// The routes of DESIGN.md section 2, as code routes on paths from /. A path that names no route
// shows the not-found page in the shell.
//
// A page's route reads the page's query in its loader, so a click keeps the page that shows until
// the next one has its answer, and a hover on a link reads it before the click (defaultPreload
// "intent"). The loader waits at most PATIENCE_MS: a slow read then shows its page, which waits
// for the answer as it did before. A loader never throws: a read that failed shows on its page.
// The root reads GET /runs and GET /health the same way, in parallel with the page's loader, so the
// sidebar shows the runs and a page shows each path under the person's home folder as ~/... from
// its first paint (useShortPath). The home page has no loader of its own, as the root's reads the
// runs it shows.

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

/** What /start starts: one session from a prompt, or a workflow. */
export type StartSize = "session" | "workflow";

/** The search of /start: the size picked, and the workflow and project dir to start with. */
interface StartSearch {
  size?: StartSize;
  workflow?: string;
  project?: string;
}

const SIZES: readonly string[] = ["session", "workflow"] satisfies StartSize[];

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

/** The shell, which reads the runs and /health before its first page shows, for PATIENCE_MS at most. */
const root = createRootRouteWithContext<Context>()({
  component: Shell,
  notFoundComponent: NotFound,
  loader: async ({ context }) => {
    await Promise.all([preload(context.queries, runsQuery()), preload(context.queries, healthQuery())]);
  },
});

const homeRoute = createRoute({ getParentRoute: () => root, path: "/", component: HomePage });

const startRoute = createRoute({
  getParentRoute: () => root,
  path: "/start",
  validateSearch: (search: Record<string, unknown>): StartSearch => {
    const { size, ...rest } = strings(search, ["size", "workflow", "project"]);
    return { ...rest, size: size !== undefined && SIZES.includes(size) ? (size as StartSize) : undefined };
  },
  component: StartPage,
});

// The run page keys its selection in the search, so selecting a step or an exit keeps the page
// mounted, with its fold, its tab and its scroll. A transcript and an artifact have routes of their
// own beside it.
const runRoute = createRoute({
  getParentRoute: () => root,
  path: "/runs/$id",
  validateSearch: (search: Record<string, unknown>): RunSearch => strings(search, ["step", "from", "to"]),
  loader: ({ context, params }) => preload(context.queries, runViewQuery(params.id)),
  component: function Run() {
    const { id } = runRoute.useParams();
    return <RunPage key={id} id={id} search={runRoute.useSearch()} />;
  },
});

/** The search of /runs/$id/transcript and /runs/$id/artifact. */
interface EntrySearch {
  entry?: string;
  file?: string;
}

const transcriptRoute = createRoute({
  getParentRoute: () => root,
  path: "/runs/$id/transcript",
  validateSearch: (search: Record<string, unknown>): EntrySearch => strings(search, ["entry"]),
  loader: ({ context, params }) => preload(context.queries, runViewQuery(params.id)),
  component: function Transcript() {
    const { id } = transcriptRoute.useParams();
    const { entry = "" } = transcriptRoute.useSearch();
    return <TranscriptPage key={`${id}\n${entry}`} id={id} entry={entry} />;
  },
});

const artifactsRoute = createRoute({
  getParentRoute: () => root,
  path: "/runs/$id/artifacts",
  validateSearch: (search: Record<string, unknown>) => strings(search, []),
  loader: ({ context, params }) => preload(context.queries, artifactsQuery(params.id)),
  component: function Artifacts() {
    const { id } = artifactsRoute.useParams();
    return <ArtifactsPage key={id} id={id} />;
  },
});

const artifactRoute = createRoute({
  getParentRoute: () => root,
  path: "/runs/$id/artifact",
  validateSearch: (search: Record<string, unknown>): EntrySearch => strings(search, ["entry", "file"]),
  loaderDeps: ({ search }) => ({ entry: search.entry ?? "", file: search.file ?? "" }),
  loader: ({ context, params, deps }) => preload(context.queries, artifactQuery(params.id, deps)),
  component: function Artifact() {
    const { id } = artifactRoute.useParams();
    const { entry = "", file = "" } = artifactRoute.useSearch();
    return <ArtifactPage key={`${id}\n${entry}\n${file}`} id={id} entry={entry} file={file} />;
  },
});

/** The search of a Build page that names one thing: the dir of the project whose thing it is, or ~ for the user's (G1). */
interface ThingSearch {
  project?: string;
}

/**
 * The search of /workflows/$name, /agents/$name, /skills/$name and /mcp/$name. ?project is kept only as a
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
  // The page waits for the catalog of its place too, which says which MCP servers have a page.
  loader: async ({ context, params, deps }) => {
    const place = deps.project && deps.project !== "~" ? deps.project : undefined;
    await Promise.all([preload(context.queries, agentQuery(params.name, deps.project)), preload(context.queries, projectCatalogQuery(place))]);
  },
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

const mcpRoute = createRoute({
  getParentRoute: () => root,
  path: "/mcp/$name",
  validateSearch: thingSearch,
  loaderDeps: byProject,
  loader: ({ context, params, deps }) => preload(context.queries, mcpServerQuery(params.name, deps.project)),
  component: function Mcp() {
    const { name } = mcpRoute.useParams();
    const { project } = mcpRoute.useSearch();
    return <McpPage key={`${name}\n${project ?? ""}`} name={name} project={project} />;
  },
});

const routeTree = root.addChildren([
  homeRoute,
  startRoute,
  runRoute,
  transcriptRoute,
  artifactsRoute,
  artifactRoute,
  workflowRoute,
  agentRoute,
  skillRoute,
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
