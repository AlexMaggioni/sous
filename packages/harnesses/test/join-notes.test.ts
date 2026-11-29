// joinNotes: before `sous join` opens Codex in a step's session with sous's server, it runs the
// check a step runs on the person's own Codex config. A configured MCP server named sous that sets
// a key sous's server does not would merge into sous's, so the person gets a note on it.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";

const ROOT = caseRoot("join-notes");
const PROTOCOL = { url: "http://127.0.0.1:51234/mcp/0123456789abcdef0123456789abcdef", token: "tok-3f9a1c7e5b2d8046", instructions: "sous's lines." };

/** A fake Codex case whose account folder, the session's CODEX_HOME, holds `toml` as its config. */
function codexCase(toml?: string) {
  const c = fakeCase(ROOT, "codex");
  const home = join(c.dir, "account");
  if (toml !== undefined) writeFileSync(join(home, "config.toml"), toml);
  const codex = createHarness("codex", c.options);
  return { codex, env: { ...process.env, CODEX_HOME: home }, cwd: join(c.dir, "project") };
}

describe("codex joinNotes", () => {
  test("notes a configured MCP server named sous that sets a key sous's server does not", async () => {
    const { codex, env, cwd } = codexCase('[mcp_servers.sous]\ncommand = "node"\nargs = ["server.js"]\n');
    assert.equal(typeof codex.joinNotes, "function", "the Codex harness checks the person's config before a join");
    const notes = await codex.joinNotes!({ sessionId: "s-1", cwd, protocol: PROTOCOL }, env);
    assert.deepEqual(notes, [
      `Your Codex config has an MCP server named sous that sets "command", "args", which sous's own server sous does not set. Codex merges the two, so sous's tools may not work in this session. Rename your server sous in your Codex config.`,
    ]);
  });

  test("notes nothing for a config with no server named sous, a sous that sets only sous's keys, or a join with no endpoint", async () => {
    const other = codexCase('[mcp_servers.docs]\ncommand = "node"\n');
    assert.deepEqual(await other.codex.joinNotes!({ sessionId: "s-1", cwd: other.cwd, protocol: PROTOCOL }, other.env), []);
    const same = codexCase('[mcp_servers.sous]\nurl = "http://127.0.0.1:1/mcp"\n');
    assert.deepEqual(await same.codex.joinNotes!({ sessionId: "s-1", cwd: same.cwd, protocol: PROTOCOL }, same.env), []);
    const none = codexCase('[mcp_servers.sous]\ncommand = "node"\n');
    assert.deepEqual(await none.codex.joinNotes!({ sessionId: "s-1", cwd: none.cwd }, none.env), [], "with no endpoint, sous runs no server named sous");
  });
});
