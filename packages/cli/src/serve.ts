// sous serve: the built page of packages/view on 127.0.0.1. It serves the page's JSON under /api,
// its files from the view folder, and index.html for any other path, where the page's router takes
// it. Each read of the JSON reads the run files again, so the page sees what the workers and the
// commands wrote. A button or the box posts JSON, and the server does what the command of the same
// name does.
//
// Only the page itself may call the server: it answers only when the Host header names 127.0.0.1
// or localhost with its port, a post must say it sends JSON, which a form on another site cannot
// send without asking first, and an Origin, when the browser sends one, must be the page's own.
//
// Once it listens, serve runs two timers. The round fires the schedules at start and again `every`
// ms after the last round ends. The beat writes <home>/serve.json each `every` ms, so sous schedule
// can tell the home is awake. stop() clears both, waits for a round under way, and removes
// serve.json while it still holds this process's pid.

import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AppId, JoinApps, Project, ScheduleRequest, StartRequest } from "@sous-run/view";
import { homeOf, knownProjects, projectOf, runOf } from "./api.js";
import { agentRows, agentView, mcpRows, mcpView, skillRows, skillView, workflowRows, workflowView } from "./catalog.js";
import { joinApps } from "./command.js";
import { topRuns } from "./helpers.js";
import { forgetMemberMark, type HomePaths } from "./home.js";
import { scheduledProjects } from "./schedules.js";
import { readRecord, readState, runPaths, writeState } from "./store.js";

/** What a button or the box asks for, as the command of the same name. */
export type PageAction = { act: "tell"; run: string; member?: string; members?: string[]; text: string } | { act: "approve"; run: string; member?: string; note?: string } | { act: "stop" | "resume" | "discard"; run: string } | { act: "start"; request: StartRequest; projects: Project[] } | { act: "join"; run: string; member: string; app: AppId } | { act: "schedule"; project: string; workflow: string; on: boolean };

/** What the command printed, and its exit code. */
export interface Answer {
  code: number;
  out: string;
  err: string;
  /** The run a start made. */
  run?: string;
}

/** The port sous serve takes when --port does not name one. When it is in use, the next free one up to 20 ports later. */
const PORT = 4318;
const TRIES = 20;
const BODY_LIMIT = 1024 * 1024;
/** The gap between two rounds, and between two beats, unless a test gives less. */
const EVERY = 30_000;
/** A run id or a member's name in an address. */
const NAME = /^\w[\w.-]*$/;

const HEADERS = {
  "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

/** The type of a file of the view folder, by its ending. A file of any other ending is not served. */
const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

/** Vite puts a hash in each asset's name, so a browser may keep one for good. */
const IMMUTABLE = "public, max-age=31536000, immutable";
/** A name of a file in the view folder. It holds no slash, and no .. either. */
const FILE = /^[\w.-]+$/;

function reply(response: ServerResponse, status: number, type: string, body: string): void {
  response.writeHead(status, { ...HEADERS, "content-type": type });
  response.end(body);
}

/** A file of the view folder. The cache line replaces the no-store of HEADERS, and the rest stay. */
function file(response: ServerResponse, type: string, body: Buffer, cache: string): void {
  response.writeHead(200, { ...HEADERS, "content-type": type, "cache-control": cache });
  response.end(body);
}

/**
 * The folder of the built page. When the `view` option is given, it is the only folder looked at,
 * so a test can name one with no page. Otherwise the first that holds an index.html: the view/
 * folder a packed sous carries next to its dist/, then packages/view/dist of a build of the
 * repository. Undefined when none holds an index.html.
 */
function viewFolder(view: string | undefined): string | undefined {
  const built = (folder: string) => existsSync(join(folder, "index.html"));
  if (view !== undefined) return built(view) ? view : undefined;
  const carried = join(dirname(fileURLToPath(import.meta.url)), "..", "view");
  if (built(carried)) return carried;
  try {
    const dist = join(dirname(createRequire(import.meta.url).resolve("@sous-run/view/package.json")), "dist");
    return built(dist) ? dist : undefined;
  } catch {
    // A packed sous without its view folder, and no view package beside it: the page is not built.
    return undefined;
  }
}

/** The file `name` of `folder`, when it is a file whose ending TYPES knows, with its type. */
function viewFile(folder: string, name: string): { type: string; body: Buffer } | undefined {
  const type = TYPES[extname(name)];
  if (!type || !FILE.test(name) || name.includes("..")) return undefined;
  const path = join(folder, name);
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return undefined;
  return { type, body: readFileSync(path) };
}

const json = (response: ServerResponse, status: number, answer: Answer) => reply(response, status, "application/json; charset=utf-8", JSON.stringify(answer));
const refuse = (response: ServerResponse, status: number, err: string) => json(response, status, { code: 2, out: "", err });
const data = (response: ServerResponse, status: number, body: unknown) => reply(response, status, "application/json; charset=utf-8", JSON.stringify(body));

/** The catalog's calls: GET /api/<kind> lists its rows, and GET /api/<kind>/<name>?project=<dir> gives one row's view. */
const CATALOG: Record<string, { rows(home: HomePaths, cwd: string): unknown; view(home: HomePaths, cwd: string, name: string, project?: string): unknown }> = {
  workflows: { rows: workflowRows, view: workflowView },
  agents: { rows: agentRows, view: agentView },
  skills: { rows: skillRows, view: skillView },
  mcp: { rows: mcpRows, view: mcpView },
};

/** Answers a catalog call, with a 404 Missing for a name the catalog does not have. */
function catalog(response: ServerResponse, home: HomePaths, cwd: string, kind: string, name: string | undefined, project: string | undefined): void {
  const { rows, view } = CATALOG[kind]!;
  if (name === undefined) return data(response, 200, rows(home, cwd));
  const found = view(home, cwd, name, project);
  if (found !== undefined) return data(response, 200, found);
  return data(response, 404, { error: `There is no ${kind === "mcp" ? "MCP server" : kind.slice(0, -1)} ${name}${project === undefined || kind === "mcp" ? "" : ` in ${project}`}.` });
}

/** The body of a post, as JSON, or undefined when it is too long or not an object. */
async function bodyOf(request: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > BODY_LIMIT) return undefined;
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as unknown;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** The members a tell posts, undefined for none, or the reason they are wrong. */
function membersOf(members: unknown): string[] | undefined | string {
  if (members === undefined) return undefined;
  if (!Array.isArray(members) || members.length === 0) return "The members are not a list of members' names.";
  if (!members.every((name): name is string => typeof name === "string" && NAME.test(name))) return "The members are not a list of members' names.";
  return members;
}

/** The action a post asks for, or the reason it is wrong. */
function actionOf(act: string, run: string, body: Record<string, unknown>): PageAction | string {
  const member = body.member;
  if (member !== undefined && member !== "" && (typeof member !== "string" || !NAME.test(member))) return "The member is not a member's name.";
  const named = typeof member === "string" && member !== "" ? { member } : {};
  if (act === "tell") {
    if (typeof body.text !== "string" || !body.text.trim()) return "The message is empty.";
    const members = membersOf(body.members);
    if (typeof members === "string") return members;
    if (members && "member" in named) return "Name the member or the members, not both.";
    return { act, run, ...named, ...(members ? { members } : {}), text: body.text.trim() };
  }
  if (act === "approve") {
    if (body.note !== undefined && typeof body.note !== "string") return "The note is not text.";
    return { act, run, ...named, ...(typeof body.note === "string" ? { note: body.note } : {}) };
  }
  if (act === "join") {
    if (typeof member !== "string" || !NAME.test(member)) return "The member is not a member's name.";
    const app = joinApps().find((known) => known.id === body.app);
    if (!app) return `No app ${String(body.app)}.`;
    return { act, run, member, app: app.id };
  }
  return { act: act as "stop" | "resume" | "discard", run };
}

/** A name of an agent or a workflow in a start: one word, no comma, no slash. */
const isName = (value: unknown): value is string => typeof value === "string" && NAME.test(value);

/** The start POST /runs asks for, or the reason it is wrong. startFromPage checks the project and the workflow. */
function startOf(body: Record<string, unknown>): StartRequest | string {
  const project = body.project;
  if (typeof project !== "string" || !project) return "The project is not a project's folder.";
  if (body.size === "session") {
    if (typeof body.prompt !== "string" || !body.prompt.trim()) return "The prompt is empty.";
    if (body.agent !== undefined && body.agent !== "" && !isName(body.agent)) return "The agent is not an agent's name.";
    return { project, size: "session", prompt: body.prompt.trim(), ...(isName(body.agent) ? { agent: body.agent } : {}) };
  }
  if (body.size === "team") {
    if (!Array.isArray(body.agents) || body.agents.length === 0 || !body.agents.every(isName)) return "The agents are not a list of agents' names.";
    if (typeof body.brief !== "string" || !body.brief.trim()) return "The brief is empty.";
    return { project, size: "team", agents: body.agents, brief: body.brief.trim() };
  }
  if (body.size === "workflow") {
    if (typeof body.workflow !== "string" || !body.workflow) return "The workflow is not a workflow's name.";
    const inputs = body.inputs ?? {};
    if (!inputs || typeof inputs !== "object" || Array.isArray(inputs) || !Object.values(inputs).every((value) => typeof value === "string")) return "The inputs are not names with text values.";
    return { project, size: "workflow", workflow: body.workflow, inputs: inputs as Record<string, string> };
  }
  return "The size is not session, team or workflow.";
}

/**
 * The schedule POST /schedules asks for, or the reason it is wrong. The project is a folder the
 * page knows, or one with an entry in schedules.json, so an entry whose folder is gone can still be
 * turned off. pageAction checks the workflow, as sous schedule does.
 */
function scheduleOf(body: Record<string, unknown>, home: HomePaths, known: Project[]): ScheduleRequest | string {
  const { project, workflow, on } = body;
  if (typeof project !== "string" || !project) return "The project is not a project's folder.";
  if (!isName(workflow)) return "The workflow is not a workflow's name.";
  if (typeof on !== "boolean") return "on is not true or false.";
  if (!known.some((one) => one.dir === project) && !scheduledProjects(home).includes(project)) return `There is no known project at ${project}.`;
  return { project, workflow, on };
}

/** The code's HTTP status: 200 when it worked, 400 for a wrong call, 409 when the run is not in a state to do it. */
const statusOf = (code: number) => (code === 0 ? 200 : code === 2 ? 400 : 409);

/** Opens the address in the person's browser. A machine with no browser just has the printed address. */
function openBrowser(url: string): void {
  const [program, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    const child = spawn(program, args, { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  } catch {
    // There is no browser to open, and the address is printed.
  }
}

/** Listens on 127.0.0.1 at `port`, and gives the port it got, or the error. */
function listen(server: Server, port: number): Promise<number | NodeJS.ErrnoException> {
  return new Promise((resolve) => {
    const failed = (error: NodeJS.ErrnoException) => resolve(error);
    server.once("error", failed);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", failed);
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : port);
    });
  });
}

/**
 * The round's timer and the beat's timer. The beat writes serve.json now and each `every` ms. With
 * `round`, a round runs now and again `every` ms after the last one ends, so one never runs twice at
 * once, and a round that throws prints its line and the next still runs. The stop it gives clears
 * both timers, waits for a round under way, and then removes serve.json while it holds this pid.
 */
function timers(home: HomePaths, url: string, every: number, round: ((now: Date) => Promise<unknown>) | undefined, io: { err(text: string): void }): () => Promise<void> {
  const file = join(home.home, "serve.json");
  // A home that stays unwritable prints its line once, not each beat, until a write works again.
  let failing = false;
  const beat = () => {
    try {
      writeState(file, { pid: process.pid, url, beat: new Date().toISOString() });
      failing = false;
    } catch (error) {
      if (!failing) io.err(`sous: serve.json could not be written: ${(error as Error).message}`);
      failing = true;
    }
  };
  beat();
  const beating = setInterval(beat, every);
  let stopped = false;
  let next: NodeJS.Timeout | undefined;
  let under: Promise<void> = Promise.resolve();
  if (round) {
    const turn = () => {
      under = (async () => {
        try {
          await round(new Date());
        } catch (error) {
          io.err(`sous: the round failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (!stopped) next = setTimeout(turn, every);
      })();
    };
    turn();
  }
  return async () => {
    stopped = true;
    clearInterval(beating);
    clearTimeout(next);
    await under;
    try {
      if ((readState(file) as { pid?: unknown } | undefined)?.pid === process.pid) rmSync(file, { force: true });
    } catch {
      // A serve.json that does not parse is not this process's, and goes stale on its own.
    }
  };
}

/** The parts of a path, each decoded, or undefined when one has a % that starts no escape. */
function partsOf(path: string): string[] | undefined {
  try {
    return path.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  } catch {
    return undefined;
  }
}

/**
 * Serves the page for the home until Ctrl-C, a stop signal or an abort of `signal`, and gives the
 * exit code. perform does what a button or the box asks, as the commands do. It serves the built
 * page of the view folder, with `cwd` as the project of /api/home, and `view` names that folder in
 * place of the one sous carries or builds. The page acts for the person, so serve first forgets a
 * member mark it was started with: the terminals, the browser and the runs it starts never get it.
 * Once it listens, it writes serve.json each `every` ms, 30000 by default, and runs `round` at
 * start and `every` ms after each round ends. Stopping waits for a round under way. `service`
 * says whether a sous service is installed, for Home, and false when it is not given.
 */
export async function serve(home: HomePaths, options: { port?: number; open: boolean; cwd: string; view?: string; signal?: AbortSignal; round?: (now: Date) => Promise<unknown>; every?: number; service?: () => boolean }, perform: (action: PageAction) => Promise<Answer>, io: { out(text: string): void; err(text: string): void }): Promise<number> {
  forgetMemberMark();
  let port = options.port ?? PORT;
  const hosts = () => [`127.0.0.1:${port}`, `localhost:${port}`];

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!hosts().includes(request.headers.host ?? "")) return reply(response, 403, "text/plain; charset=utf-8", "This server answers only at 127.0.0.1 or localhost.");
    // A target that starts with / is a path. Read against a base, one that starts with // would
    // name a host instead.
    const target = request.url ?? "/";
    const path = new URL(target.startsWith("/") ? `http://127.0.0.1${target}` : target, "http://127.0.0.1").pathname;
    const parts = partsOf(path);
    if (!parts) return reply(response, 400, "text/plain; charset=utf-8", "The path has a % that starts no escape.");
    if (request.method === "POST") {
      const origin = request.headers.origin;
      if (origin !== undefined && !hosts().some((host) => origin === `http://${host}`)) return refuse(response, 403, "Only the page itself may post here.");
      if (!/^application\/json\b/.test(request.headers["content-type"] ?? "")) return refuse(response, 415, "A post sends JSON.");
      if (parts.length === 1 && (parts[0] === "runs" || parts[0] === "schedules")) {
        const body = await bodyOf(request);
        if (!body) return refuse(response, 400, "The body is not a JSON object of at most 1 MB.");
        const records = topRuns(home).flatMap((run) => readRecord(run) ?? []);
        const projects = knownProjects(projectOf(options.cwd), records);
        const asked = parts[0] === "runs" ? startOf(body) : scheduleOf(body, home, projects);
        if (typeof asked === "string") return refuse(response, 400, asked);
        const answer = await perform("size" in asked ? { act: "start", request: asked, projects } : { act: "schedule", ...asked });
        return json(response, statusOf(answer.code), answer);
      }
      const [runs, id, act, ...rest] = parts;
      if (runs !== "runs" || !id || !NAME.test(id) || !["tell", "approve", "stop", "resume", "discard", "join"].includes(act ?? "") || rest.length) return refuse(response, 404, "There is no such action.");
      if (!readRecord(runPaths(home, id))) return refuse(response, 404, `There is no run ${id}.`);
      const body = await bodyOf(request);
      if (!body) return refuse(response, 400, "The body is not a JSON object of at most 1 MB.");
      const action = actionOf(act!, id, body);
      if (typeof action === "string") return refuse(response, 400, action);
      const answer = await perform(action);
      return json(response, statusOf(answer.code), answer);
    }
    if (request.method !== "GET" && request.method !== "HEAD") return reply(response, 405, "text/plain; charset=utf-8", "The page only reads and posts.");
    if (parts[0] === "api" && Object.hasOwn(CATALOG, parts[1] ?? "") && parts.length <= 3) return catalog(response, home, options.cwd, parts[1]!, parts[2], new URL(target.startsWith("/") ? `http://127.0.0.1${target}` : target, "http://127.0.0.1").searchParams.get("project") ?? undefined);
    return page(parts, path, response);
  }

  /** A GET of the page, in the order of DESIGN.md section 2. */
  function page(parts: string[], path: string, response: ServerResponse): void {
    const [first, second, third, ...rest] = parts;
    if (first === "api") {
      if (second === "home" && third === undefined) return data(response, 200, homeOf(home, options.cwd, options.service?.() ?? false));
      if (second === "join-apps" && third === undefined) return data(response, 200, { apps: joinApps() } satisfies JoinApps);
      if (second === "runs" && third !== undefined && rest.length === 0) {
        const run = runOf(home, third);
        return run ? data(response, 200, run) : data(response, 404, { error: `There is no run ${third}.` });
      }
      return data(response, 404, { error: "There is no such call." });
    }
    const folder = viewFolder(options.view);
    if (first === "assets") {
      const found = folder && second !== undefined && third === undefined ? viewFile(join(folder, "assets"), second) : undefined;
      return found ? file(response, found.type, found.body, IMMUTABLE) : reply(response, 404, "text/plain; charset=utf-8", "There is no such file.");
    }
    const top = folder && first !== undefined && second === undefined ? viewFile(folder, first) : undefined;
    if (top) return file(response, top.type, top.body, "no-store");
    if (path === "/favicon.ico") return reply(response, 204, "text/plain", "");
    if (!folder) return reply(response, 503, "text/plain; charset=utf-8", "The page is not built. Run pnpm build.");
    return file(response, "text/html; charset=utf-8", readFileSync(join(folder, "index.html")), "no-store");
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      // A run file read while a worker wrote it, or a run deleted meanwhile. The next read gets it.
      if (!response.headersSent) reply(response, 500, "text/plain; charset=utf-8", error instanceof Error ? error.message : String(error));
      else response.end();
    });
  });
  for (let tries = 0; ; tries++) {
    const got = await listen(server, port);
    if (typeof got === "number") {
      port = got;
      break;
    }
    if (got.code !== "EADDRINUSE" || options.port !== undefined || tries + 1 >= TRIES) {
      io.err(`sous: ${got.code === "EADDRINUSE" ? `Port ${port} is in use. Name another with --port.` : got.message}`);
      return 1;
    }
    port++;
  }
  const url = `http://127.0.0.1:${port}/`;
  io.out(`Serving the page at ${url}`);
  io.out("Ctrl-C stops it.");
  if (options.open) openBrowser(url);
  return new Promise((resolve) => {
    let halt = async () => {};
    const stop = () => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      options.signal?.removeEventListener("abort", stop);
      server.closeAllConnections();
      const closed = new Promise<void>((done) => server.close(() => done()));
      void Promise.all([closed, halt()]).then(() => resolve(0));
    };
    // The listeners go first, since a round's start blocks and Node ends a process on a Ctrl-C
    // that no listener takes.
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    if (options.signal?.aborted) return stop();
    options.signal?.addEventListener("abort", stop, { once: true });
    halt = timers(home, url.slice(0, -1), options.every ?? EVERY, options.round, io);
  });
}
