// The worker's MCP endpoint (design 5.5). Every session gets the tools handoff, ask, start and
// tell, on a path and a token of its own. A call reaches the answer of its session with its
// arguments and its _meta. A wrong path or token gets 404, and server/discover gets 400, so
// Claude Code falls back to initialize.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openEndpoint } from "../src/endpoint.js";

async function post(url: string, token: string, body: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : undefined };
}

test("each session lists the four tools and its calls reach its own answer", async (t) => {
  const endpoint = await openEndpoint();
  t.after(() => endpoint.close());
  const calls: unknown[] = [];
  const one = endpoint.session(async (tool, args, meta) => {
    calls.push({ tool, args, meta });
    return { text: "Handed off.", accepted: true };
  });
  const two = endpoint.session(async () => ({ text: "Refused.", accepted: false }));

  const init = await post(one.url, one.token, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(init.json.result.protocolVersion, "2025-06-18");
  assert.equal(init.json.result.serverInfo.name, "sous");

  const list = await post(one.url, one.token, { jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(
    list.json.result.tools.map((tool: { name: string }) => tool.name),
    ["handoff", "ask", "start", "tell"],
  );

  const called = await post(one.url, one.token, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "handoff", arguments: { message: "Done." }, _meta: { "claudecode/toolUseId": "toolu_1" } } });
  assert.deepEqual(called.json.result, { content: [{ type: "text", text: "Handed off." }] });
  assert.deepEqual(calls, [{ tool: "handoff", args: { message: "Done." }, meta: { "claudecode/toolUseId": "toolu_1" } }]);

  const refused = await post(two.url, two.token, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "ask", arguments: { question: "Which?" } } });
  assert.deepEqual(refused.json.result, { content: [{ type: "text", text: "Refused." }], isError: true });

  const unknown = await post(one.url, one.token, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "report", arguments: {} } });
  assert.deepEqual(unknown.json.result, { content: [{ type: "text", text: "sous has no tool report. Its tools are handoff, ask, start and tell." }], isError: true });
});

test("a wrong token gets 404, a GET 405, and server/discover 400", async (t) => {
  const endpoint = await openEndpoint();
  t.after(() => endpoint.close());
  const one = endpoint.session(async () => ({ text: "", accepted: true }));
  const wrong = await post(one.url, "nope", { jsonrpc: "2.0", id: 1, method: "ping" });
  assert.equal(wrong.status, 404);
  assert.equal(wrong.json.error.message, "The token does not match this session's path.");
  const got = await fetch(one.url, { headers: { authorization: `Bearer ${one.token}` } });
  assert.equal(got.status, 405);
  await got.text();
  const discover = await post(one.url, one.token, { jsonrpc: "2.0", id: 2, method: "server/discover" });
  assert.equal(discover.status, 400);
  const nobody = await post(one.url.replace(/[0-9a-f]{32}$/, "0".repeat(32)), one.token, { jsonrpc: "2.0", id: 3, method: "ping" });
  assert.equal(nobody.json.error.message, "No session of this run has this path.");
});
