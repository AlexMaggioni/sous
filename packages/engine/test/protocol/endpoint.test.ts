// The run's MCP endpoint, through node's fetch against the real server: one path and token per
// session on 127.0.0.1, the answers the programs need, and the calls it refuses by itself.

import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { describe, it } from "node:test";
import type { CallReply, EndpointRefusal, EndpointSession, SessionRef, SessionTools, ToolCall } from "../../src/protocol/calls.js";
import { openEndpoint, type Endpoint } from "../../src/protocol/endpoint.js";
import { TOOL_DEFINITIONS, WORDS } from "../../src/protocol/words.js";

const REF: SessionRef = { scope: "run-1", key: "agent", label: "writer" };
const RECORDED: CallReply = { accepted: true, text: "Recorded." };

async function withEndpoint(body: (endpoint: Endpoint) => Promise<void>): Promise<void> {
  const endpoint = await openEndpoint();
  try {
    await body(endpoint);
  } finally {
    await endpoint.close();
  }
}

/** A session whose handler records each call it gets and each refusal it hears. */
function recording(endpoint: Endpoint, options: Partial<SessionTools> = {}) {
  const calls: ToolCall[] = [];
  const refused: EndpointRefusal[] = [];
  const session = endpoint.session(REF, {
    tools: [],
    onCall: (call) => {
      calls.push(call);
      return RECORDED;
    },
    onRefused: (refusal) => refused.push(refusal),
    ...options,
  });
  return { session, calls, refused };
}

/** A POST of one JSON body, the way Claude Code and Codex send it. */
function post(session: EndpointSession, body: unknown, { token = session.token, url = session.url } = {}): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify(body),
  });
}

let ids = 0;

/** One JSON-RPC request, answered with 200 and one JSON body. */
async function rpc(session: EndpointSession, method: string, params?: unknown): Promise<{ result?: any; error?: { code: number; message: string } }> {
  const res = await post(session, { jsonrpc: "2.0", id: ++ids, method, ...(params === undefined ? {} : { params }) });
  assert.equal(res.status, 200);
  return (await res.json()) as { result?: any; error?: { code: number; message: string } };
}

/** A tools/call's result: its text and whether it is the tool's error. */
async function call(session: EndpointSession, name: string, args: unknown, meta?: unknown): Promise<{ text: string; isError: boolean }> {
  const { result } = await rpc(session, "tools/call", { name, arguments: args, ...(meta === undefined ? {} : { _meta: meta }) });
  return { text: result.content.map((part: { text: string }) => part.text).join(""), isError: result.isError === true };
}

describe("the endpoint", () => {
  it("answers initialize, tools/list and ping as an MCP server named sous", () =>
    withEndpoint(async (endpoint) => {
      const { session } = recording(endpoint);
      const init = await rpc(session, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "claude-code", version: "2" } });
      assert.equal(init.result.protocolVersion, "2025-11-25");
      assert.equal(init.result.serverInfo.name, "sous");
      assert.ok(init.result.capabilities.tools);
      assert.deepEqual((await rpc(session, "ping")).result, {});
      assert.equal((await rpc(session, "no/such/method")).error?.code, -32601);
    }));

  it("lists report alone for a session with no reach and no grant", () =>
    withEndpoint(async (endpoint) => {
      const names = async (tools: SessionTools["tools"]) => {
        const { result } = await rpc(recording(endpoint, { tools }).session, "tools/list");
        return result.tools as Array<{ name: string }>;
      };
      assert.deepEqual(await names([]), [TOOL_DEFINITIONS[0]]);
      assert.deepEqual((await names(["say"])).map((tool) => tool.name), ["report", "say"]);
      // The listing keeps sous's order, and never shows sous/turnReported.
      assert.deepEqual(await names(["start", "say"]), [...TOOL_DEFINITIONS]);
    }));

  it("gives each session the system words for the tools it lists", () =>
    withEndpoint(async (endpoint) => {
      assert.doesNotMatch(recording(endpoint).session.instructions, /mcp__sous__say|mcp__sous__start/);
      assert.match(recording(endpoint, { tools: ["say"] }).session.instructions, /^- mcp__sous__say sends/m);
    }));

  it("answers a dead or unknown token with 404 and a reason", () =>
    withEndpoint(async (endpoint) => {
      const { session } = recording(endpoint);
      const reason = async (res: Response) => {
        assert.equal(res.status, 404);
        return ((await res.json()) as { error: { message: string } }).error.message;
      };
      assert.match(await reason(await post(session, { jsonrpc: "2.0", id: 1, method: "ping" }, { token: "never-made" })), /token/);
      assert.match(await reason(await post(session, { jsonrpc: "2.0", id: 1, method: "ping" }, { url: `${session.url}x` })), /path/);
      session.close();
      assert.match(await reason(await post(session, { jsonrpc: "2.0", id: 1, method: "ping" })), /closed/);
      // A GET with a dead token gets 404 too, before the 405 a live one gets.
      assert.equal((await fetch(session.url, { headers: { authorization: `Bearer ${session.token}` } })).status, 404);
    }));

  it("takes a session's token on its own path only", () =>
    withEndpoint(async (endpoint) => {
      const one = recording(endpoint).session;
      const two = recording(endpoint).session;
      assert.notEqual(one.url, two.url);
      assert.notEqual(one.token, two.token);
      assert.equal((await post(two, { jsonrpc: "2.0", id: 1, method: "ping" }, { token: one.token })).status, 404);
      assert.equal((await post(one, { jsonrpc: "2.0", id: 1, method: "ping" }, { url: two.url })).status, 404);
      assert.equal((await post(two, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 200);
    }));

  it("answers server/discover with 400, a notification with 202 and a GET with 405", () =>
    withEndpoint(async (endpoint) => {
      const { session } = recording(endpoint);
      assert.equal((await post(session, { jsonrpc: "2.0", id: "server-discover-probe-1", method: "server/discover", params: {} })).status, 400);
      const note = await post(session, { jsonrpc: "2.0", method: "notifications/initialized" });
      assert.equal(note.status, 202);
      assert.equal(await note.text(), "");
      const get = await fetch(session.url, { headers: { authorization: `Bearer ${session.token}`, accept: "text/event-stream" } });
      assert.equal(get.status, 405);
      assert.equal(get.headers.get("allow"), "POST");
    }));

  it("answers each POST with one JSON body and no event stream", () =>
    withEndpoint(async (endpoint) => {
      const { session } = recording(endpoint);
      const requests = [
        { method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "codex", version: "0.169.0" } } },
        { method: "tools/list" },
        { method: "tools/call", params: { name: "report", arguments: { status: "done", result: 1 } } },
        { method: "ping" },
      ];
      for (const [index, request] of requests.entries()) {
        const res = await post(session, { jsonrpc: "2.0", id: index, ...request });
        assert.equal(res.status, 200);
        assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
        const body = JSON.parse(await res.text());
        assert.equal(Array.isArray(body), false);
        assert.equal(body.jsonrpc, "2.0");
        assert.equal(body.id, index);
      }
    }));

  it("answers a body that is not one JSON-RPC message with 400", () =>
    withEndpoint(async (endpoint) => {
      const { session } = recording(endpoint);
      const send = (body: string) => fetch(session.url, { method: "POST", headers: { authorization: `Bearer ${session.token}`, "content-type": "application/json" }, body });
      assert.equal((await send("{not json")).status, 400);
      assert.equal((await send(JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "ping" }]))).status, 400);
      assert.equal((await send(JSON.stringify({ id: 1, method: "ping" }))).status, 400);
    }));

  it("answers a call whose handler throws with a JSON-RPC error", () =>
    withEndpoint(async (endpoint) => {
      const session = endpoint.session(REF, {
        tools: [],
        onCall: () => {
          throw new Error("the step is gone");
        },
      });
      const { error } = await rpc(session, "tools/call", { name: "report", arguments: { status: "done" } });
      assert.equal(error?.code, -32603);
      assert.match(error?.message ?? "", /the step is gone/);
    }));

  it("listens on 127.0.0.1 only", () =>
    withEndpoint(async (endpoint) => {
      const { session } = recording(endpoint);
      const url = new URL(session.url);
      assert.equal(url.hostname, "127.0.0.1");
      assert.equal((endpoint.server.address() as AddressInfo).address, "127.0.0.1");
      const outside = Object.values(networkInterfaces())
        .flat()
        .find((address) => address && address.family === "IPv4" && !address.internal);
      assert.ok(outside, "this machine has an address other than its loopback one");
      await assert.rejects(fetch(`http://${outside.address}:${url.port}${url.pathname}`, { method: "POST", headers: { authorization: `Bearer ${session.token}` }, body: "{}" }));
    }));

  it("keeps the token out of the URL, and takes it only as a bearer header", () =>
    withEndpoint(async (endpoint) => {
      const { session } = recording(endpoint);
      assert.equal(session.url.includes(session.token), false);
      const ping = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
      assert.equal((await fetch(session.url, { method: "POST", headers: { "content-type": "application/json" }, body: ping })).status, 404);
      assert.equal((await fetch(`${session.url}?token=${session.token}`, { method: "POST", headers: { "content-type": "application/json" }, body: ping })).status, 404);
      assert.equal((await post(session, JSON.parse(ping))).status, 200);
    }));

  it("passes a call's toolUseId and thread id to the session's handler", () =>
    withEndpoint(async (endpoint) => {
      const { session, calls } = recording(endpoint, { tools: ["say"] });
      const claude = await call(session, "report", { status: "done", result: { n: 4 } }, { "claudecode/toolUseId": "toolu_01", progressToken: 2 });
      assert.deepEqual(claude, { text: "Recorded.", isError: false });
      // The shape Codex 0.169.0 sends: the thread id in threadId, which wins, and in the turn metadata.
      const codex = { callId: "exec-1", "x-codex-turn-metadata": { session_id: "meta-1", thread_id: "meta-1", turn_id: "turn-1" }, threadId: "thread-1", sessionId: "thread-1", progressToken: 1 };
      await call(session, "say", { to: ["tester"], text: "hi" }, codex);
      // With no threadId, the thread id comes from the turn metadata.
      await call(session, "report", { status: "working", message: "tests left" }, { "x-codex-turn-metadata": { thread_id: "thread-2", turn_id: "turn-2" } });
      await call(session, "report", { status: "question", message: "which?" });
      assert.deepEqual(calls, [
        { tool: "report", args: { status: "done", result: { n: 4 } }, toolUseId: "toolu_01" },
        { tool: "say", args: { to: ["tester"], text: "hi" }, threadId: "thread-1", turnId: "turn-1" },
        { tool: "report", args: { status: "working", message: "tests left" }, threadId: "thread-2", turnId: "turn-2" },
        { tool: "report", args: { status: "question", message: "which?" } },
      ]);
    }));

  it("sends the handler's refusal as the tool's error", () =>
    withEndpoint(async (endpoint) => {
      const reply: CallReply = { accepted: false, code: "ask_off", text: WORDS.refusals.ask_off };
      const session = endpoint.session(REF, { tools: [], onCall: () => reply });
      assert.deepEqual(await call(session, "report", { status: "question", message: "which?" }), { text: WORDS.refusals.ask_off, isError: true });
    }));

  it("refuses a tool the session does not list with outside_grant, an unknown name with unknown_tool, bad arguments with bad_arguments", () =>
    withEndpoint(async (endpoint) => {
      const { session, calls, refused } = recording(endpoint, { tools: ["say"] });
      const outside = await call(session, "start", { name: "helper", prompt: "go" }, { "claudecode/toolUseId": "toolu_02" });
      assert.equal(outside.isError, true);
      assert.ok(outside.text.startsWith(WORDS.refusals.outside_grant), outside.text);
      assert.match(outside.text, /mcp__sous__report and mcp__sous__say/);
      const unknown = await call(session, "finish", {});
      assert.equal(unknown.isError, true);
      assert.ok(unknown.text.startsWith(WORDS.refusals.unknown_tool), unknown.text);
      assert.equal(unknown.text.split("mcp__sous__report").length, 2, `the reply names the session's tools once: ${unknown.text}`);
      assert.match(unknown.text, /mcp__sous__report and mcp__sous__say\.$/);
      // Each reply names what did not fit: the values a field takes, the argument the tool does not
      // take, the argument it needs.
      const misfits: Array<[object, RegExp]> = [
        [{ status: "finished" }, /"done", "working" or "question"/],
        [{ status: "done", extra: 1 }, /\bextra\b/],
        [{}, /\bstatus\b/],
      ];
      for (const [args, names] of misfits) {
        const bad = await call(session, "report", args);
        assert.equal(bad.isError, true);
        assert.ok(bad.text.startsWith(WORDS.refusals.bad_arguments), bad.text);
        assert.ok(bad.text.length > WORDS.refusals.bad_arguments.length, "the reply names what did not fit");
        assert.match(bad.text.slice(WORDS.refusals.bad_arguments.length), names);
      }
      const empty = await call(session, "say", { to: [], text: "hi" });
      assert.ok(empty.text.startsWith(WORDS.refusals.bad_arguments), empty.text);
      assert.deepEqual(calls, [], "the handler gets no refused call");
      assert.deepEqual(
        refused.map(({ tool, reply, toolUseId }) => [tool, reply.accepted ? "accepted" : reply.code, toolUseId]),
        [
          ["start", "outside_grant", "toolu_02"],
          ["finish", "unknown_tool", undefined],
          ["report", "bad_arguments", undefined],
          ["report", "bad_arguments", undefined],
          ["report", "bad_arguments", undefined],
          ["say", "bad_arguments", undefined],
        ],
      );
      assert.deepEqual(refused[2]?.args, { status: "finished" });
    }));

  it("answers sous/turnReported from the handler's record of the turn", () =>
    withEndpoint(async (endpoint) => {
      const { session } = recording(endpoint, { reported: (turnId) => turnId === "turn-1" });
      assert.deepEqual((await rpc(session, "sous/turnReported", { turnId: "turn-1" })).result, { reported: true });
      assert.deepEqual((await rpc(session, "sous/turnReported", { turnId: "turn-2" })).result, { reported: false });
      assert.equal((await rpc(session, "sous/turnReported", {})).error?.code, -32602);
      // A session whose handler keeps no record has no reported turn.
      const plain = endpoint.session(REF, { tools: [], onCall: () => RECORDED });
      assert.deepEqual((await rpc(plain, "sous/turnReported", { turnId: "turn-1" })).result, { reported: false });
    }));

  it("stops answering once it closes", async () => {
    const endpoint = await openEndpoint();
    const { session } = recording(endpoint);
    assert.equal((await post(session, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 200);
    await endpoint.close();
    await assert.rejects(post(session, { jsonrpc: "2.0", id: 2, method: "ping" }));
  });
});
