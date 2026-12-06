import { type QueryClient, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { getJson, postJson } from "./client.ts";
import type { ApproveRequest, Home, Run, TellRequest } from "./contract.ts";

// The reads the page polls. The page asks again each second, so a run's page shows what changed
// with no event stream (DESIGN.md decision 1).

const EACH_SECOND = 1000;

/** GET /api/home: the version, the projects and the top runs. */
export const homeQuery = () => queryOptions({ queryKey: ["home"], queryFn: () => getJson<Home>("/api/home"), refetchInterval: EACH_SECOND });

/** GET /api/runs/<id>: one run, or a SousError with the 404's text. */
export const runQuery = (id: string) =>
  queryOptions({ queryKey: ["run", id], queryFn: () => getJson<Run>(`/api/runs/${encodeURIComponent(id)}`), refetchInterval: EACH_SECOND });

/** The acts of the run head (Q7). */
export type RunAct = "stop" | "resume" | "discard";

/** Makes the run of `id` and the home page read again, after a post that changes them. */
const readAgain = (queries: QueryClient, id: string) =>
  Promise.all([queries.invalidateQueries({ queryKey: runQuery(id).queryKey }), queries.invalidateQueries({ queryKey: homeQuery().queryKey })]);

/**
 * POST /runs/<id>/tell, from the box or a needs card. Once it settles, the run and home queries
 * read again, so an answered need leaves both. A refused post rejects with sous serve's err.
 */
export function useTell(id: string) {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (body: TellRequest) => postJson(`/runs/${encodeURIComponent(id)}/tell`, body),
    onSettled: () => readAgain(queries, id),
  });
}

/**
 * POST /runs/<id>/approve, from the box or a needs card. Once it settles, the run and home queries
 * read again. A refused post rejects with sous serve's err.
 */
export function useApprove(id: string) {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (body: ApproveRequest) => postJson(`/runs/${encodeURIComponent(id)}/approve`, body),
    onSettled: () => readAgain(queries, id),
  });
}

/**
 * POST /runs/<id>/<act> with an empty JSON body. Once it settles, the run and home queries read
 * again, so the page shows the new status. A refused act rejects with sous serve's err.
 */
export function useRunAct(id: string, act: RunAct) {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: () => postJson(`/runs/${encodeURIComponent(id)}/${act}`, {}),
    onSettled: () => readAgain(queries, id),
  });
}
