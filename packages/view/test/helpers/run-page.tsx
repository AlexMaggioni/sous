// The run page's fixtures and its stand-in for sous serve, for each test file of the run page: a
// run, its steps and step calls, a mocked fetch that answers their reads, and the page under a
// router like the app's. Importing it restores fetch after each test.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import type { ApiError, Flow, RunPage, Step, StepDetail } from "../../src/api/contract.ts";
import { RunDetail } from "../../src/pages/run/run-detail.tsx";
import { SidebarContext } from "../../src/shell/use-sidebar.ts";
import { Overlays } from "../../src/ui/overlays.tsx";

export const T0 = Date.now() - 120_000;
export const iso = (ms: number) => new Date(T0 + ms).toISOString();

export const flow: Flow = {
  nodes: [
    { t: "step", id: "a", line: 1, kind: "sh", label: "build" },
    { t: "step", id: "b", line: 2, kind: "sh", label: "test" },
  ],
  notes: [],
};
export const step = (i: number, label: string, more: Partial<Step> = {}): Step => ({
  key: `r1:${i}`,
  label,
  name: label,
  scope: "r1",
  call: 1,
  kind: "exec",
  status: "done",
  startedAt: iso(i * 1000),
  endedAt: iso(i * 1000 + 800),
  durationMs: 800,
  ...more,
});
export const CAN = { stop: false, pause: false, resume: false, resumeChoice: false, rerun: true, remove: true };

/** The parser run, paused where its test step failed, unless `more` says otherwise. */
export function runPage(more: Partial<RunPage> = {}): RunPage {
  return {
    id: "r1",
    workflow: "build",
    title: "Ship the parser",
    project: { dir: "/tmp/parser", name: "parser" },
    status: "paused",
    statusText: "Paused, a step failed",
    startedAt: iso(0),
    changedAt: iso(3000),
    tokens: 0,
    waiting: 0,
    origin: "cli",
    cwd: "/tmp/parser",
    place: "folder",
    args: {},
    pauseReason: "step_failed",
    questions: [],
    steps: [step(1, "build"), step(2, "test", { status: "failed", error: "2 tests failed" })],
    nested: [],
    flow,
    flows: {},
    can: { ...CAN, resume: true },
    ...more,
  };
}

export const detail = (name: string, more: Partial<StepDetail> = {}): StepDetail => ({ name, scope: "r1", call: 1, calls: 1, kind: "exec", status: "done", command: `npm run ${name}`, output: "ok", activity: [], ...more });

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export const refusal = (code: string, message: string): { error: ApiError } => ({ error: { code, message, change: "Run sous list to see the runs.", call: "sous list" } });

/**
 * A stand-in for `sous serve` over a mocked fetch. It answers the run and step reads from the
 * fixtures and keeps the words of each `/api/call`. `replies` gives a command's data by its verb.
 */
export function serve(runs: RunPage[], steps: StepDetail[] = [], replies: Record<string, Record<string, unknown>> = {}) {
  const calls: string[][] = [];
  const reads: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://view.test");
      if (url.pathname === "/api/call") {
        const { argv } = JSON.parse(String(init?.body)) as { argv: string[] };
        calls.push(argv);
        return json({ ok: true, data: replies[argv[0]!] ?? {}, notes: [], next: [] });
      }
      reads.push(url.pathname + url.search);
      const [, id, rest] = url.pathname.match(/^\/api\/runs\/([^/]+)(\/step)?$/) ?? [];
      const run = runs.find((r) => r.id === decodeURIComponent(id ?? ""));
      if (!run) return json(refusal("no_such_run", `No run ${id}.`), 404);
      if (!rest) return json(run);
      const found = steps.find((s) => s.name === url.searchParams.get("name"));
      return found ? json(found) : json(refusal("no_such_step", "No such step."), 404);
    }),
  );
  return { calls, reads };
}

const sidebar = { open: true, overlay: false, toggle() {}, show() {}, close() {} };

/** The run page under a router like the app's, at `path`, with the toasts and the confirm host. */
export function open(path: string) {
  const root = createRootRoute({
    component: () => (
      <SidebarContext.Provider value={sidebar}>
        <Outlet />
      </SidebarContext.Provider>
    ),
  });
  const runs = createRoute({ getParentRoute: () => root, path: "/runs", component: () => <p>Every run</p> });
  const run = createRoute({
    getParentRoute: () => root,
    path: "/runs/$runId",
    validateSearch: (search: Record<string, unknown>) => ({
      view: search.view === "steps" ? ("steps" as const) : undefined,
      step: typeof search.step === "string" ? search.step : undefined,
    }),
    component: RunDetail,
  });
  const workflow = createRoute({ getParentRoute: () => root, path: "/workflows/$name", component: () => null });
  const router = createRouter({ routeTree: root.addChildren([runs, run, workflow]), history: createMemoryHistory({ initialEntries: [path] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
      <Overlays />
    </QueryClientProvider>,
  );
  return router;
}

export const loaded = () => screen.findByRole("heading", { level: 1, name: "Ship the parser" });
export const rowOf = (key: string) => document.getElementById(`plan-row-${key.replace(/[^\w-]/g, "_")}`) as HTMLElement;

// jsdom has no scrollIntoView. The Steps view scrolls a step opened from elsewhere into view.
Element.prototype.scrollIntoView ??= () => {};

afterEach(() => {
  vi.unstubAllGlobals();
});
