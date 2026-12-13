// The server (design 9.1 and 9.2): the API of api.ts under /api/v1, and the page from the folder
// its caller names, on 127.0.0.1. It writes <home>/server.json, readable by the user alone, with
// its pid, address, token and version, and removes it at a clean stop. A timer resumes the runs
// whose worker died (recovery.ts) and sends the notifications (notify.ts), every 30 seconds. It does
// not start while a sous serve of an older sous runs on the home, and says how to stop that one.
//
// Only the page and the clients that read server.json may call it. It answers only when the Host
// header names 127.0.0.1 or localhost with its port, it refuses an Origin of another site, an API
// call must carry the token, and a call with a body must say it sends JSON, which a form on another
// site cannot send without asking first. These are the checks of sous 0.2.0's packages/cli/src/serve.ts, which
// this file carries, with the token added.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { answer, type Body } from "./api.js";
import { resumeRun } from "./control.js";
import { olderServe } from "./doctor.js";
import { Problem } from "./errors.js";
import { ensureHome, homePaths, readConfig, VERSION, type HomePaths } from "./home.js";
import { watchRuns } from "./notify.js";
import { offersOf } from "./programs.js";
import { recover } from "./recovery.js";

/** What serve takes. Each is optional. */
export interface ServeOptions {
  /** The sous home. Left out, SOUS_HOME, else ~/.sous. */
  home?: HomePaths;
  /** The port. Left out, the `port` of config.json. 0 takes a free one, and server.json holds it. */
  port?: number;
  /** The folder of the built page, with its index.html. Left out, the server serves no page. */
  page?: string;
  /** The words that start sous, for the line the page's Join types. Left out, this process's own. */
  command?: string[];
  /** Stops the server when it aborts. */
  signal?: AbortSignal;
  /** The ms between two looks of recovery and notifications. Left out, 30000. */
  every?: number;
}

/** A server that listens. */
export interface Served {
  /** Its address, such as http://127.0.0.1:4318, with no slash at the end. */
  url: string;
  port: number;
  token: string;
  /** Stops the server: it closes its connections, waits for a look under way and removes server.json. Stopping the server stops no run. */
  stop(): Promise<void>;
  /** Settles once the server stopped, by stop(), a signal or the abort of `signal`. */
  closed: Promise<void>;
}

/** What server.json holds (design 9.2). */
export interface ServerFile {
  pid: number;
  url: string;
  token: string;
  version: string;
  startedAt: string;
}

const EVERY = 30_000;
const BODY_LIMIT = 1024 * 1024;

const HEADERS = {
  "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

/** The type of a file of the page's folder, by its ending. A file of any other ending is not served. */
const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

/** The page's build puts a hash in each asset's name, so a browser may keep one for good. */
const IMMUTABLE = "public, max-age=31536000, immutable";
/** A name of a file in the page's folder. It holds no slash, and no .. either. */
const FILE = /^[\w.-]+$/;
const JSON_TYPE = "application/json; charset=utf-8";
const TEXT_TYPE = "text/plain; charset=utf-8";

function send(response: ServerResponse, status: number, type: string, body: string | Buffer, cache?: string): void {
  response.writeHead(status, { ...HEADERS, "content-type": type, ...(cache ? { "cache-control": cache } : {}) });
  response.end(body);
}

const fail = (response: ServerResponse, status: number, error: string) => send(response, status, JSON_TYPE, JSON.stringify({ error }));

/** The file `name` of `folder`, when it is a file whose ending TYPES knows, with its type. */
function pageFile(folder: string, name: string): { type: string; body: Buffer } | undefined {
  const type = TYPES[extname(name)];
  if (!type || !FILE.test(name) || name.includes("..")) return undefined;
  const path = join(folder, name);
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return undefined;
  return { type, body: readFileSync(path) };
}

/** index.html of the page, with the token in a <meta name="sous-token"> tag in its head. */
function indexWith(folder: string, token: string): string {
  const html = readFileSync(join(folder, "index.html"), "utf8");
  const tag = `<meta name="sous-token" content="${token}">`;
  return html.includes("</head>") ? html.replace("</head>", `${tag}\n</head>`) : `${tag}\n${html}`;
}

/** The parts of a path, each decoded, or undefined when one has a % that starts no escape. */
function partsOf(path: string): string[] | undefined {
  try {
    return path.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  } catch {
    return undefined;
  }
}

/** The body of a call, as a JSON object, or undefined when it is too long or not an object. An empty body is {}. */
async function bodyOf(request: IncomingMessage): Promise<Body | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > BODY_LIMIT) return undefined;
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as unknown;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Body) : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the request carries a body: a POST always, any other method when it says it has one. */
const hasBody = (request: IncomingMessage) => request.method === "POST" || Number(request.headers["content-length"] ?? 0) > 0 || request.headers["transfer-encoding"] !== undefined;

/** Whether the request carries `authorization: Bearer <token>`. */
function authorized(request: IncomingMessage, token: string): boolean {
  const given = Buffer.from(request.headers.authorization ?? "");
  const wanted = Buffer.from(`Bearer ${token}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/** Listens on 127.0.0.1 at `port`, and gives the port it got, or the error. */
function listen(server: Server, port: number): Promise<number | NodeJS.ErrnoException> {
  return new Promise((done) => {
    const failed = (error: NodeJS.ErrnoException) => done(error);
    server.once("error", failed);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", failed);
      const address = server.address();
      done(typeof address === "object" && address ? address.port : port);
    });
  });
}

/** Writes server.json, readable by the user alone. A rename makes the new file whole at once. */
function writeServerFile(home: HomePaths, data: ServerFile): void {
  const temporary = `${home.server}.${process.pid}`;
  writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, home.server);
}

/** Removes server.json while it holds this process's pid. */
function removeServerFile(home: HomePaths): void {
  try {
    if (existsSync(home.server) && (JSON.parse(readFileSync(home.server, "utf8")) as { pid?: unknown }).pid === process.pid) rmSync(home.server, { force: true });
  } catch {
    // A server.json that does not parse is not this process's.
  }
}

/** The handler of each request. */
function handler(home: HomePaths, options: ServeOptions, token: string, port: () => number) {
  const hosts = () => [`127.0.0.1:${port()}`, `localhost:${port()}`];
  const command = options.command ?? [process.execPath, ...process.execArgv, process.argv[1]!];

  /** A GET of the page: a file of its folder, or index.html with the token for any other path. */
  function page(response: ServerResponse, parts: string[], path: string): void {
    const folder = options.page !== undefined && existsSync(join(options.page, "index.html")) ? options.page : undefined;
    const [first, second, third] = parts;
    if (first === "assets") {
      const found = folder && second !== undefined && third === undefined ? pageFile(join(folder, "assets"), second) : undefined;
      return found ? send(response, 200, found.type, found.body, IMMUTABLE) : send(response, 404, TEXT_TYPE, "There is no such file.");
    }
    const top = folder && first !== undefined && second === undefined ? pageFile(folder, first) : undefined;
    if (top) return send(response, 200, top.type, top.body);
    if (path === "/favicon.ico") return send(response, 204, TEXT_TYPE, "");
    if (!folder) return send(response, 503, TEXT_TYPE, "The page is not built. Run pnpm build.");
    return send(response, 200, "text/html; charset=utf-8", indexWith(folder, token));
  }

  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    if (!hosts().includes(request.headers.host ?? "")) return fail(response, 403, "This server answers only at 127.0.0.1 or localhost.");
    const origin = request.headers.origin;
    if (origin !== undefined && !hosts().some((host) => origin === `http://${host}`)) return fail(response, 403, "Only the page itself may call this server.");
    // A target that starts with / is a path. Read against a base, one that starts with // would name a host instead.
    const target = request.url ?? "/";
    const url = new URL(target.startsWith("/") ? `http://127.0.0.1${target}` : target, "http://127.0.0.1");
    const parts = partsOf(url.pathname);
    if (!parts) return fail(response, 400, "The path has a % that starts no escape.");
    if (parts[0] !== "api") {
      if (request.method !== "GET" && request.method !== "HEAD") return fail(response, 404, "There is no such call.");
      return page(response, parts, url.pathname);
    }
    if (!authorized(request, token)) return fail(response, 401, "This call needs the token of server.json, as authorization: Bearer <token>.");
    if (parts[1] !== "v1") return fail(response, 404, "There is no such call.");
    let body: Body = {};
    if (hasBody(request)) {
      // application/json, with parameters such as charset or none, and no other type such as application/json-patch+json.
      if (!/^application\/json\s*(?:;|$)/i.test(request.headers["content-type"] ?? "")) return fail(response, 415, "A call with a body sends JSON.");
      const read = await bodyOf(request);
      if (!read) return fail(response, 400, "The body is not a JSON object of at most 1 MB.");
      body = read;
    }
    const answered = await answer({ home, command }, { method: request.method ?? "GET", parts: parts.slice(2), query: url.searchParams, body });
    if ("data" in answered) return send(response, answered.status, answered.type, answered.data);
    return send(response, answered.status, JSON_TYPE, JSON.stringify(answered.json));
  };
}

/**
 * The timer: a look now, and again `every` ms after the last one ends, so two never run at once.
 * Each look resumes the runs whose worker died, then sends the notifications. A look that throws
 * prints its line, and the next still runs. The stop it gives clears the timer and waits for a look
 * under way.
 */
function looks(home: HomePaths, every: number): () => Promise<void> {
  const watch = watchRuns(home);
  const say = (what: string, error: unknown) => process.stderr.write(`sous: ${what} failed: ${error instanceof Error ? error.message : String(error)}\n`);
  let stopped = false;
  let next: NodeJS.Timeout | undefined;
  let under: Promise<void> = Promise.resolve();
  const look = () => {
    under = (async () => {
      try {
        await recover(home, new Date(), async (id) => {
          // Only an interrupted run resumes, so a sous stop that lands meanwhile wins.
          await resumeRun(home, id, {}, offersOf(home), true);
        });
      } catch (error) {
        say("Recovery", error);
      }
      try {
        watch.look();
      } catch (error) {
        say("A look for notifications", error);
      }
      if (!stopped) next = setTimeout(look, every);
    })();
  };
  look();
  return async () => {
    stopped = true;
    clearTimeout(next);
    await under;
    clearTimeout(next);
  };
}

/**
 * Starts the server and gives it once it listens. It stops on stop(), on SIGINT or SIGTERM, and when
 * `signal` aborts. A port that something else holds throws a Problem that says so.
 */
export async function serve(options: ServeOptions = {}): Promise<Served> {
  const home = ensureHome(options.home ?? homePaths());
  const older = olderServe(home);
  if (older !== undefined) throw new Problem(older);
  const token = randomBytes(32).toString("base64url");
  let port = options.port ?? readConfig(home).port;
  const handle = handler(home, options, token, () => port);
  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      // A run file read while a worker wrote it, or a run deleted meanwhile. The next read gets it.
      if (!response.headersSent) fail(response, 500, error instanceof Error ? error.message : String(error));
      else response.end();
    });
  });
  const got = await listen(server, port);
  if (typeof got !== "number") {
    if (got.code === "EADDRINUSE") throw new Problem(`Port ${port} is taken. Set \`port\` in ${home.config} or pass --port.`);
    throw got;
  }
  port = got;
  const url = `http://127.0.0.1:${port}`;
  writeServerFile(home, { pid: process.pid, url, token, version: VERSION, startedAt: new Date().toISOString() });
  const halt = looks(home, options.every ?? EVERY);
  let ended: () => void = () => {};
  const closed = new Promise<void>((done) => (ended = done));
  let stopping: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    stopping ??= (async () => {
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      options.signal?.removeEventListener("abort", onSignal);
      removeServerFile(home);
      server.closeAllConnections();
      await Promise.all([new Promise<void>((done) => server.close(() => done())), halt()]);
      ended();
    })();
    return stopping;
  };
  const onSignal = () => void stop();
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  if (options.signal?.aborted) void stop();
  else options.signal?.addEventListener("abort", onSignal, { once: true });
  return { url, port, token, stop, closed };
}
