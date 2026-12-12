import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { RouterContextProvider, RouterProvider } from "@tanstack/react-router";
import { type RenderResult, cleanup, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, vi } from "vitest";
import type { Catalog, Health, Project, RunRow, RunView, ShownStatus, TranscriptLine } from "@sous-run/sdk";
import { router } from "../../src/router.tsx";
import { Toasts } from "../../src/ui/toast.tsx";
import { files, JOIN_APPS, runViews, transcripts } from "./run-views.ts";

/** A run of GET /runs in /work/web. A waiting run waits on one question of main.1. */
export function runRow(id: string, title: string, status: ShownStatus): RunRow {
  return {
    id,
    status,
    title,
    project: "/work/web",
    createdAt: "2026-12-05T09:00:00.000Z",
    waits: status === "waiting" ? [{ kind: "question", entry: "main.1", text: "Which list?", since: "2026-12-05T09:01:00.000Z" }] : [],
    at: status === "running" || status === "waiting" ? ["main.1"] : [],
  };
}

/** The text with its Markdown marks taken out, as the engine's markdown.ts plain() does. */
function plain(text: string): string {
  return text
    .replace(/^ {0,3}(`{3,}|~{3,}).*$/gm, "")
    .replace(/^ {0,3}(#{1,6}\s+|>\s?)/gm, "")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1")
    .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, "$2")
    .replace(/(^|[\s(])\*(?=\S)([^*\n]*?\S)\*(?=$|[\s).,;:!?])/gm, "$1$2")
    .replace(/`([^`\n]+)`/g, "$1");
}

/** The first line of a run's result or reason, as a row has it: its Markdown marks out, as the engine cuts it. */
const firstLine = (text: string) => plain(text).trim().split("\n")[0]!.trim();

/** A run view's row, as GET /runs lists it: its result and its reason cut to their first line. */
export function rowOf(view: RunView): RunRow {
  const { id, status, title, project, workflow, createdAt, endedAt, waits, at, avatar, now, limit, result, reason } = view;
  return {
    id,
    status,
    title,
    project,
    createdAt,
    waits,
    at,
    ...(workflow ? { workflow } : {}),
    ...(endedAt ? { endedAt } : {}),
    ...(avatar ? { avatar } : {}),
    ...(now ? { now } : {}),
    ...(limit ? { limit } : {}),
    ...(result ? { result: firstLine(result) } : {}),
    ...(reason ? { reason: firstLine(reason) } : {}),
  };
}

/**
 * What the server holds: the runs of GET /runs, newest first, the projects of GET /projects (left
 * out, each project of a run once, the newest run's first), the catalog of GET /catalog by project
 * dir ("" for the user's, and a project with none of its own answers the user's), the answer of a
 * detail read such as /agents/writer?project=%2Fwork%2Fweb by its path after /api/v1, the
 * status of a detail path that is not 200, the folders that are not there, whose GET
 * /catalog?project=<dir> answers 404 as the engine does (decision 103), and the answer of GET
 * /health (left out, HEALTH).
 */
export interface World {
  health?: Health;
  runs?: RunRow[];
  projects?: Project[];
  catalogs?: Record<string, Catalog>;
  details?: Record<string, unknown>;
  statuses?: Record<string, number>;
  gone?: string[];
}

/** The world with these runs, newest first, and no catalog. */
export function homeWith(runs: RunRow[]): World {
  return { runs };
}

/** The path and search of each GET the page sent since the last openAt, oldest first. */
export const fetched: string[] = [];

/** A call the page made to /api/v1: its method, path with search, bearer header and JSON body. */
export interface Call {
  method: string;
  path: string;
  authorization: string | null;
  body: unknown;
}

/** The calls the page made to /api/v1 since the last openAt, oldest first, GETs too. */
export const calls: Call[] = [];

/** The calls to /api/v1 that were not a GET: the acts, such as tell, approve and stop. */
export const acts = (): Call[] => calls.filter((call) => call.method !== "GET");

let refusal: string | undefined;

/** Makes the server refuse each act after this, until the next openAt: a POST /runs with a 400, and any other with a 409, each with `{ error: err }`. */
export function refusePosts(err: string): void {
  refusal = err;
}

/**
 * More of what the server answers: the run a POST /runs started, the notes a DELETE /runs/<id>
 * answers (none by default), the run views in place of helpers/run-views.ts, and the transcripts by
 * `<run> <entry>`. A test may change a view or a transcript it passed while the page runs, and the
 * next read sees the change.
 */
export interface Serves {
  run?: string;
  notes?: string[];
  views?: Record<string, RunView>;
  transcripts?: Record<string, TranscriptLine[]>;
}

/** What GET /health answers by default: the sous home is /home/me/.sous, and the person's home is /home/me. */
const HEALTH: Health = { name: "sous", version: "0.9.0", home: "/home/me/.sous", pid: 4242, userHome: "/home/me" };

const NO_CATALOG: Catalog = { harnesses: [], workflows: [], agents: [], skills: [], mcp: [] };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The projects of the runs, each once, the newest run's first, as GET /projects lists them. */
const projectsOf = (runs: RunRow[]): Project[] => [...new Set(runs.map((run) => run.project))].map((dir) => ({ name: dir.split("/").pop() ?? dir, dir }));

/**
 * The answer of the API under /api/v1 (design 9.3) to a call: the world's runs, projects, catalogs
 * and details, the terminal apps of /join-apps, a run view, its artifacts, the lines of a
 * transcript after `after`, the file of an artifact with its content type, `{ notes }` for a
 * discard, `{}` for another act, `{ id }` for a start, or a 404, 400 or 409 with `{ error }`.
 */
function serveV1(method: string, path: string, world: World, serves: Serves): Response {
  const url = new URL(path, "http://sous.test");
  const route = url.pathname.slice("/api/v1".length);
  const missing = json(404, { error: `Nothing at ${path}.` });
  if (method === "GET") {
    if (route === "/join-apps") return json(200, JOIN_APPS);
    if (route === "/runs") return json(200, world.runs ?? []);
    if (route === "/projects") return json(200, world.projects ?? projectsOf(world.runs ?? []));
    if (route === "/health") return json(200, world.health ?? HEALTH);
    if (route === "/catalog") {
      const catalogs = world.catalogs ?? {};
      const project = url.searchParams.get("project") ?? "";
      if (world.gone?.includes(project)) return json(404, { error: `There is no folder at ${project}.` });
      return json(200, catalogs[project] ?? catalogs[""] ?? NO_CATALOG);
    }
    if (/^\/(workflows|agents|skills|mcp)\//.test(route)) {
      const key = `${route}${url.search}`;
      const body = world.details?.[key];
      return body === undefined ? missing : json(world.statuses?.[key] ?? 200, body);
    }
  }
  if (method === "POST" && route === "/runs") return refusal === undefined ? json(200, { id: serves.run ?? "r-new" }) : json(400, { error: refusal });
  const parts = /^\/runs\/([^/]+)(?:\/([a-z]+))?$/.exec(route);
  const id = decodeURIComponent(parts?.[1] ?? "");
  const what = parts?.[2];
  const view = (serves.views ?? runViews)[id];
  if (method !== "GET") {
    if (refusal !== undefined) return json(409, { error: refusal });
    return json(200, method === "DELETE" && what === undefined ? { notes: serves.notes ?? [] } : {});
  }
  if (!view) return missing;
  const entry = url.searchParams.get("entry") ?? "";
  if (what === undefined) return json(200, view);
  if (what === "artifacts") return json(200, view.artifacts);
  if (what === "transcript") {
    const lines = (serves.transcripts ?? transcripts)[`${id} ${entry}`] ?? [];
    return json(200, lines.slice(Number(url.searchParams.get("after") ?? 0)));
  }
  if (what === "artifact") {
    const file = files[`${id} ${entry}/${url.searchParams.get("file") ?? ""}`];
    return file ? new Response(file.body, { status: 200, headers: { "content-type": file.type } }) : missing;
  }
  return missing;
}

/**
 * Makes fetch answer each call under /api/v1 as serveV1 does, and any other path with a 404. It
 * records each call under /api/v1 in calls, and the path of each GET in fetched.
 */
function serve(world: World, serves: Serves): void {
  fetched.length = 0;
  calls.length = 0;
  refusal = undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET") fetched.push(path);
      if (!path.startsWith("/api/v1/")) return json(404, { error: `Nothing at ${path}.` });
      const text = typeof init?.body === "string" ? init.body : "";
      calls.push({ method, path, authorization: new Headers(init?.headers).get("authorization"), body: JSON.parse(text || "null") as unknown });
      return serveV1(method, path, world, serves);
    }),
  );
}

// The page's router outlives a test. Until the next openAt's location loads, the router still
// holds the last test's matches, and the first render draws them, so a page of the last test
// would read its thing again. After each test, with the page gone, the router matches / again.
// With no RouterProvider mounted, the load commits its matches but never settles, so this waits
// for the matches and not for the load.
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  router.history.push("/");
  void router.load();
  await vi.waitFor(() => expect(router.state.matches.at(-1)?.routeId).toBe("/"));
});

/** Opens the page at `path`, as a browser would, with the server answering from `world` and `serves`. */
export function openAt(path: string, world: World = {}, serves: Serves = {}): void {
  serve(world, serves);
  // The router loads the new location when RouterProvider mounts.
  router.history.push(path);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <Toasts>
        <RouterProvider router={router} context={{ queries }} />
      </Toasts>
    </QueryClientProvider>,
  );
}

/** Makes fetch answer as openAt says, with no page, for a test that calls the client itself. */
export function serveApi(world: World = {}, serves: Serves = {}): void {
  serve(world, serves);
}

/**
 * Renders `ui` alone at `path`, with the page's router, query client and toasts around it, and
 * the server answering as openAt says. The router matches `path` before `ui` renders, so a part of
 * the shell, such as the sidebar, reads the route as it does in the page.
 */
export async function renderAt(ui: ReactNode, path: string, world: World = {}, serves: Serves = {}): Promise<RenderResult> {
  serve(world, serves);
  router.history.push(path);
  await router.load();
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queries}>
      <Toasts>
        <RouterContextProvider router={router}>{ui}</RouterContextProvider>
      </Toasts>
    </QueryClientProvider>,
  );
}

/** Renders `ui` alone, with the page's query client and toasts around it, as main.tsx gives them. */
export function renderInPage(ui: ReactNode): RenderResult {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queries}>
      <Toasts>{ui}</Toasts>
    </QueryClientProvider>,
  );
}

/**
 * Holds the page's one-second poll still: the page counts as unfocused until the returned undo runs,
 * so only a send or a mount asks the server again.
 */
export function holdPolls(): () => void {
  focusManager.setFocused(false);
  return () => focusManager.setFocused(undefined);
}

/**
 * Holds each act after this, each call that is not a GET, until the returned release runs. The
 * call counts in acts() at once, and its answer comes only after the release.
 */
export function holdActs(): () => void {
  const answer = globalThis.fetch;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = answer(input, init);
      if (init?.method && init.method !== "GET") await held;
      return response;
    }),
  );
  return () => release();
}

/** How many times the page read GET /runs, the list Home and the sidebar show, since the last openAt. */
export function homeReads(): number {
  return fetched.filter((path) => path === "/api/v1/runs").length;
}

/** Waits until the page has read GET /runs and no read follows within 50 ms, and returns how many reads there were. */
export async function settledHomeReads(): Promise<number> {
  await waitFor(() => expect(homeReads()).toBeGreaterThan(0));
  await new Promise((done) => setTimeout(done, 50));
  return homeReads();
}
