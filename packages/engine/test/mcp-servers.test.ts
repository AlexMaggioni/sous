// A step's MCP servers (design 4.1): when a turn starts, the worker fills each `${NAME}` in a stdio
// server's env and an HTTP server's headers from the person's variables and then the run's
// --env-file, and a name in neither reads as empty. On the fakes with a real worker process, and on
// fillServers.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { fillServers } from "../src/env.js";
import type { SessionSettings } from "../src/plan.js";
import { startRun } from "../src/dispatch.js";
import { agent, plan } from "./helpers/plan.js";
import { handoff, repliesOf, withEnv, world } from "./helpers/world.js";

/** The servers a step may name. */
type McpServer = NonNullable<SessionSettings["mcpServers"]>[number];

/** The headers of each tool call the probe got that hold a name to fill. */
type Seen = Record<"authorization" | "x-run" | "x-both" | "x-gone", string | undefined>;

/** An HTTP MCP server with one tool, whoami, that keeps the headers of each call. */
async function probeServer(t: { after(fn: () => void): void }): Promise<{ url: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const reply = (res: ServerResponse, id: unknown, result: unknown) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.setEncoding("utf8").on("data", (chunk: string) => (body += chunk));
    req.on("end", () => {
      const message = JSON.parse(body) as { id?: unknown; method: string; params?: { protocolVersion?: string } };
      if (message.method === "initialize") return reply(res, message.id, { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "probe", version: "0" } });
      if (message.method === "tools/list") return reply(res, message.id, { tools: [{ name: "whoami", inputSchema: { type: "object" } }] });
      if (message.method === "tools/call") {
        const header = (name: keyof Seen) => req.headers[name] as string | undefined;
        seen.push({ authorization: header("authorization"), "x-run": header("x-run"), "x-both": header("x-both"), "x-gone": header("x-gone") });
        return reply(res, message.id, { content: [{ type: "text", text: "You are the probe." }] });
      }
      // server/discover gets a 400, so the client falls back to initialize, and a notification gets a 202.
      res.statusCode = message.method === "server/discover" ? 400 : 202;
      res.end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, seen };
}

test("${NAME} in an HTTP server's headers is filled at the turn's start, from the person's variables and then the run's env file", async (t) => {
  const { url, seen } = await probeServer(t);
  const w = world(t, [{ match: "Call the probe\\.$", calls: [{ tool: "whoami", server: "probe", args: {} }, handoff("Called.")] }]);
  const envFile = join(w.dir, "run.env");
  writeFileSync(envFile, "RUN_VAR=from-the-file\nBOTH_VAR=from-the-file\n");
  const headers = { Authorization: "Bearer ${PROBE_TOKEN}", "X-Run": "${RUN_VAR}", "X-Both": "${BOTH_VAR}", "X-Gone": "[${SOUS_TEST_NO_SUCH_VAR}]" };
  const p = plan("probe", [agent("probe", "Call the probe.", { settings: { mcpServers: [{ name: "probe", type: "http", url, headers }] } })]);
  const { id } = withEnv({ PROBE_TOKEN: "from-the-person", BOTH_VAR: "from-the-person" }, () => startRun(w.home, p, { project: w.projectDir, envFile }));
  assert.equal(await w.settled(id), "done");

  assert.deepEqual(seen, [{ authorization: "Bearer from-the-person", "x-run": "from-the-file", "x-both": "from-the-file", "x-gone": "[]" }]);
  const calls = w.turns()[0]!.calls;
  assert.deepEqual(repliesOf(calls).map(([accepted]) => accepted), [true, true]);
  assert.equal(repliesOf(calls)[0]![1], "You are the probe.");
  const step = w.record(id).plan.steps[0]!;
  assert.deepEqual(step.kind === "agent" ? step.settings.mcpServers : undefined, [{ name: "probe", type: "http", url, headers }], "the run's plan keeps the names");
});

test("fillServers fills ${NAME} in a stdio server's env and an HTTP server's headers, and a name the variables lack reads as empty", () => {
  const servers: McpServer[] = [
    { name: "local", type: "stdio", command: "probe", env: { TOKEN: "${TOKEN}", BOTH: "${A}-${B}", NONE: "[${MISSING}]", PLAIN: "plain" } },
    { name: "remote", type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer ${TOKEN}" } },
    { name: "bare", type: "stdio", command: "bare" },
  ];
  assert.deepEqual(fillServers(servers, { TOKEN: "t1", A: "a", B: "b" }), [
    { name: "local", type: "stdio", command: "probe", env: { TOKEN: "t1", BOTH: "a-b", NONE: "[]", PLAIN: "plain" } },
    { name: "remote", type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer t1" } },
    { name: "bare", type: "stdio", command: "bare" },
  ]);
  assert.equal(servers[0]!.type === "stdio" && servers[0]!.env?.TOKEN, "${TOKEN}", "the servers given stay as they were");
  assert.equal(fillServers(undefined, {}), undefined);
});
