// The server (design 9.1 and 9.2): the API of api.ts under /api/v1, and the page from the folder
// its caller names, on 127.0.0.1. It writes <home>/server.json, readable by the user alone, with
// its pid, address, token and version, and removes it at a clean stop. A timer resumes the runs
// whose worker died (recovery.ts) and sends the notifications (notify.ts), every 30 seconds. Once it
// listens, it makes the home's dispatcher (dispatch.ts), which reads the queue again and begins the
// queued runs that have a slot, every two seconds. It does not start while a sous serve of an
// older sous runs on the home, and says how to stop that one.
//
// Only the page and the clients that read server.json may call it. It answers only when the Host
// header names 127.0.0.1 or localhost with its port, it refuses an Origin of another site, an API
// call must carry the token, and a call with a body must say it sends JSON, which a form on another
// site cannot send without asking first. These are the checks of sous 0.2.0's packages/cli/src/serve.ts, which
// this file carries, with the token added.
//
// Parts (triggers design 2.1): serve takes factories of parts, and calls each once it listens, before
// it writes server.json. A part answers the calls under /api/v1/<prefix>/ after the checks above. A
// request under /hooks/ skips every check: it goes to each part's hook in turn, with its raw body of
// at most 1 MB, until one answers other than 404. A longer body is read and dropped, and the hooks
// get the request with no body and tooLarge. The parts' timer calls each part's tick every
// second, apart from the 30-second look, and skips a part whose last tick has not returned. The
// server's stop waits 5 seconds at most for a tick under way. A part's answer with a status HTTP has
// no place for becomes a 500. The server knows no part's package: `sous serve` hands it the factories.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join } from "node:path";
import type { DoctorCheck, HookRequest, Part, PartContext, PartFactory } from "@sous-run/sdk";
import { answer, BASE_CALLS, type Body } from "./api.js";
import { resumeRun } from "./control.js";
import { startDispatch, stopDispatch } from "./dispatch.js";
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
  /**
   * The factories of the server's parts, called in order once it listens. A factory that throws, a
   * prefix that names a call of the server and two parts with one prefix stop the start, and the
   * parts made so far stop.
   */
  parts?: PartFactory[];
}

/** A server that listens. */
export interface Served {
  /** Its address, such as http://127.0.0.1:4318, with no slash at the end. */
  url: string;
  port: number;
  token: string;
  /**
   * Stops the server: it closes its connections, waits for a look under way, stops the parts' timer,
   * awaits each part's stop, stops the home's dispatcher in this process and removes server.json.
   * Stopping the server stops no run.
   */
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
/** The ms the server's stop waits for the ticks under way before it stops the parts anyway. */
const TICK_WAIT = 5000;
/** The ms between two ticks of the parts' timer. */
const TICK = 1000;
/** A part's prefix: one word of letters, digits, - and _. */
const PREFIX = /^[A-Za-z0-9][\w-]*$/;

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

/** The raw body of a hook, or undefined when it is longer than BODY_LIMIT. The rest of a longer body is read and dropped, so its sender gets the answer. */
function rawBodyOf(request: IncomingMessage): Promise<Buffer | undefined> {
  return new Promise((done, failed) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      if (size > BODY_LIMIT) return;
      size += chunk.length;
      if (size > BODY_LIMIT) done(undefined);
      else chunks.push(chunk);
    });
    request.on("end", () => done(size > BODY_LIMIT ? undefined : Buffer.concat(chunks)));
    request.on("error", failed);
  });
}

/** The headers of a request, by their lower-case names. A header sent more than once has its values joined with ", ". */
const headersOf = (request: IncomingMessage): Record<string, string> =>
  Object.fromEntries(Object.entries(request.headers).flatMap(([name, value]) => (value === undefined ? [] : [[name.toLowerCase(), Array.isArray(value) ? value.join(", ") : value]])));

/** Prints a line on stderr for something of the server that failed and that no request answers. */
function say(what: string, error: unknown): void {
  process.stderr.write(`sous: ${what} failed: ${error instanceof Error ? error.message : String(error)}\n`);
}

/**
 * Sends a part's answer, or a 500 with a sentence when its status is not a whole number from 100 to
 * 599, which HTTP has no place for. The part's mistake then goes to stderr only.
 */
function sendPart(response: ServerResponse, part: Part, what: string, got: { status: number; json: unknown }): void {
  if (Number.isInteger(got.status) && got.status >= 100 && got.status <= 599) return send(response, got.status, JSON_TYPE, JSON.stringify(got.json));
  say(`The ${what} of the part ${part.prefix}`, new Error(`it answered the status ${got.status}, and a status is a whole number from 100 to 599`));
  fail(response, 500, `The part ${part.prefix} gave an answer the server cannot send.`);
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

/** The checks of the parts that have checks, in their order. A part whose checks throw gives one failed check with its prefix. */
async function partChecks(parts: Part[]): Promise<DoctorCheck[]> {
  const each = await Promise.all(
    parts.map(async (part): Promise<DoctorCheck[]> => {
      if (!part.checks) return [];
      try {
        return await part.checks();
      } catch (error) {
        return [{ name: part.prefix, state: "failed", text: `The checks of the part ${part.prefix} failed: ${error instanceof Error ? error.message : String(error)}` }];
      }
    }),
  );
  return each.flat();
}

/**
 * A request under /hooks/: the path after /hooks/ goes to each part that has a hook, in order,
 * until one answers other than 404. It needs no Host, no Origin and no token, and takes any method.
 * A body over 1 MB goes to the hooks as no body and tooLarge, and the server answers what the part
 * that takes it answers. When no part takes a hook, the server answers its own 404, whatever the
 * parts' 404 said. A part that throws answers 500, and its error goes to stderr only, since anyone
 * may send a hook.
 */
async function hookRequest(request: IncomingMessage, response: ServerResponse, url: URL, parts: Part[]): Promise<void> {
  const path = partsOf(url.pathname.slice("/hooks/".length));
  if (!path) return fail(response, 400, "The path has a % that starts no escape.");
  const body = await rawBodyOf(request);
  const sent = { method: request.method ?? "GET", path, query: url.searchParams, headers: headersOf(request) };
  const call: HookRequest = body ? { ...sent, body } : { ...sent, body: undefined, tooLarge: true };
  for (const part of parts) {
    if (!part.hook) continue;
    let got: { status: number; json: unknown };
    try {
      got = await part.hook(call);
    } catch (error) {
      say(`The hook of the part ${part.prefix}`, error);
      return fail(response, 500, "The server could not take this hook.");
    }
    if (got.status !== 404) return sendPart(response, part, "hook", got);
  }
  return fail(response, 404, "No part takes this hook.");
}

/** The handler of each request. `parts` are the server's parts, which it makes once it listens. */
function handler(home: HomePaths, options: ServeOptions, token: string, port: () => number, parts: Part[]) {
  const hosts = () => [`127.0.0.1:${port()}`, `localhost:${port()}`];
  const command = options.command ?? [process.execPath, ...process.execArgv, process.argv[1]!];
  const context = { home, command, checks: () => partChecks(parts) };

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
    // A target that starts with / is a path. Read against a base, one that starts with // would name a host instead.
    const target = request.url ?? "/";
    const url = new URL(target.startsWith("/") ? `http://127.0.0.1${target}` : target, "http://127.0.0.1");
    if (url.pathname.startsWith("/hooks/")) return hookRequest(request, response, url, parts);
    if (!hosts().includes(request.headers.host ?? "")) return fail(response, 403, "This server answers only at 127.0.0.1 or localhost.");
    const origin = request.headers.origin;
    if (origin !== undefined && !hosts().some((host) => origin === `http://${host}`)) return fail(response, 403, "Only the page itself may call this server.");
    const path = partsOf(url.pathname);
    if (!path) return fail(response, 400, "The path has a % that starts no escape.");
    if (path[0] !== "api") {
      if (request.method !== "GET" && request.method !== "HEAD") return fail(response, 404, "There is no such call.");
      return page(response, path, url.pathname);
    }
    if (!authorized(request, token)) return fail(response, 401, "This call needs the token of server.json, as authorization: Bearer <token>.");
    if (path[1] !== "v1") return fail(response, 404, "There is no such call.");
    let body: Body = {};
    if (hasBody(request)) {
      // application/json, with parameters such as charset or none, and no other type such as application/json-patch+json.
      if (!/^application\/json\s*(?:;|$)/i.test(request.headers["content-type"] ?? "")) return fail(response, 415, "A call with a body sends JSON.");
      const read = await bodyOf(request);
      if (!read) return fail(response, 400, "The body is not a JSON object of at most 1 MB.");
      body = read;
    }
    const method = request.method ?? "GET";
    const part = parts.find((one) => one.prefix === path[2]);
    if (part) {
      const got = await part.answer({ method, parts: path.slice(3), query: url.searchParams, body });
      return sendPart(response, part, "call", got);
    }
    const answered = await answer(context, { method, parts: path.slice(2), query: url.searchParams, body });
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
 * The parts' timer: every TICK ms, a tick of each part that has one and whose last tick returned. A
 * tick that throws prints its line, and the next one runs. The stop it gives clears the timer and
 * waits for the ticks under way, for TICK_WAIT ms at most, then prints the parts whose tick held it.
 */
function ticks(parts: Part[]): () => Promise<void> {
  const under = new Map<Part, Promise<void>>();
  const timer = setInterval(() => {
    for (const part of parts) {
      if (!part.tick || under.has(part)) continue;
      // The tick starts on the next turn, so a tick that throws at once still leaves `under` after its entry is set.
      const running = Promise.resolve()
        .then(() => part.tick!())
        .catch((error: unknown) => say(`The tick of the part ${part.prefix}`, error))
        .finally(() => under.delete(part));
      under.set(part, running);
    }
  }, TICK);
  return async () => {
    clearInterval(timer);
    let wait: NodeJS.Timeout | undefined;
    const late = new Promise<"late">((done) => (wait = setTimeout(() => done("late"), TICK_WAIT)));
    const ended = await Promise.race([Promise.all(under.values()), late]);
    clearTimeout(wait);
    if (ended !== "late") return;
    for (const part of under.keys()) say(`The tick of the part ${part.prefix}`, new Error(`it did not return within ${TICK_WAIT / 1000} seconds, and the server stops without it`));
  };
}

/** Stops each part and waits for all of them. A stop that throws prints its line. */
async function stopParts(parts: Part[]): Promise<void> {
  const stopped = await Promise.allSettled(parts.map((part) => part.stop()));
  stopped.forEach((result, i) => {
    if (result.status === "rejected") say(`The stop of the part ${parts[i]!.prefix}`, result.reason);
  });
}

/**
 * Makes the parts, in order. A factory that throws, a prefix that is not one word or that names a
 * call of the server, and a prefix a part before already has, stop each part made so far and throw.
 */
async function makeParts(factories: PartFactory[], context: PartContext): Promise<Part[]> {
  const made: Part[] = [];
  try {
    for (const factory of factories) {
      const part = await factory(context);
      made.push(part);
      const { prefix } = part;
      if (!PREFIX.test(prefix)) throw new Problem(`A part's prefix must be one word of letters, digits, - and _, not "${prefix}".`);
      if (BASE_CALLS.has(prefix)) throw new Problem(`A part's prefix may not be ${prefix}, which names a call of the server.`);
      if (made.some((other) => other !== part && other.prefix === prefix)) throw new Problem(`Two parts have the prefix ${prefix}.`);
    }
  } catch (error) {
    await stopParts(made);
    throw error;
  }
  return made;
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
  const parts: Part[] = [];
  const handle = handler(home, options, token, () => port, parts);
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
  try {
    parts.push(...(await makeParts(options.parts ?? [], { url, token, home: home.home })));
  } catch (error) {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    throw error;
  }
  writeServerFile(home, { pid: process.pid, url, token, version: VERSION, startedAt: new Date().toISOString() });
  startDispatch(home);
  const halt = looks(home, options.every ?? EVERY);
  const haltTicks = ticks(parts);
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
      const partsStop = async () => {
        await haltTicks();
        await stopParts(parts);
      };
      await Promise.all([new Promise<void>((done) => server.close(() => done())), halt(), partsStop()]);
      stopDispatch(home);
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
