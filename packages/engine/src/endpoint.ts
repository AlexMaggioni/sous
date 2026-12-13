// The worker's MCP endpoint (design 5.5): one HTTP server on 127.0.0.1 that serves the tools of the
// server sous to each session on a path and a token of its own. Every session gets the same tool
// list, and the worker answers each call by the session it came on.
//
// It speaks MCP over HTTP with plain JSON answers: each POST carries one JSON-RPC message and gets
// one JSON body back. Claude Code first sends `server/discover`, and a 400 makes it fall back to
// `initialize`. A wrong token gets 404, never 401 or 403, since Claude Code takes those as a
// server that needs a login. Each answer carries `connection: close`, so a program sends each
// request on a new connection. The server does not keep the process alive.
//
// Carried from sous 0.2.0's packages/cli/src/endpoint.ts.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { VERSION } from "./home.js";
import { TOOLS } from "./tools.js";
import { replies, type Reply } from "./words.js";

/** What answers a session's tool calls: the tool's name, its arguments and the call's _meta. */
export type Answer = (tool: string, args: Record<string, unknown>, meta: Record<string, unknown>) => Promise<Reply>;

export interface Endpoint {
  /** A session's place on the endpoint: its url and token, which work until close(). */
  session(answer: Answer): { url: string; token: string };
  close(): Promise<void>;
}

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const PATH = /^\/mcp\/([0-9a-f]{32})$/;
const MAX_BODY = 16 * 1024 * 1024;
const NAMES = new Set(TOOLS.map((tool) => tool.name));

interface LiveSession {
  token: Buffer;
  answer: Answer;
}

type JsonRpc = { jsonrpc: "2.0"; id?: string | number | null; method?: string; params?: unknown };

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** Opens the endpoint on 127.0.0.1, on a port the system picks. */
export async function openEndpoint(): Promise<Endpoint> {
  const live = new Map<string, LiveSession>();
  const server: Server = createServer((req, res) => {
    res.setHeader("connection", "close");
    serve(req, res).catch((error: unknown) => {
      const { status, code, message } = error instanceof HttpError ? error : new HttpError(500, -32603, String(error));
      send(res, status, { jsonrpc: "2.0", id: null, error: { code, message } });
    });
  });

  async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const id = PATH.exec(new URL(req.url ?? "/", "http://127.0.0.1").pathname)?.[1];
    const session = id === undefined ? undefined : live.get(id);
    if (session === undefined) throw new HttpError(404, -32001, "No session of this run has this path.");
    const given = Buffer.from(/^bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1] ?? "");
    if (given.length !== session.token.length || !timingSafeEqual(given, session.token)) throw new HttpError(404, -32001, "The token does not match this session's path.");
    if (req.method !== "POST") {
      res.setHeader("allow", "POST");
      throw new HttpError(405, -32000, "This endpoint takes only POST.");
    }
    const message = parse(await readBody(req));
    if (message.id === undefined || message.method === undefined) {
      res.writeHead(202).end();
      return;
    }
    if (message.method === "server/discover") throw new HttpError(400, -32601, "sous does not answer server/discover. Send initialize.");
    send(res, 200, { jsonrpc: "2.0", id: message.id, ...(await answer(session, message.method, message.params)) });
  }

  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
  });
  server.unref();

  return {
    session(answer) {
      const id = randomBytes(16).toString("hex");
      const token = randomBytes(32).toString("base64url");
      live.set(id, { token: Buffer.from(token), answer });
      return { url: `http://127.0.0.1:${port}/mcp/${id}`, token };
    },
    close() {
      live.clear();
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function answer(session: LiveSession, method: string, params: unknown): Promise<{ result: unknown } | { error: { code: number; message: string } }> {
  const p = record(params);
  switch (method) {
    case "initialize": {
      const asked = typeof p.protocolVersion === "string" && PROTOCOL_VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : PROTOCOL_VERSIONS[0];
      return { result: { protocolVersion: asked, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "sous", version: VERSION } } };
    }
    case "ping":
      return { result: {} };
    case "tools/list":
      return { result: { tools: TOOLS } };
    case "tools/call": {
      const name = String(p.name);
      let reply: Reply;
      try {
        reply = NAMES.has(name) ? await session.answer(name, record(p.arguments), record(p._meta)) : replies.noTool(name);
      } catch (error) {
        return { error: { code: -32603, message: error instanceof Error ? error.message : String(error) } };
      }
      return { result: { content: [{ type: "text", text: reply.text }], ...(reply.accepted ? {} : { isError: true }) } };
    }
    default:
      return { error: { code: -32601, message: `sous has no method ${method}.` } };
  }
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, -32600, "The body is larger than sous reads.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parse(body: string): JsonRpc {
  let message: unknown;
  try {
    message = JSON.parse(body);
  } catch {
    throw new HttpError(400, -32700, "The body is not JSON.");
  }
  if (typeof message !== "object" || message === null || Array.isArray(message) || (message as JsonRpc).jsonrpc !== "2.0") {
    throw new HttpError(400, -32600, "The body is not one JSON-RPC 2.0 message.");
  }
  return message as JsonRpc;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}
