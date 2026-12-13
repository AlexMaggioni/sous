// An HTTP MCP server with one tool, whoami, for the tests of a step's MCP servers. It keeps the
// headers of each tool call that `names` lists, so a test sees what the worker filled in.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** The headers of one tool call, by the lower-case names the probe was asked to keep. */
export type Seen<N extends string> = Record<N, string | undefined>;

/** Starts the probe on port 0. It stops when the test `t` ends. */
export async function probeServer<N extends string>(t: { after(fn: () => void): void }, names: readonly N[]): Promise<{ url: string; seen: Seen<N>[] }> {
  const seen: Seen<N>[] = [];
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
        seen.push(Object.fromEntries(names.map((name) => [name, req.headers[name] as string | undefined])) as Seen<N>);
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
