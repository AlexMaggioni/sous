import type {
  ApiError,
  ApproveRequest,
  ArtifactQuery,
  ArtifactView,
  Empty,
  OpenRequest,
  ResumeRequest,
  RunView,
  TellRequest,
  TranscriptLine,
  TranscriptQuery,
} from "@sous-run/sdk";

// The page's calls to the sous API under /api/v1 (design 9.3). The methods have the names of the
// client of @sous-run/sdk (design 10.3 and decision 83), so the page can swap this file for that
// client in one change. It has only the calls the page makes.

/** A call the server refused: its sentence, from the `{ error }` body, and the HTTP status. */
export class SousError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "SousError";
    this.status = status;
  }
}

/** The token the server put in the page, in `<meta name="sous-token">` (design 9.2). */
const pageToken = (): string => document.querySelector('meta[name="sous-token"]')?.getAttribute("content") ?? "";

const NO_BODY = Symbol("no JSON body");

/** The query string of `query`, with each value that is set. */
function search(query: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
  const text = params.toString();
  return text ? `?${text}` : "";
}

/**
 * Calls `path` under /api/v1 with the page's token, and returns the answer when its status is 2xx.
 * A body goes as JSON. Any other status throws a SousError with the answer's error sentence.
 */
async function call(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { authorization: `Bearer ${pageToken()}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`/api/v1${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (response.ok) return response;
  const refused = (await response.json().catch(() => NO_BODY)) as unknown;
  const error = refused === NO_BODY ? undefined : (refused as Partial<ApiError> | null)?.error;
  throw new SousError(error ?? `The server answered ${response.status}.`, response.status);
}

/** The JSON answer of a call. A 2xx answer that is not JSON throws a SousError with its status. */
async function json<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const response = await call(method, path, body);
  const answer = (await response.json().catch(() => NO_BODY)) as unknown;
  if (answer === NO_BODY) throw new SousError("The server answered without JSON.", response.status);
  return answer as T;
}

const runPath = (id: string) => `/runs/${encodeURIComponent(id)}`;

/** The answer of GET /join-apps (design 9.3): each terminal app's id, for open, and its name. */
interface JoinApps {
  apps: { id: string; name: string }[];
}

/** The calls the page makes, one method per call of design 9.3. */
export const sous = {
  runs: {
    get: (id: string) => json<RunView>("GET", runPath(id)),
    tell: (id: string, body: TellRequest) => json<Empty>("POST", `${runPath(id)}/tell`, body),
    approve: (id: string, body: ApproveRequest = {}) => json<Empty>("POST", `${runPath(id)}/approve`, body),
    stop: (id: string) => json<Empty>("POST", `${runPath(id)}/stop`, {}),
    resume: (id: string, body: ResumeRequest = {}) => json<Empty>("POST", `${runPath(id)}/resume`, body),
    discard: (id: string) => json<Empty>("DELETE", runPath(id)),
    transcript: (id: string, query: TranscriptQuery) => json<TranscriptLine[]>("GET", `${runPath(id)}/transcript${search({ ...query })}`),
    /** Opens `sous join` for an entry in a terminal app, one that joinApps listed. */
    open: (id: string, body: Required<OpenRequest>) => json<Empty>("POST", `${runPath(id)}/open`, body),
  },
  /** The terminal apps sous can open on this machine. They do not change while the server runs. */
  joinApps: () => json<JoinApps>("GET", "/join-apps"),
  artifacts: {
    list: (id: string) => json<ArtifactView[]>("GET", `${runPath(id)}/artifacts`),
    /** The file of an artifact, with the content type the server sent. */
    read: async (id: string, query: ArtifactQuery): Promise<Blob> => (await call("GET", `${runPath(id)}/artifact${search({ ...query })}`)).blob(),
  },
};
