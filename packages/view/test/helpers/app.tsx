import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import type { Home, Missing, RunRow, RunStatus } from "../../src/api/contract.ts";
import { router } from "../../src/router.tsx";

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
  return { version: "0.9.0", here: web, projects: [web], runs };
}

/** Makes fetch answer /api/home with `home`, and every other path with a 404 Missing. */
function serve(home: Home): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      const missing: Missing = { error: `Nothing at ${path}.` };
      const [status, body] = path === "/api/home" ? [200, home] : [404, missing];
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }),
  );
}

/** Opens the page at `path`, as a browser would, with sous serve answering `home`. */
export function openAt(path: string, home: Home = homeWith([])): void {
  serve(home);
  // The router loads the new location when RouterProvider mounts.
  router.history.push(path);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}
