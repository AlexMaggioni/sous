import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { RouterContextProvider, RouterProvider } from "@tanstack/react-router";
import { type RenderResult, cleanup, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, vi } from "vitest";
import type { RunView, TranscriptLine } from "@sous-run/sdk";
import type { Answer, Home, Missing, RunRow, RunStatus } from "../../src/api/contract.ts";
import { router } from "../../src/router.tsx";
import { Toasts } from "../../src/ui/toast.tsx";
import { files, JOIN_APPS, runViews, transcripts } from "./run-views.ts";
import { runs } from "./runs.ts";

const web = { name: "web", dir: "/work/web" };

/** A top run of /api/home. needsYou follows the status, as show.ts needsYou does for a waiting run. */
export function runRow(id: string, title: string, status: RunStatus): RunRow {
  return {
    id,
    createdAt: "2026-12-05T09:00:00.000Z",
    title,
    what: "a team",
    status,
    size: "team",
    project: web,
    needsYou: status === "waiting",
    needs: [],
    avatars: [],
    helpers: [],
  };
}

/** The body of /api/home with these runs, newest first. */
export function homeWith(runs: RunRow[]): Home {
  return { version: "0.9.0", here: web, projects: [web], runs, userHome: "/home/me", schedules: [], service: false };
}

/** A POST the page sent: its path, its content-type and its body read as JSON. */
export interface Post {
  path: string;
  contentType: string | null;
  body: unknown;
}

/** The POSTs the page sent since the last openAt, oldest first. */
export const posts: Post[] = [];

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

/**
 * Makes sous serve refuse each POST after this, until the next openAt: an old POST with code 1 and
 * `err`, and an act of /api/v1 with a 409 and `{ error: err }`.
 */
export function refusePosts(err: string): void {
  refusal = err;
}

/**
 * More of what sous serve answers: the body of each GET at its path with its search, the status of
 * a path of gets that is not 200, the run a code 0 POST started, the run views of /api/v1 in place
 * of helpers/run-views.ts, and the transcripts by `<run> <entry>`. A test may change a view or a
 * transcript it passed while the page runs, and the next read sees the change.
 */
export interface Serves {
  gets?: Record<string, unknown>;
  statuses?: Record<string, number>;
  run?: string;
  views?: Record<string, RunView>;
  transcripts?: Record<string, TranscriptLine[]>;
}

/** What GET /health answers: the sous home is /home/me/.sous. */
const HEALTH = { name: "sous", version: "0.9.0", home: "/home/me/.sous", pid: 4242 };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * The answer of the API under /api/v1 (design 9.3) to a call: the terminal apps of /join-apps, a
 * run view, its artifacts, the lines of a transcript after `after`, the file of an artifact with
 * its content type, `{}` for an act, or a 404 or 409 with `{ error }`.
 */
function serveV1(method: string, path: string, serves: Serves): Response {
  const url = new URL(path, "http://sous.test");
  if (method === "GET" && url.pathname === "/api/v1/join-apps") return json(200, JOIN_APPS);
  if (method === "GET" && url.pathname === "/api/v1/runs") return json(200, []);
  if (method === "GET" && url.pathname === "/api/v1/projects") return json(200, []);
  if (method === "GET" && url.pathname === "/api/v1/health") return json(200, HEALTH);
  if (method === "GET" && url.pathname === "/api/v1/catalog") return json(200, { harnesses: [], workflows: [], agents: [], skills: [], mcp: [] });
  if (method === "POST" && url.pathname === "/api/v1/runs") return refusal === undefined ? json(200, { id: serves.run ?? "r-new" }) : json(400, { error: refusal });
  const parts = /^\/api\/v1\/runs\/([^/]+)(?:\/([a-z]+))?$/.exec(url.pathname);
  const id = decodeURIComponent(parts?.[1] ?? "");
  const what = parts?.[2];
  const view = (serves.views ?? runViews)[id];
  if (method !== "GET") return refusal === undefined ? json(200, {}) : json(409, { error: refusal });
  const missing = json(404, { error: `Nothing at ${path}.` });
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
 * Makes fetch answer /api/home with `home`, /api/runs/<id> with E's run of that id (helpers/runs.ts),
 * a path of `serves.gets` with its body and its status of `serves.statuses`, else 200, a call under
 * /api/v1 as serveV1 does, every other GET with a 404 Missing, and every POST with an Answer of
 * code 0 that names `serves.run`, or the refusal refusePosts set. It records each POST in posts,
 * each call under /api/v1 in calls, and each GET's path in fetched.
 */
function serve(home: Home, serves: Serves): void {
  posts.length = 0;
  fetched.length = 0;
  calls.length = 0;
  refusal = undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.startsWith("/api/v1/") && !(serves.gets && Object.hasOwn(serves.gets, path))) {
        const method = init?.method ?? "GET";
        const text = typeof init?.body === "string" ? init.body : "";
        calls.push({ method, path, authorization: new Headers(init?.headers).get("authorization"), body: JSON.parse(text || "null") as unknown });
        if (method === "GET") fetched.push(path);
        return serveV1(method, path, serves);
      }
      if (init?.method === "POST") {
        const text = typeof init.body === "string" ? init.body : "";
        posts.push({ path, contentType: new Headers(init.headers).get("content-type"), body: JSON.parse(text || "null") as unknown });
        const started = serves.run === undefined ? {} : { run: serves.run };
        const answer: Answer = refusal === undefined ? { code: 0, out: "", err: "", ...started } : { code: 1, out: "", err: refusal };
        // serve.ts statusOf: code 0 is 200, 2 is 400, and any other is 409.
        return json(answer.code === 0 ? 200 : 409, answer);
      }
      fetched.push(path);
      const missing: Missing = { error: `Nothing at ${path}.` };
      if (path === "/api/home") return json(200, home);
      if (serves.gets && Object.hasOwn(serves.gets, path)) return json(serves.statuses?.[path] ?? 200, serves.gets[path]);
      const run = /^\/api\/runs\/([^/]+)$/.exec(path);
      const found = run ? runs[decodeURIComponent(run[1] ?? "")] : undefined;
      return found ? json(200, found) : json(404, missing);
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

/** Opens the page at `path`, as a browser would, with sous serve answering `home`, E's runs and `serves`. */
export function openAt(path: string, home: Home = homeWith([]), serves: Serves = {}): void {
  serve(home, serves);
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
export function serveApi(home: Home = homeWith([]), serves: Serves = {}): void {
  serve(home, serves);
}

/**
 * Renders `ui` alone at `path`, with the page's router, query client and toasts around it, and
 * sous serve answering as openAt says. The router matches `path` before `ui` renders, so a part of
 * the shell, such as the sidebar, reads the route as it does in the page.
 */
export async function renderAt(ui: ReactNode, path: string, home: Home = homeWith([]), serves: Serves = {}): Promise<RenderResult> {
  serve(home, serves);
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
 * so only a send or a mount asks sous serve again.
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

/** How many times the page asked sous serve for /api/home since the last openAt. */
export function homeReads(): number {
  return vi.mocked(fetch).mock.calls.filter(([input, init]) => String(input) === "/api/home" && init?.method !== "POST").length;
}

/** Waits until the page has read /api/home and no read follows within 50 ms, and returns how many reads there were. */
export async function settledHomeReads(): Promise<number> {
  await waitFor(() => expect(homeReads()).toBeGreaterThan(0));
  await new Promise((done) => setTimeout(done, 50));
  return homeReads();
}
