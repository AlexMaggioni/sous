// An agent file's mcpServers gives the member those servers' tools, as Claude Code gives them to a
// subagent, even when the file's tools list names only built-in tools. rulesync writes the owner's
// reviewer this way: tools [Read, Grep, Glob, Bash, Skill] and mcpServers [linear].

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { resolveAgent } from "../src/agents.js";
import { handoff, world } from "./helpers/world.js";

/** The reviewer as `rulesync generate` writes it into .claude/agents. */
const REVIEWER = `---
name: reviewer
description: >-
  Reviews one ticket's change in a fresh context. Changes nothing.
model: opus
tools:
  - Read
  - Grep
  - Glob
  - Bash
  - Skill
effort: xhigh
mcpServers:
  - linear
---
You review the change. Read the ticket through your Linear tools.
`;

/** The tool calls an MCP server got: its path, the tool and the arguments. */
type Called = { path: string; tool: string; args: Record<string, unknown> };

/** An http MCP server for two paths, /linear and /github, each with one tool that answers with its arguments. */
async function mcpServer(t: { after(fn: () => void): void }): Promise<{ url: string; called: Called[] }> {
  const called: Called[] = [];
  const reply = (res: ServerResponse, id: unknown, result: unknown) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.setEncoding("utf8").on("data", (chunk: string) => (body += chunk));
    req.on("end", () => {
      const message = JSON.parse(body) as { id?: unknown; method: string; params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string } };
      const path = req.url ?? "";
      const tool = path === "/linear" ? "get_issue" : "get_pull_request";
      if (message.method === "initialize") return reply(res, message.id, { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: path.slice(1), version: "0" } });
      if (message.method === "tools/list") return reply(res, message.id, { tools: [{ name: tool, inputSchema: { type: "object" } }] });
      if (message.method === "tools/call") {
        const args = message.params?.arguments ?? {};
        called.push({ path, tool: message.params?.name ?? "", args });
        return reply(res, message.id, { content: [{ type: "text", text: `${String(args.id)}: Add the export button.` }] });
      }
      // server/discover gets a 400, so the client falls back to initialize, and a notification gets a 202.
      res.statusCode = message.method === "server/discover" ? 400 : 202;
      res.end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, called };
}

test("a member whose agent names a server in mcpServers calls that server's tools, and no other server's", async (t) => {
  const w = world(t, [
    {
      system: "You review the change",
      calls: [
        { tool: "get_issue", server: "linear", args: { id: "IE-1" } },
        { tool: "get_pull_request", server: "github", args: { id: "7" } },
        handoff("Reviewed."),
      ],
      answer: "Done.",
    },
  ]);
  const { url, called } = await mcpServer(t);
  // The person's own MCP servers, as Claude Code reads them from .claude.json in its config folder.
  const config = join(w.dir, "claude-config");
  mkdirSync(config);
  writeFileSync(join(config, ".claude.json"), JSON.stringify({ mcpServers: { linear: { type: "http", url: `${url}/linear` }, github: { type: "http", url: `${url}/github` } } }));
  w.agent("reviewer", REVIEWER);

  const ran = await w.sous2With({ env: { CLAUDE_CONFIG_DIR: config } }, "run", "--team", "reviewer", "--wait", "Review IE-1.");
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  assert.equal(ran.stdout.trim(), "Reviewed.");

  const calls = w.turns()[0]!.calls ?? [];
  assert.deepEqual(calls[0]?.reply, { text: "IE-1: Add the export button.", isError: false }, "the Linear call reaches the server");
  assert.match(calls[1]?.reply?.refused ?? "", /mcp__github__get_pull_request is not on the step's allow list/, "a server mcpServers does not name stays off");
  assert.deepEqual(called, [{ path: "/linear", tool: "get_issue", args: { id: "IE-1" } }]);
});

test("the allow list gains mcp__<server> for each server mcpServers names, by name or inline, and only when there is a tools list", (t) => {
  const w = world(t);
  w.agent("reviewer", REVIEWER);
  w.agent("notes", "---\ntools: Read, Bash\nmcpServers:\n  - linear\n  - notes:\n      type: http\n      url: http://127.0.0.1:1/notes\n---\nYou take notes.\n");
  w.agent("open", "---\nmcpServers:\n  - linear\ndisallowedTools: [Write]\n---\nYou may use every tool but Write.\n");

  assert.deepEqual(resolveAgent("reviewer", w.projectDir).tools, { allow: ["Read", "Grep", "Glob", "Bash", "Skill", "mcp__linear"] });
  assert.deepEqual(resolveAgent("notes", w.projectDir).tools, { allow: ["Read", "Bash", "mcp__linear", "mcp__notes"] });
  assert.deepEqual(resolveAgent("open", w.projectDir).tools, { deny: ["Write"] }, "with no tools list, every tool stays allowed");
});
