// The run's MCP endpoint: one HTTP server on 127.0.0.1 that serves each session's tools on a path
// and a token of its own. The worker opens it, and the steps module reaches it only through
// StepEndpoint in calls.ts.
//
// It speaks MCP over HTTP with plain JSON answers: each POST carries one JSON-RPC message and gets
// one JSON body back, never an event stream. Claude Code first sends `server/discover`, and a 400
// makes it fall back to `initialize`. A wrong token gets 404 with a reason, never 401 or 403,
// since Claude Code takes those as a server that needs a login and stops using it for a while.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { Check, Errors } from "typebox/value";
import type { CallIds, CallReply, EndpointSession, RefusalCode, SessionRef, SessionTools, StepEndpoint, ToolName } from "./calls.js";
import { listedTools, reachLine, systemWords, TOOL_DEFINITIONS, WORDS } from "./words.js";

/** The run's endpoint, open until close(). */
export interface Endpoint extends StepEndpoint {
  /** The server, listening on 127.0.0.1 on a port the system picked. */
  readonly server: Server;
  /** Stops the server and every session's connections. Each token is dead from then on. */
  close(): Promise<void>;
}

const VERSION = (createRequire(import.meta.url)("../../package.json") as { version: string }).version;

/** The MCP versions sous answers, newest first. `initialize` echoes the asked one when it is here. */
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

/** A session's path. The query is ignored, so a token there is never read. */
const PATH = /^\/mcp\/([0-9a-f]{32})$/;

/** The largest body sous reads. A report's result can be large, so the limit is generous. */
const MAX_BODY = 16 * 1024 * 1024;

const NOT_FOUND = {
  path: "No session of this run has this path.",
  closed: "This session has closed, so its token is dead.",
  token: "The token does not match this session's path.",
};

interface LiveSession {
  token: Buffer;
  tools: SessionTools;
  listed: ToolName[];
}

type Message = { jsonrpc: "2.0"; id?: string | number | null; method?: string; params?: unknown };

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Opens the run's endpoint on 127.0.0.1, on a port the system picks.
 *
 * - `session()` gives a session a path and a token of its own, and the system words for the tools
 *   it lists. A token works only on its own path, and only until the session closes. With a token
 *   given, it uses that one, and throws when the token is empty or another live session holds it.
 * - The server answers `initialize`, `tools/list` (report always, then say and start when the
 *   session lists them), `tools/call`, `ping` and `sous/turnReported`, which it never lists.
 * - It refuses an unknown tool, a tool the session does not list and arguments that do not fit
 *   the tool's input schema by itself, tells the session's onRefused, and hands every other call
 *   to the session's onCall with the toolUseId or the Codex ids it came with. Each of its own
 *   refusals ends with the labels the session may reach.
 * - The server does not keep the process alive.
 */
export async function openEndpoint(): Promise<Endpoint> {
  const live = new Map<string, LiveSession>();
  const closed = new Set<string>();
  const server = createServer((req, res) => {
    serve(req, res).catch((error: unknown) => {
      const { status, code, message } = error instanceof HttpError ? error : new HttpError(500, -32603, String(error));
      send(res, status, { jsonrpc: "2.0", id: null, error: { code, message } });
    });
  });

  async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const session = authorize(req);
    if (req.method !== "POST") {
      res.setHeader("allow", "POST");
      throw new HttpError(405, -32000, "This endpoint takes only POST.");
    }
    const message = parse(await readBody(req));
    if (message.id === undefined || message.method === undefined) {
      // A notification, or a response to a request sous never sends.
      res.writeHead(202).end();
      return;
    }
    if (message.method === "server/discover") throw new HttpError(400, -32601, "sous does not answer server/discover. Send initialize.");
    send(res, 200, { jsonrpc: "2.0", id: message.id, ...(await answer(session, message.method, message.params)) });
  }

  function authorize(req: IncomingMessage): LiveSession {
    const id = PATH.exec(new URL(req.url ?? "/", "http://127.0.0.1").pathname)?.[1];
    const session = id === undefined ? undefined : live.get(id);
    if (session === undefined) throw new HttpError(404, -32001, id !== undefined && closed.has(id) ? NOT_FOUND.closed : NOT_FOUND.path);
    const given = Buffer.from(/^bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1] ?? "");
    if (given.length !== session.token.length || !timingSafeEqual(given, session.token)) throw new HttpError(404, -32001, NOT_FOUND.token);
    return session;
  }

  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
  });
  server.unref();

  return {
    server,
    session(_ref: SessionRef, tools: SessionTools, given?: string): EndpointSession {
      if (given !== undefined && !/^\S+$/.test(given)) throw new Error("A session's token must be a run of characters with no space in it.");
      if (given !== undefined && [...live.values()].some((session) => session.token.equals(Buffer.from(given)))) {
        throw new Error("Another live session of this run holds that token.");
      }
      const id = randomBytes(16).toString("hex");
      const token = given ?? randomBytes(32).toString("base64url");
      live.set(id, { token: Buffer.from(token), tools, listed: listedTools(tools.tools) });
      return {
        url: `http://127.0.0.1:${port}/mcp/${id}`,
        token,
        instructions: systemWords(tools.tools),
        close() {
          if (live.delete(id)) closed.add(id);
        },
      };
    },
    close() {
      live.clear();
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * A StepEndpoint to hand on before the endpoint opens. `open()` opens it with `opener` and
 * `close()` closes what opened. session() throws until `open()` has finished. The worker hands it to
 * the steps, then opens it inside the try whose `finally` closes it, so no throw leaves a server.
 */
export function laterEndpoint(opener: () => Promise<Endpoint>): StepEndpoint & { open(): Promise<void>; close(): Promise<void> } {
  let endpoint: Endpoint | undefined;
  return {
    session(ref, tools, token) {
      if (endpoint === undefined) throw new Error("The run's endpoint is not open yet.");
      return endpoint.session(ref, tools, token);
    },
    async open() {
      endpoint = await opener();
    },
    async close() {
      await endpoint?.close();
    },
  };
}

/** The result or error of one JSON-RPC request. */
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
      return { result: { tools: TOOL_DEFINITIONS.filter((tool) => session.listed.includes(tool.name)) } };
    case "tools/call":
      try {
        return { result: toolResult(await callTool(session, p)) };
      } catch (error) {
        return { error: { code: -32603, message: error instanceof Error ? error.message : String(error) } };
      }
    case "sous/turnReported":
      if (typeof p.turnId !== "string") return { error: { code: -32602, message: "sous/turnReported needs a turnId." } };
      return { result: { reported: Boolean(session.tools.reported?.(p.turnId)) } };
    default:
      return { error: { code: -32601, message: `sous has no method ${method}.` } };
  }
}

/** Refuses what the endpoint can refuse by itself, and hands every other call to the session. */
async function callTool(session: LiveSession, params: Record<string, unknown>): Promise<CallReply> {
  const name = typeof params.name === "string" ? params.name : "";
  const args = params.arguments ?? {};
  const ids = idsOf(params._meta);
  const refuse = (code: RefusalCode, detail?: string): CallReply => {
    const text = [WORDS.refusals[code], detail, reachLine(session.tools.reach)].filter(Boolean).join(" ");
    const reply = { accepted: false as const, code, text };
    session.tools.onRefused?.({ tool: name, args, reply, ...ids });
    return reply;
  };
  const definition = TOOL_DEFINITIONS.find((tool) => tool.name === name);
  if (definition === undefined) return refuse("unknown_tool");
  if (!session.listed.includes(definition.name)) return refuse("outside_grant");
  if (!Check(definition.inputSchema, args)) return refuse("bad_arguments", misfit(definition.inputSchema, args));
  return session.tools.onCall({ tool: definition.name, args, ...ids } as Parameters<SessionTools["onCall"]>[0]);
}

/** What did not fit the tool's input schema, in a sentence that names the argument or the values. */
function misfit(schema: object, args: unknown): string {
  const [first] = Errors(schema, args);
  const params = (first?.params ?? {}) as { additionalProperties?: string[]; allowedValues?: unknown[]; requiredProperties?: string[] };
  const where = first?.instancePath ? first.instancePath.slice(1).replaceAll("/", ".") : "The arguments";
  if (params.additionalProperties) return `The tool does not take ${joined(params.additionalProperties, "or")}.`;
  if (params.requiredProperties) return `The tool needs ${joined(params.requiredProperties, "and")}.`;
  if (params.allowedValues) return `${where} must be ${joined(params.allowedValues.map((value) => JSON.stringify(value)), "or")}.`;
  return `${where} ${first?.message ?? "do not fit"}.`;
}

/** "A", "A or B", "A, B or C", with `word` before the last. */
function joined(items: readonly string[], word: string): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1)}`;
}

/** An MCP tool result: the reply's text, marked as the tool's error when sous refused the call. */
function toolResult(reply: CallReply): unknown {
  return { content: [{ type: "text", text: reply.text }], ...(reply.accepted ? {} : { isError: true }) };
}

/**
 * The ids a call came with. Claude Code puts the tool use id in `_meta["claudecode/toolUseId"]`.
 * Codex puts the call id in `_meta.callId`, the thread id in `_meta.threadId`, and its turn
 * metadata in `_meta["x-codex-turn-metadata"]`, with the thread id again as thread_id, the turn id
 * as turn_id and, on a subagent's call, the parent's thread as parent_thread_id. `_meta.threadId`
 * wins when both are there. `id` is the tool use id, else the call id.
 */
function idsOf(meta: unknown): CallIds {
  const record = (typeof meta === "object" && meta !== null ? meta : {}) as Record<string, unknown>;
  const codex = record["x-codex-turn-metadata"];
  const turn = (typeof codex === "object" && codex !== null ? codex : {}) as Record<string, unknown>;
  const ids: CallIds = {};
  const toolUseId = record["claudecode/toolUseId"];
  const threadId = typeof record.threadId === "string" ? record.threadId : turn.thread_id;
  if (typeof toolUseId === "string") ids.toolUseId = toolUseId;
  if (typeof record.callId === "string") ids.callId = record.callId;
  if (typeof threadId === "string") ids.threadId = threadId;
  if (typeof turn.parent_thread_id === "string") ids.parentThreadId = turn.parent_thread_id;
  if (typeof turn.turn_id === "string") ids.turnId = turn.turn_id;
  const id = ids.toolUseId ?? ids.callId;
  if (id !== undefined) ids.id = id;
  return ids;
}

/** Reads the whole body, up to MAX_BODY. */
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

/** One JSON-RPC message, or a 400. A batch is not one message. */
function parse(body: string): Message {
  let message: unknown;
  try {
    message = JSON.parse(body);
  } catch {
    throw new HttpError(400, -32700, "The body is not JSON.");
  }
  if (typeof message !== "object" || message === null || Array.isArray(message) || (message as Message).jsonrpc !== "2.0") {
    throw new HttpError(400, -32600, "The body is not one JSON-RPC 2.0 message.");
  }
  return message as Message;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}
