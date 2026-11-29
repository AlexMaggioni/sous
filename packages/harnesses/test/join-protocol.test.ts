// joinArgs with a protocol: the session a person opens with `sous join` gets sous's server at the
// session's address, and the token reaches the program only through its environment.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import type { Harness } from "../src/index.js";

type JoinStep = Parameters<Harness["joinArgs"]>[0];

const claude = createHarness("claude", { env: {} });
const codex = createHarness("codex", { env: {} });
const TOKEN = "tok-3f9a1c7e5b2d8046";
const URL = "http://127.0.0.1:51234/mcp/0123456789abcdef0123456789abcdef";
const PROTOCOL = { url: URL, token: TOKEN, instructions: "You work as one step of a sous run. sous gives you the tool mcp__sous__report." };
const BASE: JoinStep = { sessionId: "s-1", cwd: "/work/project", protocol: PROTOCOL };

/** A write that keeps each text and gives a made-up path. */
function writer() {
  const written: Record<string, string> = {};
  return { written, write: (name: string, text: string) => ((written[name] = text), `/private/${name}`) };
}

describe("claude joinArgs with a protocol", () => {
  test("the joined Claude session's mcp.json names sous with a header that reads the token from the env, and holds no token", () => {
    const { written, write } = writer();
    const { args, env } = claude.joinArgs(BASE, write);
    assert.ok(written["mcp.json"], "the servers are in a private file");
    assert.deepEqual(JSON.parse(written["mcp.json"]), {
      mcpServers: { sous: { type: "http", url: URL, headers: { Authorization: "Bearer ${SOUS_TOKEN}" }, alwaysLoad: true } },
    });
    assert.ok(!written["mcp.json"]!.includes(TOKEN), "the file holds no token");
    assert.ok(!args.some((arg) => arg.includes(TOKEN)), "the command line holds no token");
    assert.deepEqual(env, { SOUS_TOKEN: TOKEN });
    assert.deepEqual(args.slice(args.indexOf("--mcp-config"), args.indexOf("--mcp-config") + 2), ["--mcp-config", "/private/mcp.json"]);
  });

  test("sous's tools run without asking, as on a step", () => {
    const { args } = claude.joinArgs(BASE, writer().write);
    assert.deepEqual(args.slice(args.indexOf("--allowedTools"), args.indexOf("--allowedTools") + 2), ["--allowedTools", "mcp__sous"]);
  });

  test("sous's lines follow the step's instructions in the system prompt", () => {
    const { args } = claude.joinArgs({ ...BASE, instructions: "Be brief." }, writer().write);
    assert.equal(args[args.indexOf("--append-system-prompt") + 1], `Be brief.\n\n${PROTOCOL.instructions}`);
    const bare = claude.joinArgs(BASE, writer().write).args;
    assert.equal(bare[bare.indexOf("--append-system-prompt") + 1], PROTOCOL.instructions);
  });

  test("the step's own servers stay beside sous's, and a server of the step named sous does not run", () => {
    const { written, write } = writer();
    const { notes } = claude.joinArgs(
      {
        ...BASE,
        mcpServers: [
          { name: "docs", type: "http", url: "https://example.invalid/mcp" },
          { name: "sous", type: "stdio", command: "node", args: ["other.js"] },
        ],
      },
      write,
    );
    const servers = (JSON.parse(written["mcp.json"]!) as { mcpServers: Record<string, unknown> }).mcpServers;
    assert.deepEqual(Object.keys(servers).sort(), ["docs", "sous"]);
    assert.deepEqual(servers.sous, { type: "http", url: URL, headers: { Authorization: "Bearer ${SOUS_TOKEN}" }, alwaysLoad: true });
    assert.deepEqual(notes, ["sous runs its own MCP server named sous in this session, so the step's server sous does not run."]);
  });
});

describe("codex joinArgs with a protocol", () => {
  test("the joined Codex command line holds no token", () => {
    const { args, env } = codex.joinArgs({ ...BASE, instructions: "Be brief." }, writer().write);
    assert.ok(!args.some((arg) => arg.includes(TOKEN)), `the command line holds no token: ${JSON.stringify(args)}`);
    assert.deepEqual(env, { SOUS_TOKEN: TOKEN });
    assert.ok(
      args.includes(`mcp_servers={ sous = { url = "${URL}", bearer_token_env_var = "SOUS_TOKEN", default_tools_approval_mode = "approve" } }`),
      `sous's server is on the command line with the variable that holds its token: ${JSON.stringify(args)}`,
    );
    assert.ok(args.includes(`developer_instructions=${JSON.stringify(`Be brief.\n\n${PROTOCOL.instructions}`)}`), "sous's lines follow the step's instructions");
  });

  test("sous's lines alone make the developer instructions of a step that had none", () => {
    const { args } = codex.joinArgs(BASE, writer().write);
    assert.ok(args.includes(`developer_instructions=${JSON.stringify(PROTOCOL.instructions)}`));
  });

  test("the step's own servers share the one table with sous's, and a server of the step named sous does not run", () => {
    const { args, notes } = codex.joinArgs(
      {
        ...BASE,
        mcpServers: [
          { name: "docs", type: "http", url: "https://example.invalid/mcp" },
          { name: "sous", type: "stdio", command: "node", args: ["other.js"] },
        ],
      },
      writer().write,
    );
    const tables = args.filter((arg) => arg.startsWith("mcp_servers="));
    assert.deepEqual(tables, [`mcp_servers={ docs = { url = "https://example.invalid/mcp" }, sous = { url = "${URL}", bearer_token_env_var = "SOUS_TOKEN", default_tools_approval_mode = "approve" } }`]);
    assert.ok(notes.includes("sous runs its own MCP server named sous in this session, so the step's server sous does not run."), JSON.stringify(notes));
  });
});
