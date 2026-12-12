import type { ApproveRequest, ArtifactView, OpenRequest, TellRequest, TranscriptLine } from "@sous-run/sdk";
import { type QueryClient, queryOptions, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EACH_SECOND, ONCE, runsQuery } from "./queries.ts";
import { sous } from "./sous.ts";

// The run view's reads and acts on the sous API. The run is read again each second, and its view
// holds its events and its artifacts, so the thread and the lists need no read of their own. A
// running entry's transcript is read each second too, from the line the page has.

/** GET /runs/<id>: the run with its frames, events and artifacts, read again each second. */
export const runViewQuery = (id: string) =>
  queryOptions({ queryKey: ["run-view", id], queryFn: () => sous.runs.get(id), refetchInterval: EACH_SECOND, ...ONCE });

/** GET /runs/<id>/artifacts: every artifact of the run. */
export const artifactsQuery = (id: string) => queryOptions({ queryKey: ["run-artifacts", id], queryFn: () => sous.artifacts.list(id), ...ONCE });

const transcriptKey = (id: string, entry: string) => ["run-transcript", id, entry];

/**
 * The transcript of an entry. Each read asks only for the lines after those the page has, and adds
 * them to the end. While `follow` holds, as for a running entry, it reads again each second.
 */
export function useTranscript(id: string, entry: string, follow: boolean) {
  const queries = useQueryClient();
  const queryKey = transcriptKey(id, entry);
  return useQuery({
    queryKey,
    queryFn: async () => {
      const had = queries.getQueryData<TranscriptLine[]>(queryKey) ?? [];
      const more = await sous.runs.transcript(id, { entry, after: had.length });
      return more.length ? [...had, ...more] : had;
    },
    refetchInterval: follow ? EACH_SECOND : false,
  });
}

/** How the artifact view shows a file. */
export type Shown =
  | { kind: "markdown" | "json" | "text"; text: string }
  | { kind: "image" | "file"; url: string; type: string };

/** A file's bytes as a data: URL, which the page's CSP allows for an image (img-src 'self' data:). */
function dataUrl(data: ArrayBuffer, type: string): string {
  const bytes = new Uint8Array(data);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type || "application/octet-stream"};base64,${btoa(binary)}`;
}

/** The kind of a file, from its name, then from the content type the server sent. */
function kindOf(file: string, type: string): Shown["kind"] {
  const ext = /\.([^./]+)$/.exec(file)?.[1]?.toLowerCase() ?? "";
  if (ext === "md" || ext === "markdown" || type.startsWith("text/markdown")) return "markdown";
  if (ext === "json" || type.startsWith("application/json")) return "json";
  if (type.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext)) return "image";
  if (type.startsWith("text/") || ["txt", "log", "csv", "diff", "patch", "yaml", "yml"].includes(ext)) return "text";
  return "file";
}

/** JSON pretty-printed, or the text as it is when it does not parse. */
function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** GET /runs/<id>/artifact: one file, ready to show. */
export const artifactQuery = (id: string, artifact: Pick<ArtifactView, "entry" | "file">) =>
  queryOptions({
    queryKey: ["run-artifact", id, artifact.entry, artifact.file],
    queryFn: async (): Promise<Shown> => {
      const { type, data } = await sous.artifacts.read(id, { entry: artifact.entry, file: artifact.file });
      const kind = kindOf(artifact.file, type);
      if (kind === "image" || kind === "file") return { kind, url: dataUrl(data, type), type };
      const text = new TextDecoder().decode(data);
      return { kind, text: kind === "json" ? pretty(text) : text };
    },
    ...ONCE,
  });

/** Makes the run of `id` and the runs read again, after an act that changes them. */
const readAgain = (queries: QueryClient, id: string) =>
  Promise.all([queries.invalidateQueries({ queryKey: runViewQuery(id).queryKey }), queries.invalidateQueries({ queryKey: runsQuery().queryKey })]);

/** POST /runs/<id>/tell: answers a question or steers an entry. */
export function useTellRun(id: string) {
  const queries = useQueryClient();
  return useMutation({ mutationFn: (body: TellRequest) => sous.runs.tell(id, body), onSettled: () => readAgain(queries, id) });
}

/** POST /runs/<id>/approve: picks an exit of an approval, with a note. */
export function useApproveRun(id: string) {
  const queries = useQueryClient();
  return useMutation({ mutationFn: (body: ApproveRequest) => sous.runs.approve(id, body), onSettled: () => readAgain(queries, id) });
}

/** The acts of the run head. */
export type RunAct = "stop" | "resume" | "discard";

const actKey = (id: string, act: RunAct) => ["run-view-act", id, act];

/**
 * POST /runs/<id>/stop or /resume, or DELETE /runs/<id>. It gives the notes sous adds to a
 * discard's reply, such as a teardown that failed (decision 104), and none for the others. A
 * discard that lands reads the runs only, since the run is gone and a read of it would answer 404.
 */
export function useRunAct(id: string, act: RunAct) {
  const queries = useQueryClient();
  return useMutation({
    mutationKey: actKey(id, act),
    mutationFn: async (): Promise<readonly string[]> => {
      if (act === "discard") return (await sous.runs.discard(id)).notes;
      await (act === "stop" ? sous.runs.stop(id) : sous.runs.resume(id));
      return [];
    },
    onSettled: (_answer, error) => (act === "discard" && !error ? queries.invalidateQueries({ queryKey: runsQuery().queryKey }) : readAgain(queries, id)),
  });
}

/** True while a discard of the run of `id` is sent, so the page stops reading the run. */
export const useDiscarding = (id: string): boolean => useIsMutating({ mutationKey: actKey(id, "discard") }) > 0;

/** Drops the run of `id` from the cache, once the page left it after its discard. */
export const forgetRun = (queries: QueryClient, id: string) => queries.removeQueries({ queryKey: runViewQuery(id).queryKey });

/** GET /join-apps: the terminal apps the server found on this machine. They do not change while it runs. */
export const joinAppsQuery = () => queryOptions({ queryKey: ["join-apps"], queryFn: () => sous.joinApps(), staleTime: Infinity });

/** POST /runs/<id>/open: opens `sous join` for an entry in a terminal app. A join may hold the entry, so the run reads again. */
export function useOpenEntry(id: string) {
  const queries = useQueryClient();
  return useMutation({ mutationFn: (body: OpenRequest) => sous.runs.open(id, body), onSettled: () => readAgain(queries, id) });
}
