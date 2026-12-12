import { type QueryClient, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { shortPath } from "../format.ts";
import { getJson, postJson, SousError } from "./client.ts";
import type {
  AgentRow,
  AgentView,
  ApproveRequest,
  Home,
  McpRow,
  McpView,
  Project,
  ScheduleRequest,
  SkillRow,
  SkillView,
  StartRequest,
  TellRequest,
  WorkflowRow,
  WorkflowView,
} from "./contract.ts";

// The reads the page polls. The page asks again each second, so a run's page shows what changed
// with no event stream (DESIGN.md decision 1).

/** How often, in ms, the page reads a poll again, and how old an answer may be before a page that opens reads it again. */
export const EACH_SECOND = 1000;

/**
 * A route's loader reads a page's query before the page shows (router.tsx). The page then finds
 * the answer it just got, and reads again only once it is a second old, so a click reads once. A
 * read that failed in the loader is not tried again as the page mounts: the loader tried it.
 */
export const ONCE = {
  refetchOnMount: (query: { state: { dataUpdatedAt: number; errorUpdatedAt: number } }) => Date.now() - Math.max(query.state.dataUpdatedAt, query.state.errorUpdatedAt) >= EACH_SECOND,
  retryOnMount: false,
} as const;

/** GET /api/home: the version, the projects and the top runs. */
export const homeQuery = () => queryOptions({ queryKey: ["home"], queryFn: () => getJson<Home>("/api/home"), refetchInterval: EACH_SECOND });

/**
 * A function that shows a path as format.ts shortPath does, under the person's home folder of
 * /api/home. Until home loads, it shows each path whole. A link, a ?project and a post keep the
 * whole path, so only the text a page shows goes through it.
 */
export function useShortPath(): (path: string) => string {
  const { data: home } = useQuery({ ...homeQuery(), select: (answer: Home) => answer.userHome });
  return (path) => shortPath(path, home);
}

// The catalog's reads. They have no refetchInterval: a Build page reads again when the window
// comes back into focus, and not on a timer (DESIGN.md decision 1). Start and the Build pages share
// these keys, so they share one cache.

/**
 * The ?project of a thing of the catalog: its project's dir, or "~" for the user's thing, which has
 * no project. A dir is an absolute path, so it is never "~". sous serve answers ?project=~ with the
 * user's thing, so each row of the sidebar has a URL of its own.
 */
export const placeOf = (project?: Project): string => project?.dir ?? "~";

/**
 * The path of one thing of the catalog, such as /api/agents/reviewer. With a project, it adds
 * ?project=<dir>, the dir URL-encoded, and reads the thing of that project (G1); ?project=~ reads
 * the user's thing. With none, it adds no query string, and sous serve answers with the serve
 * folder's thing, else the user's, else the first other project's.
 */
const thingPath = (kind: string, name: string, project?: string) =>
  `/api/${kind}/${encodeURIComponent(name)}${project ? `?project=${encodeURIComponent(project)}` : ""}`;

/**
 * A detail read that sous serve answered with an error, such as a 404 for a name the catalog does
 * not hold, is not asked again, so the page says so at once. A read that got no answer, such as a
 * dropped connection, asks again up to three times, as TanStack Query does by default.
 */
const retryUnanswered = (failures: number, error: Error) => !(error instanceof SousError && error.status !== undefined) && failures < 3;

/** GET /api/workflows: every workflow of the known projects and of the user. */
export const workflowsQuery = () => queryOptions({ queryKey: ["workflows"], queryFn: () => getJson<WorkflowRow[]>("/api/workflows"), ...ONCE });

/** GET /api/workflows/<name>[?project=<dir>]: one workflow, or a SousError with the 404's status. */
export const workflowQuery = (name: string, project?: string) =>
  queryOptions({ queryKey: ["workflow", name, project ?? null], queryFn: () => getJson<WorkflowView>(thingPath("workflows", name, project)), retry: retryUnanswered, ...ONCE });

/** GET /api/agents: every agent of the known projects and of the user. */
export const agentsQuery = () => queryOptions({ queryKey: ["agents"], queryFn: () => getJson<AgentRow[]>("/api/agents"), ...ONCE });

/** GET /api/agents/<name>[?project=<dir>]: one agent, or a SousError with the 404's status. */
export const agentQuery = (name: string, project?: string) =>
  queryOptions({ queryKey: ["agent", name, project ?? null], queryFn: () => getJson<AgentView>(thingPath("agents", name, project)), retry: retryUnanswered, ...ONCE });

/** GET /api/skills: every skill of the known projects and of the user. */
export const skillsQuery = () => queryOptions({ queryKey: ["skills"], queryFn: () => getJson<SkillRow[]>("/api/skills"), ...ONCE });

/** GET /api/skills/<name>[?project=<dir>]: one skill, or a SousError with the 404's status. */
export const skillQuery = (name: string, project?: string) =>
  queryOptions({ queryKey: ["skill", name, project ?? null], queryFn: () => getJson<SkillView>(thingPath("skills", name, project)), retry: retryUnanswered, ...ONCE });

/** GET /api/mcp: every MCP server of the known projects and of the user, by name. */
export const mcpQuery = () => queryOptions({ queryKey: ["mcp"], queryFn: () => getJson<McpRow[]>("/api/mcp"), ...ONCE });

/** GET /api/mcp/<name>: one MCP server with all its configs, or a SousError with the 404's status. */
export const mcpServerQuery = (name: string) =>
  queryOptions({ queryKey: ["mcp-server", name], queryFn: () => getJson<McpView>(thingPath("mcp", name)), retry: retryUnanswered, ...ONCE });

/**
 * POST /runs with a StartRequest, from Start or a workflow's Start (G8). Once it settles, the home
 * query reads again, so the new run shows in the sidebar. The caller passes its own onSuccess and
 * onError to mutate. The read again is not awaited, so they run as soon as the post answers. A
 * refused post rejects with sous serve's err.
 */
export function useStartRun() {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (request: StartRequest) => postJson("/runs", request),
    onSettled: () => void queries.invalidateQueries({ queryKey: homeQuery().queryKey }),
  });
}

/**
 * POST /schedules with a ScheduleRequest, from a row of a workflow's schedule, as sous schedule on
 * or off in the row's project. Once it settles, every workflow and home read again, so the row and
 * Next show the new state. A refused post rejects with sous serve's err.
 */
export function useScheduleAct() {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (request: ScheduleRequest) => postJson("/schedules", request),
    onSettled: () =>
      Promise.all([queries.invalidateQueries({ queryKey: ["workflow"] }), queries.invalidateQueries({ queryKey: homeQuery().queryKey })]),
  });
}

/**
 * Makes home read again, after a post from a needs card. The run page reads its run each second
 * on its own (run-queries.ts), so it needs no read here.
 */
const readAgain = (queries: QueryClient) => queries.invalidateQueries({ queryKey: homeQuery().queryKey });

/**
 * POST /runs/<id>/tell, from a needs card. Once it settles, home reads again, so an answered need
 * leaves it. A refused post rejects with sous serve's err.
 */
export function useTell(id: string) {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (body: TellRequest) => postJson(`/runs/${encodeURIComponent(id)}/tell`, body),
    onSettled: () => readAgain(queries),
  });
}

/**
 * POST /runs/<id>/approve, from a needs card. Once it settles, home reads again. A refused post
 * rejects with sous serve's err.
 */
export function useApprove(id: string) {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (body: ApproveRequest) => postJson(`/runs/${encodeURIComponent(id)}/approve`, body),
    onSettled: () => readAgain(queries),
  });
}
