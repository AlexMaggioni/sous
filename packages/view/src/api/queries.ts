import { type AgentRow, type McpRow, type Project, type ProjectQuery, type SkillRow, SousError, type StartRequest, type WorkflowRow } from "@sous-run/sdk";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { shortPath } from "../format.ts";
import { sous } from "./sous.ts";

// The reads of the pages other than a run's, and the post of Start. The page asks again each
// second for the runs, so the sidebar and Home show what changed with no event stream (DESIGN.md
// decision 1).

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

/** GET /runs: every run, the newest first, read again each second. */
export const runsQuery = () => queryOptions({ queryKey: ["runs"], queryFn: () => sous.runs.list(), refetchInterval: EACH_SECOND });

/** GET /projects: the projects the runs came from, the newest run's first. */
export const projectsQuery = () => queryOptions({ queryKey: ["projects"], queryFn: () => sous.projects(), ...ONCE });

/** GET /health, read once: the server's home, which tells the person's home folder. */
export const healthQuery = () => queryOptions({ queryKey: ["health"], queryFn: () => sous.health(), staleTime: Infinity });

/**
 * A function that shows a path as format.ts shortPath does, under the person's home folder that
 * GET /health names as userHome. Until /health answers, it shows each path whole. A link, a
 * ?project and a post keep the whole path, so only the text a page shows goes through it.
 */
export function useShortPath(): (path: string) => string {
  const { data: home } = useQuery({ ...healthQuery(), select: (health) => health.userHome });
  return (path) => shortPath(path, home);
}

// The catalog's reads. They have no refetchInterval: a Build page reads again when the window
// comes back into focus, and not on a timer (DESIGN.md decision 1).

/**
 * The ?project of a thing of the catalog: its project's dir, or "~" for the user's thing, which has
 * no project. A dir is an absolute path, so it is never "~". Each row of the sidebar has a URL of
 * its own this way.
 */
export const placeOf = (project?: Project): string => project?.dir ?? "~";

/** The query of a read for a place: none for the user's, "~", else the project's dir. */
const projectOf = (place?: string): ProjectQuery | undefined => (place && place !== "~" ? { project: place } : undefined);

/** A row of the catalog, with the project whose file it is. The user's rows have none. */
export type Placed<T> = T & { project?: Project };

/** Every row of the catalog: the user's and each project's own. */
export interface CatalogRows {
  workflows: Placed<WorkflowRow>[];
  agents: Placed<AgentRow>[];
  skills: Placed<SkillRow>[];
  mcp: Placed<McpRow>[];
}

type Kind = keyof CatalogRows;
type Row = Placed<{ name: string; file: string }>;
const KINDS: Kind[] = ["workflows", "agents", "skills", "mcp"];

/** Rows by name, a stable sort, so of one name the user's come before the projects'. */
const byName = (rows: Row[]) => [...rows].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

/** The 404 of GET /catalog?project=<dir> for a folder that is not there (decision 103). */
const isGone = (error: unknown) => error instanceof SousError && error.status === 404;

/**
 * GET /catalog for the user, then for each project of GET /projects. A project's catalog holds the
 * user's rows too, so a row of a project is one whose file the user's catalog does not hold. A
 * project that GET /projects marks gone is not asked (decision 112), and one whose folder went
 * since answers 404. Neither adds a row.
 */
async function readCatalog(): Promise<CatalogRows> {
  const projects = (await sous.projects()).filter((project) => !project.gone);
  const theirsOf = (project: Project) =>
    sous.catalog({ project: project.dir }).catch((error: unknown) => {
      if (isGone(error)) return undefined;
      throw error;
    });
  const [user, ...theirs] = await Promise.all([sous.catalog(), ...projects.map(theirsOf)]);
  if (!user) throw new Error("The catalog did not answer.");
  const rows = {} as Record<Kind, Row[]>;
  for (const kind of KINDS) {
    const all: Row[] = [...user[kind]];
    const seen = new Set(all.map((row) => `${row.name}\n${row.file}`));
    projects.forEach((project, at) => {
      for (const row of theirs[at]?.[kind] ?? []) {
        const key = `${row.name}\n${row.file}`;
        if (seen.has(key)) continue;
        seen.add(key);
        all.push({ ...row, project });
      }
    });
    rows[kind] = byName(all);
  }
  return rows as CatalogRows;
}

/** Every workflow, agent, skill and MCP server of the user and of each project, for the sidebar and search. */
export const catalogQuery = () => queryOptions({ queryKey: ["catalog"], queryFn: readCatalog, ...ONCE });

/**
 * A detail read that the server answered with an error, such as a 404 for a name the catalog does
 * not hold, is not asked again, so the page says so at once. A read that got no answer, such as a
 * dropped connection, asks again up to three times, as TanStack Query does by default.
 */
const retryUnanswered = (failures: number, error: Error) => !(error instanceof SousError && error.status !== undefined) && failures < 3;

/**
 * GET /catalog[?project=<dir>]: what a run in that project can use, or with none what the user's
 * can. A folder that is not there answers 404 (decision 103), which is not asked again.
 */
export const projectCatalogQuery = (dir?: string) =>
  queryOptions({ queryKey: ["catalog", dir ?? "~"], queryFn: () => sous.catalog(projectOf(dir)), retry: retryUnanswered, ...ONCE });

/** GET /workflows/<name>[?project=<dir>]: one workflow, or a SousError with the 404's status. */
export const workflowQuery = (name: string, place?: string) =>
  queryOptions({ queryKey: ["workflow", name, place ?? null], queryFn: () => sous.catalog.workflow(name, projectOf(place)), retry: retryUnanswered, ...ONCE });

/** GET /agents/<name>[?project=<dir>]: one agent, or a SousError with the 404's status. */
export const agentQuery = (name: string, place?: string) =>
  queryOptions({ queryKey: ["agent", name, place ?? null], queryFn: () => sous.catalog.agent(name, projectOf(place)), retry: retryUnanswered, ...ONCE });

/** GET /skills/<name>[?project=<dir>]: one skill, or a SousError with the 404's status. */
export const skillQuery = (name: string, place?: string) =>
  queryOptions({ queryKey: ["skill", name, place ?? null], queryFn: () => sous.catalog.skill(name, projectOf(place)), retry: retryUnanswered, ...ONCE });

/** GET /mcp/<name>[?project=<dir>]: one MCP server, or a SousError with the 404's status. */
export const mcpServerQuery = (name: string, place?: string) =>
  queryOptions({ queryKey: ["mcp-server", name, place ?? null], queryFn: () => sous.catalog.mcp(name, projectOf(place)), retry: retryUnanswered, ...ONCE });

/**
 * POST /runs with a workflow and its inputs or a prompt, from Start or a workflow's page. Once it
 * settles, the runs and the projects read again, so the new run shows in the sidebar. The caller
 * passes its own onSuccess and onError to mutate. The read again is not awaited, so they run as
 * soon as the post answers. A refused post rejects with the server's SousError.
 */
export function useStartRun() {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (request: StartRequest) => sous.runs.start(request),
    onSettled: () => {
      void queries.invalidateQueries({ queryKey: runsQuery().queryKey });
      void queries.invalidateQueries({ queryKey: projectsQuery().queryKey });
    },
  });
}
