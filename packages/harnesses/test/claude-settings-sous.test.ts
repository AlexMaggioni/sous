// A server named sous in the person's own Claude Code config gives way to sous's endpoint. Claude
// Code 2.1.330 builds a session's servers as the configured ones, then the session's own over them
// (the ones from --mcp-config or the initialize request), and the fake claude does the same with
// the .claude.json in CLAUDE_CONFIG_DIR. The config file here is in the case's own account folder.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";
import { REPORT } from "./helpers/fake-calls.js";

interface SousServer {
  url: string;
  token: string;
  calls: { tool: string; auth?: string }[];
  close(): Promise<void>;
}
// The helper is plain node with no types, so it comes in by its URL.
const { sousServer } = (await import(new URL("./helpers/mcp-server.mjs", import.meta.url).href)) as { sousServer: (options?: object) => Promise<SousServer> };

const ROOT = caseRoot("claude-settings-sous");

interface Line {
  argv?: string[];
  mcpServers?: { name: string; transport: string }[];
}

test("runs sous's endpoint over a server named sous in the person's own config", async () => {
  const server = await sousServer({});
  try {
    const c = fakeCase(ROOT, "claude", [{ match: "^Fix", answer: "Fixed.", calls: [REPORT] }]);
    const step = c.step({ prompt: "Fix the sign.", protocol: { url: server.url, token: server.token, instructions: "You have one sous tool.", subagentRefusal: "No." } });
    writeFileSync(join(step.account!.folder!, ".claude.json"), JSON.stringify({ mcpServers: { sous: { command: process.execPath, args: ["-e", ""] } } }));
    await createHarness("claude", c.options).run(step);
    const [line] = (c.lines() as Line[]).filter((entry) => entry.argv !== undefined);
    assert.deepEqual(line?.mcpServers, [{ name: "sous", transport: "http" }]);
    assert.deepEqual(
      server.calls.map((call) => ({ tool: call.tool, auth: call.auth })),
      [{ tool: "report", auth: `Bearer ${server.token}` }],
    );
  } finally {
    await server.close();
  }
});
