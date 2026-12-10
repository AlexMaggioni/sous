// The run's MCP endpoint: one HTTP server on 127.0.0.1 that serves the tools handoff and start to
// each member on a path and a token of its own. A member with `helpers: false` gets no start tool,
// and a call to it is refused. Trimmed from the old engine's protocol/endpoint.ts, which the
// switch deleted.
//
// It speaks MCP over HTTP with plain JSON answers: each POST carries one JSON-RPC message and gets
// one JSON body back. Claude Code first sends `server/discover`, and a 400 makes it fall back to
// `initialize`. A wrong token gets 404, never 401 or 403, since Claude Code takes those as a
// server that needs a login. Each answer carries `connection: close`, so a program sends each
// request on a new connection. The server does not keep the process alive.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { VERSION } from "./home.js";
import { replies, type Reply } from "./words.js";

/** The arguments of a handoff call, as the program sent them. */
export interface HandoffArgs {
  to?: unknown;
  message?: unknown;
}

/** The arguments of a start call, as the program sent them, unknown names included. */
export interface StartArgs {
  name?: unknown;
  prompt?: unknown;
  inputs?: unknown;
  [other: string]: unknown;
}

/** What answers a member's tool calls. Without start, the member has no start tool. */
export interface Tools {
  handoff(args: HandoffArgs): Promise<Reply>;
  start?(args: StartArgs): Promise<Reply>;
}

export interface Endpoint {
  /** A member's session on the endpoint: its url and token, which work until close(). */
  session(tools: Tools): { url: string; token: string };
  close(): Promise<void>;
}

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const PATH = /^\/mcp\/([0-9a-f]{32})$/;
const MAX_BODY = 16 * 1024 * 1024;

const HANDOFF_TOOL = {
  name: "handoff",
  description:
    "Hand your work on: the message goes to `to`, a member of your team, the person who started the run, or done to end the run. The text of your turn is not passed on, so put in the message all the receiver needs. Call it once, when your part is done, then end your turn.",
  inputSchema: {
    type: "object",
    properties: {
      to: { type: "string", description: "Who gets the message. Leave it out when you have one route." },
      message: { type: "string", description: "What the receiver needs to do its part." },
    },
    required: ["message"],
    additionalProperties: false,
  },
};

const START_TOOL = {
  name: "start",
  description:
    "Start a helper: a plain session, an agent, a saved workflow, or a workflow file you wrote for this task. It answers at once with the helper's name and run id, and the helper works on its own meanwhile. Its result, its failure and its questions come to you as messages from it. To wait for them, end your turn without a handoff. Your next turn starts when one comes. A handoff to done stops the helpers that still work.",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "A saved workflow, an agent, the path of a workflow file that ends in .md, or a name of your choosing for a plain session." },
      prompt: { type: "string", description: "The helper's task, with all it needs to know and what to send back. A workflow gets it after its brief, and may go without." },
      inputs: { type: "object", additionalProperties: { type: "string" }, description: 'A workflow\'s inputs, such as {"ticket": "TK-142"}.' },
      set: {
        type: "array",
        items: { type: "string" },
        description: "Settings, each as <member>.<key>=<value>, or <key>=<value> for a helper of one member. The keys are model, effort and harness, and harness is claude or codex. sous catalog lists the models and efforts each harness offers.",
      },
      place: {
        type: "string",
        enum: ["worktree", "folder"],
        description: "worktree gives the helper a new git worktree and branch made from your last commit. folder is your own folder. Left out, the helper shares your folder unless its workflow says worktree.",
      },
      why: { type: "string", description: "One line for the person: why this helper, and why this shape." },
    },
    required: ["name"],
    additionalProperties: false,
  },
};

/** The names a start call may give. Programs do not all apply the schema, so sous checks them itself. */
export const START_INPUTS: readonly string[] = Object.keys(START_TOOL.inputSchema.properties);

interface LiveSession {
  token: Buffer;
  tools: Tools;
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
    session(tools) {
      const id = randomBytes(16).toString("hex");
      const token = randomBytes(32).toString("base64url");
      live.set(id, { token: Buffer.from(token), tools });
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
  const p = (typeof params === "object" && params !== null ? params : {}) as Record<string, unknown>;
  switch (method) {
    case "initialize": {
      const asked = typeof p.protocolVersion === "string" && PROTOCOL_VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : PROTOCOL_VERSIONS[0];
      return { result: { protocolVersion: asked, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "sous", version: VERSION } } };
    }
    case "ping":
      return { result: {} };
    case "tools/list":
      return { result: { tools: session.tools.start ? [HANDOFF_TOOL, START_TOOL] : [HANDOFF_TOOL] } };
    case "tools/call": {
      const { handoff, start } = session.tools;
      const args = (typeof p.arguments === "object" && p.arguments !== null ? p.arguments : {}) as HandoffArgs & StartArgs;
      let reply: Reply;
      try {
        if (p.name === HANDOFF_TOOL.name) reply = await handoff(args);
        else if (p.name === START_TOOL.name) reply = start ? await start(args) : replies.noHelpers();
        else reply = { text: `sous has no tool ${String(p.name)}. Its tools are ${start ? "handoff and start" : "handoff alone"}.`, accepted: false };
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
