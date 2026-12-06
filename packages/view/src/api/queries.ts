import { queryOptions } from "@tanstack/react-query";
import { getJson } from "./client.ts";
import type { Home, Run } from "./contract.ts";

// The reads the page polls. The page asks again each second, so a run's page shows what changed
// with no event stream (DESIGN.md decision 1).

const EACH_SECOND = 1000;

/** GET /api/home: the version, the projects and the top runs. */
export const homeQuery = () => queryOptions({ queryKey: ["home"], queryFn: () => getJson<Home>("/api/home"), refetchInterval: EACH_SECOND });

/** GET /api/runs/<id>: one run, or a SousError with the 404's text. */
export const runQuery = (id: string) =>
  queryOptions({ queryKey: ["run", id], queryFn: () => getJson<Run>(`/api/runs/${encodeURIComponent(id)}`), refetchInterval: EACH_SECOND });
