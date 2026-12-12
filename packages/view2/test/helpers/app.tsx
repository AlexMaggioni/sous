import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { RouterContextProvider, RouterProvider } from "@tanstack/react-router";
import { type RenderResult, cleanup, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, vi } from "vitest";
import type { Answer, Home, Missing, RunRow, RunStatus } from "../../src/api/contract.ts";
import { router } from "../../src/router.tsx";
import { Toasts } from "../../src/ui/toast.tsx";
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

let refusal: string | undefined;

/** Makes sous serve refuse each POST after this, until the next openAt, with code 1 and `err`. */
export function refusePosts(err: string): void {
  refusal = err;
}

/**
 * More of what sous serve answers: the body of each GET at its path with its search, the status of
 * a path of gets that is not 200, and the run a code 0 POST started.
 */
export interface Serves {
  gets?: Record<string, unknown>;
  statuses?: Record<string, number>;
  run?: string;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * Makes fetch answer /api/home with `home`, /api/runs/<id> with E's run of that id (helpers/runs.ts),
 * a path of `serves.gets` with its body and its status of `serves.statuses`, else 200, every other
 * GET with a 404 Missing, and every POST with an Answer of code 0 that names `serves.run`, or the
 * refusal refusePosts set. It records each POST in posts and each GET's path in fetched.
 */
function serve(home: Home, serves: Serves): void {
  posts.length = 0;
  fetched.length = 0;
  refusal = undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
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
