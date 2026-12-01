// A test MCP server that stands in for sous's endpoint: one session on 127.0.0.1, on a path and a
// bearer token of its own, that records every request and answers each call. It answers the way
// the engine's endpoint (packages/engine/src/protocol/endpoint.ts) does, so a test of an adapter
// meets what the real endpoint sends:
//
// - a wrong path, a wrong token, or a token after endSession() gets 404 with a reason, never 401
//   or 403;
// - `server/discover` gets 400, a notification 202, and a GET 405 with `allow: POST`;
// - each POST gets one JSON body, never an event stream;
// - `initialize`, `ping`, `tools/list` (the listed tools, report first) and `tools/call` work, and
//   so does `sous/turnReported { turnId }`, which tools/list never shows. It answers whether the
//   turn has an accepted report call, read from the Codex turn id each call carries.
//
// A call's reply comes from `answer(call)`, which gives { text, isError }. By default every call is
// accepted with the text "sous took this <tool> call.", and a call to a tool the session does not
// list is refused. It is plain node with no types, and TypeScript refuses a typed import of an
// untyped file, so a TypeScript test imports it by its URL and casts what it gets:
//
//   const { sousServer } = (await import(new URL("./helpers/mcp-server.mjs", import.meta.url).href)) as { sousServer: ... };

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

const TOOLS = {
  report: {
    name: "report",
    description: "Tell sous how the task stands.",
    inputSchema: {
      type: "object",
      properties: { status: { enum: ["done", "working", "question"] }, result: {}, message: { type: "string" } },
      required: ["status"],
    },
  },
  say: {
    name: "say",
    description: "Send a message to another agent.",
    inputSchema: { type: "object", properties: { to: {}, text: { type: "string" } }, required: ["to", "text"] },
  },
  start: {
    name: "start",
    description: "Start a helper agent.",
    inputSchema: { type: "object", properties: { name: { type: "string" }, prompt: { type: "string" }, model: { type: "string" } }, required: ["name", "prompt"] },
  },
};

/**
 * Opens the server. Options:
 * - tools: the tools the session lists, from report, say and start. Default ["report"].
 * - token: the session's token. Default a random one.
 * - answer(call): the reply to a call of a listed tool, as { text, isError }. call is an entry of
 *   `calls` without its reply.
 *
 * Returns { url, token, requests, calls, endSession(), close() }:
 * - requests: every HTTP request, as { http, method, id, params, auth, status }. http is the HTTP
 *   method, method the JSON-RPC one, status the HTTP status sent back.
 * - calls: every tools/call that passed the token, as { tool, args, meta, auth, toolUseId,
 *   threadId, turnId, reply }. toolUseId is Claude Code's `_meta["claudecode/toolUseId"]`;
 *   threadId and turnId are Codex's, from `_meta.threadId` or the turn metadata.
 * - endSession(): the token is dead from then on, as when the session's program closes.
 */
export async function sousServer({ tools = ["report"], token = randomBytes(24).toString("base64url"), answer } = {}) {
  const path = `/mcp/${randomBytes(16).toString("hex")}`;
  const requests = [];
  const calls = [];
  let ended = false;

  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += String(chunk)));
    req.on("end", () => {
      let message = {};
      try {
        message = body ? JSON.parse(body) : {};
      } catch {
        message = {};
      }
      const entry = { http: req.method, method: message.method, id: message.id, params: message.params, auth: req.headers.authorization };
      requests.push(entry);
      const send = (status, payload, headers = {}) => {
        entry.status = status;
        if (payload === undefined) res.writeHead(status, headers).end();
        else res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(payload));
      };
      const error = (status, code, text, headers) => send(status, { jsonrpc: "2.0", id: message.id ?? null, error: { code, message: text } }, headers);
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== path) return error(404, -32001, "No session of this run has this path.");
      if (ended) return error(404, -32001, "This session has closed, so its token is dead.");
      if (req.headers.authorization !== `Bearer ${token}`) return error(404, -32001, "The token does not match this session's path.");
      if (req.method !== "POST") return error(405, -32000, "This endpoint takes only POST.", { allow: "POST" });
      if (message.id === undefined || message.method === undefined) return send(202);
      if (message.method === "server/discover") return error(400, -32601, "sous does not answer server/discover. Send initialize.");
      const result = (value) => send(200, { jsonrpc: "2.0", id: message.id, result: value });
      const params = message.params ?? {};
      switch (message.method) {
        case "initialize":
          return result({ protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-11-25", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "sous", version: "0.0.0-test" } });
        case "ping":
          return result({});
        case "tools/list":
          return result({ tools: Object.values(TOOLS).filter((tool) => tool.name === "report" || tools.includes(tool.name)) });
        case "tools/call": {
          const call = { tool: params.name, args: params.arguments ?? {}, meta: params._meta, auth: req.headers.authorization, ...idsOf(params._meta) };
          const listed = call.tool === "report" || tools.includes(call.tool);
          const reply = !listed ? { text: `sous refused this call because the session does not list ${call.tool}.`, isError: true } : answer ? answer(call) : { text: `sous took this ${call.tool} call.`, isError: false };
          calls.push({ ...call, reply });
          return result({ content: [{ type: "text", text: reply.text }], ...(reply.isError ? { isError: true } : {}) });
        }
        case "sous/turnReported":
          if (typeof params.turnId !== "string") return send(200, { jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "sous/turnReported needs a turnId." } });
          return result({ reported: calls.some((call) => call.tool === "report" && call.turnId === params.turnId && !call.reply.isError) });
        default:
          return send(200, { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `sous has no method ${message.method}.` } });
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}${path}`,
    token,
    requests,
    calls,
    endSession() {
      ended = true;
    },
    close() {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

/** The ids a call carries: Claude Code's tool use id, and Codex's thread and turn ids. */
function idsOf(meta) {
  const record = meta && typeof meta === "object" ? meta : {};
  const turn = record["x-codex-turn-metadata"] && typeof record["x-codex-turn-metadata"] === "object" ? record["x-codex-turn-metadata"] : {};
  const ids = {};
  if (typeof record["claudecode/toolUseId"] === "string") ids.toolUseId = record["claudecode/toolUseId"];
  const threadId = typeof record.threadId === "string" ? record.threadId : turn.thread_id;
  if (typeof threadId === "string") ids.threadId = threadId;
  if (typeof turn.turn_id === "string") ids.turnId = turn.turn_id;
  return ids;
}
