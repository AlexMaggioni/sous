// sous2 serve: the page on 127.0.0.1. Each read of a page reads the run files again, so the page
// sees what the workers and the commands wrote, and its script reads it again each second. A
// button or the box posts JSON, and the server does what the command of the same name does.
//
// Only the page itself may call the server: it answers only when the Host header names 127.0.0.1
// or localhost with its port, a post must say it sends JSON, which a form on another site cannot
// send without asking first, and an Origin, when the browser sends one, must be the page's own.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { HomePaths } from "./home.js";
import { homePage, missingPage, runPage, transcriptPage } from "./page.js";
import { readRecord, runPaths } from "./store.js";

/** What a button or the box asks for, as the command of the same name. */
export type PageAction = { act: "tell"; run: string; member?: string; text: string } | { act: "approve"; run: string; member?: string } | { act: "stop" | "resume"; run: string };

/** What the command printed, and its exit code. */
export interface Answer {
  code: number;
  out: string;
  err: string;
}

/** The port sous2 serve takes when --port does not name one. When it is in use, the next free one up to 20 ports later. */
const PORT = 4318;
const TRIES = 20;
const BODY_LIMIT = 1024 * 1024;
/** A run id or a member's name in an address. */
const NAME = /^\w[\w.-]*$/;

const ASSETS: Record<string, { file: string; type: string }> = {
  "/page.css": { file: "page.css", type: "text/css; charset=utf-8" },
  "/page.js": { file: "page.js", type: "text/javascript; charset=utf-8" },
};

const HEADERS = {
  "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

function reply(response: ServerResponse, status: number, type: string, body: string): void {
  response.writeHead(status, { ...HEADERS, "content-type": type });
  response.end(body);
}

const json = (response: ServerResponse, status: number, answer: Answer) => reply(response, status, "application/json; charset=utf-8", JSON.stringify(answer));
const refuse = (response: ServerResponse, status: number, err: string) => json(response, status, { code: 2, out: "", err });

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

/** The action a post asks for, or the reason it is wrong. */
function actionOf(act: string, run: string, body: Record<string, unknown>): PageAction | string {
  const member = body.member;
  if (member !== undefined && member !== "" && (typeof member !== "string" || !NAME.test(member))) return "The member is not a member's name.";
  const named = typeof member === "string" && member !== "" ? { member } : {};
  if (act === "tell") {
    if (typeof body.text !== "string" || !body.text.trim()) return "The message is empty.";
    return { act, run, ...named, text: body.text.trim() };
  }
  if (act === "approve") return { act, run, ...named };
  return { act: act as "stop" | "resume", run };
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

/** The parts of a path, each decoded, or undefined when one has a % that starts no escape. */
function partsOf(path: string): string[] | undefined {
  try {
    return path.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  } catch {
    return undefined;
  }
}

/**
 * Serves the page for the home until Ctrl-C or a stop signal, and gives the exit code. perform
 * does what a button or the box asks, as the commands do.
 */
export async function serve(home: Pick<HomePaths, "runs">, options: { port?: number; open: boolean }, perform: (action: PageAction) => Promise<Answer>, io: { out(text: string): void; err(text: string): void }): Promise<number> {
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
      const [runs, id, act, ...rest] = parts;
      if (runs !== "runs" || !id || !NAME.test(id) || !["tell", "approve", "stop", "resume"].includes(act ?? "") || rest.length) return refuse(response, 404, "There is no such action.");
      if (!readRecord(runPaths(home, id))) return refuse(response, 404, `There is no run ${id}.`);
      const body = await bodyOf(request);
      if (!body) return refuse(response, 400, "The body is not a JSON object of at most 1 MB.");
      const action = actionOf(act!, id, body);
      if (typeof action === "string") return refuse(response, 400, action);
      const answer = await perform(action);
      return json(response, statusOf(answer.code), answer);
    }
    if (request.method !== "GET" && request.method !== "HEAD") return reply(response, 405, "text/plain; charset=utf-8", "The page only reads and posts.");
    const asset = ASSETS[path];
    if (asset) return reply(response, 200, asset.type, readFileSync(new URL(`../page/${asset.file}`, import.meta.url), "utf8"));
    if (path === "/favicon.ico") return reply(response, 204, "text/plain", "");
    const html = "text/html; charset=utf-8";
    if (parts.length === 0) return reply(response, 200, html, homePage(home));
    const [runs, id, members, member, ...rest] = parts;
    if (runs === "runs" && id && NAME.test(id) && members === undefined) {
      const page = runPage(home, id);
      return page ? reply(response, 200, html, page) : reply(response, 404, html, missingPage(`There is no run ${id}.`));
    }
    if (runs === "runs" && id && NAME.test(id) && members === "members" && member && NAME.test(member) && rest.length === 0) {
      const page = transcriptPage(home, id, member);
      return page ? reply(response, 200, html, page) : reply(response, 404, html, missingPage(`Run ${id} has no member ${member}.`));
    }
    return reply(response, 404, html, missingPage("There is no such page."));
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
      io.err(`sous2: ${got.code === "EADDRINUSE" ? `Port ${port} is in use. Name another with --port.` : got.message}`);
      return 1;
    }
    port++;
  }
  const url = `http://127.0.0.1:${port}/`;
  io.out(`Serving the page at ${url}`);
  io.out("Ctrl-C stops it.");
  if (options.open) openBrowser(url);
  return new Promise((resolve) => {
    const stop = () => {
      server.closeAllConnections();
      server.close(() => resolve(0));
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}
