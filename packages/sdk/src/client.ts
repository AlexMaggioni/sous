// The typed client of the sous API (design 10.3). createClient({ url, token }) gives one method per
// call of design 9.3. It has no dependency and uses nothing of Node.js, so it works in a browser
// too. A call that fails throws a SousError with the status and the server's sentence.

import type { AgentView, Catalog, McpView, ProjectQuery, SkillView, WorkflowView } from "./catalog.js";
import type {
  ApproveRequest,
  ArtifactQuery,
  ArtifactView,
  CheckRequest,
  CheckResult,
  Discarded,
  Doctor,
  Empty,
  EventsQuery,
  EventView,
  Health,
  HoldAnswer,
  HoldRequest,
  InitRequest,
  InitResult,
  Join,
  JoinApps,
  JoinQuery,
  NotificationRequest,
  NotificationSent,
  OpenRequest,
  Project,
  ReleaseRequest,
  ResumeRequest,
  RunRow,
  RunsQuery,
  RunView,
  Started,
  StartRequest,
  TellRequest,
  TranscriptLine,
  TranscriptQuery,
} from "./contract.js";
import type { ConnectorCheckRequest, ConnectorReport, TriggerLogLine, TriggerLogQuery, TriggerLogView, TriggerRow, TriggersQuery, TriggersSwitch, TriggersSwitched, TriggerTest, TriggerTestRequest } from "./triggers.js";

/** What the client gives fetch. */
export interface FetchInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
  /**
   * The most milliseconds the whole answer may take. httpFetch gives up after it, and after 300
   * seconds when it is left out. The global fetch of Node.js and of browsers ignores it.
   */
  limit?: number;
}

/** What the client reads of fetch's answer. */
export interface FetchResponse {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** The fetch the client calls: the global one of Node.js and of browsers, or a test's. */
export type Fetch = (url: string, init: FetchInit) => Promise<FetchResponse>;

/** What createClient takes. */
export interface ClientOptions {
  /** The server's address, such as http://127.0.0.1:4318, from server.json. */
  url: string;
  /** The server's token, from server.json or the page's <meta name="sous-token">. */
  token: string;
  /** Left out, the global fetch. */
  fetch?: Fetch;
}

/** A call the server refused or failed, with its HTTP status and the server's sentence. */
export class SousError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "SousError";
  }
}

/** How runs.wait polls. */
export interface WaitOptions {
  /** The ms between two reads of the run. Left out, 1000. */
  every?: number;
  /** The most ms to wait. Left out, no limit. When it passes, wait throws. */
  timeout?: number;
}

/**
 * An artifact's content, with the type the server gave it. A browser makes a data URL of it with
 * `new Blob([data], { type })` and FileReader, and Node.js reads it with `Buffer.from(data)`.
 */
export interface ArtifactData {
  type: string;
  data: ArrayBuffer;
}

/** The calls of the catalog: the catalog itself, and one of each kind for the page. */
export interface CatalogCalls {
  (query?: ProjectQuery): Promise<Catalog>;
  workflow(name: string, query?: ProjectQuery): Promise<WorkflowView>;
  agent(name: string, query?: ProjectQuery): Promise<AgentView>;
  skill(name: string, query?: ProjectQuery): Promise<SkillView>;
  mcp(name: string, query?: ProjectQuery): Promise<McpView>;
}

/** The calls of the triggers part, under /api/v1/triggers (triggers design 10). */
export interface TriggerCalls {
  /** The project's triggers, on or off, each with its problem and its last log line. */
  list(query: TriggersQuery): Promise<TriggerRow[]>;
  /** Turns triggers on for this machine. */
  on(request: TriggersSwitch): Promise<TriggersSwitched>;
  /** Turns triggers off. */
  off(request: TriggersSwitch): Promise<TriggersSwitched>;
  /** What a delivery would do. It starts and writes nothing. */
  test(request: TriggerTestRequest): Promise<TriggerTest>;
  /** Takes a delivery now through every check, and gives its line of the log. */
  fire(request: TriggerTestRequest): Promise<TriggerLogLine>;
  /** The delivery log, newest last, with each run's status now. */
  log(query?: TriggerLogQuery): Promise<TriggerLogView[]>;
  /** Runs the conformance kit on a connector folder and gives its report. A run of a slow connector can take minutes. */
  checkConnector(request: ConnectorCheckRequest): Promise<ConnectorReport>;
}

/** The client: one method per call of design 9.3. */
export interface Client {
  health(): Promise<Health>;
  runs: {
    start(request: StartRequest): Promise<Started>;
    list(query?: RunsQuery): Promise<RunRow[]>;
    get(id: string): Promise<RunView>;
    events(id: string, query?: EventsQuery): Promise<EventView[]>;
    /** Reads the run until it no longer runs or waits in the queue, or until something in it waits for the person, and gives it. */
    wait(id: string, options?: WaitOptions): Promise<RunView>;
    tell(id: string, request: TellRequest): Promise<Empty>;
    approve(id: string, request?: ApproveRequest): Promise<Empty>;
    stop(id: string): Promise<Empty>;
    resume(id: string, request?: ResumeRequest): Promise<Empty>;
    discard(id: string): Promise<Discarded>;
    transcript(id: string, query: TranscriptQuery): Promise<TranscriptLine[]>;
    join(id: string, query?: JoinQuery): Promise<Join>;
    hold(id: string, request: HoldRequest): Promise<HoldAnswer>;
    release(id: string, request: ReleaseRequest): Promise<Empty>;
    open(id: string, request: OpenRequest): Promise<Empty>;
  };
  artifacts: {
    list(id: string): Promise<ArtifactView[]>;
    read(id: string, query: ArtifactQuery): Promise<ArtifactData>;
  };
  catalog: CatalogCalls;
  check(request: CheckRequest): Promise<CheckResult>;
  doctor(): Promise<Doctor>;
  init(request: InitRequest): Promise<InitResult>;
  projects(): Promise<Project[]>;
  /** The terminal apps that runs.open can open on this machine. */
  joinApps(): Promise<JoinApps>;
  /** Sends a desktop notification, unless the person turned notifications off. */
  notify(request: NotificationRequest): Promise<NotificationSent>;
  triggers: TriggerCalls;
}

/** A query string from the fields that are set, with its "?", or "" for none. */
function queryOf(query: object | undefined): string {
  const pairs = Object.entries(query ?? {}).filter(([, value]) => value !== undefined);
  return pairs.length ? `?${pairs.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`).join("&")}` : "";
}

/** The query of GET /runs, with each tag as its own tag=<key>=<value>. */
function runsQueryOf(query: RunsQuery | undefined): string {
  const { tags, ...rest } = query ?? {};
  const plain = queryOf(rest);
  const tagged = Object.entries(tags ?? {}).map(([key, value]) => `tag=${encodeURIComponent(`${key}=${value}`)}`);
  if (!tagged.length) return plain;
  return `${plain ? `${plain}&` : "?"}${tagged.join("&")}`;
}

/** The path of a call on run `id`. */
const runPath = (id: string, call = "") => `/runs/${encodeURIComponent(id)}${call ? `/${call}` : ""}`;

/**
 * How long the client waits for check-connector: 60 minutes (triggers design 6.4, choice 44). The
 * kit gives each call of the connector 60 seconds, and calls it once to describe and at most four
 * times a case. The largest folder of recordings holds 14 cases, so 57 calls, plus a margin.
 */
const CHECK_CONNECTOR_MS = 60 * 60_000;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** A client of the server at `url`. */
export function createClient(options: ClientOptions): Client {
  const base = options.url.replace(/\/+$/, "");
  const fetcher: Fetch = options.fetch ?? ((url, init) => (globalThis as unknown as { fetch: Fetch }).fetch(url, init));

  /** Sends one call and gives its answer, or throws a SousError. */
  async function send(method: string, path: string, body?: unknown, limit?: number): Promise<FetchResponse> {
    const headers: Record<string, string> = { authorization: `Bearer ${options.token}` };
    const init: FetchInit = { method, headers };
    if (limit !== undefined) init.limit = limit;
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const response = await fetcher(`${base}/api/v1${path}`, init);
    if (response.ok) return response;
    const text = await response.text();
    let sentence = text || `The server answered ${response.status}.`;
    try {
      const error = (JSON.parse(text) as { error?: unknown }).error;
      if (typeof error === "string") sentence = error;
    } catch {
      // The answer is not JSON, so its text is the sentence.
    }
    throw new SousError(response.status, sentence);
  }

  const call = async <T>(method: string, path: string, body?: unknown, limit?: number): Promise<T> =>
    JSON.parse(await (await send(method, path, body, limit)).text()) as T;
  const get = <T>(path: string) => call<T>("GET", path);
  const post = <T>(path: string, body: unknown = {}) => call<T>("POST", path, body);

  const runs: Client["runs"] = {
    start: (request) => post("/runs", request),
    list: (query) => get(`/runs${runsQueryOf(query)}`),
    get: (id) => get(runPath(id)),
    events: (id, query) => get(`${runPath(id, "events")}${queryOf(query)}`),
    async wait(id, { every = 1000, timeout } = {}) {
      const end = timeout === undefined ? Infinity : Date.now() + timeout;
      for (;;) {
        const run = await runs.get(id);
        // A queued run has not begun, so the wait goes on until it ends or waits on the person.
        if (run.status !== "queued" && (run.status !== "running" || run.waits.length)) return run;
        if (Date.now() + every > end) throw new Error(`Run ${id} still runs after ${timeout} ms.`);
        await sleep(every);
      }
    },
    tell: (id, request) => post(runPath(id, "tell"), request),
    approve: (id, request = {}) => post(runPath(id, "approve"), request),
    stop: (id) => post(runPath(id, "stop")),
    resume: (id, request = {}) => post(runPath(id, "resume"), request),
    discard: (id) => call("DELETE", runPath(id)),
    transcript: (id, query) => get(`${runPath(id, "transcript")}${queryOf(query)}`),
    join: (id, query) => get(`${runPath(id, "join")}${queryOf(query)}`),
    hold: (id, request) => post(runPath(id, "hold"), request),
    release: (id, request) => call("DELETE", runPath(id, "hold"), request),
    open: (id, request) => post(runPath(id, "open"), request),
  };

  const detail =
    <T>(kind: string) =>
    (name: string, query?: ProjectQuery) =>
      get<T>(`/${kind}/${encodeURIComponent(name)}${queryOf(query)}`);
  const catalog: CatalogCalls = Object.assign((query?: ProjectQuery) => get<Catalog>(`/catalog${queryOf(query)}`), {
    workflow: detail<WorkflowView>("workflows"),
    agent: detail<AgentView>("agents"),
    skill: detail<SkillView>("skills"),
    mcp: detail<McpView>("mcp"),
  });

  return {
    health: () => get("/health"),
    runs,
    artifacts: {
      list: (id) => get(runPath(id, "artifacts")),
      async read(id, query) {
        const response = await send("GET", `${runPath(id, "artifact")}${queryOf(query)}`);
        return { type: response.headers.get("content-type") ?? "application/octet-stream", data: await response.arrayBuffer() };
      },
    },
    catalog,
    check: (request) => post("/check", request),
    doctor: () => get("/doctor"),
    init: (request) => post("/init", request),
    projects: () => get("/projects"),
    joinApps: () => get("/join-apps"),
    notify: (request) => post("/notifications", request),
    triggers: {
      list: (query) => get(`/triggers${queryOf(query)}`),
      on: (request) => post("/triggers/on", request),
      off: (request) => post("/triggers/off", request),
      test: (request) => post("/triggers/test", request),
      fire: (request) => post("/triggers/fire", request),
      log: (query) => get(`/triggers/log${queryOf(query)}`),
      checkConnector: (request) => call("POST", "/triggers/check-connector", request, CHECK_CONNECTOR_MS),
    },
  };
}
