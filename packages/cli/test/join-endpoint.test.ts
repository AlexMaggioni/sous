// What `sous join` gives the program it opens: sous's server at the address the run's worker
// serves the session on, and the session's endpoint token only in the program's environment. The
// terminal's openProgram records the program's arguments, environment and MCP config, and asks the
// server for its tools with the token from that environment, in place of the program.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readState } from "@sous-run/engine/testing";
import type { Machine } from "../src/commands/index.js";
import { fakeWorld, type FakeRule, type FakeWorld } from "./helpers/fake-world.js";
import { sous } from "./sous.js";

const PROMPT = "Build it.";
/** The turn runs a tool call, then holds until the file "release" exists or the turn stops. */
const HELD: FakeRule[] = [
  { match: "^Build it", tool: "echo working", hold: "release", answer: "Done." },
  { match: "Continue the task.", answer: "Built." },
];
const ADDRESS = /^http:\/\/127\.0\.0\.1:\d+\/mcp\/[0-9a-f]{32}$/;

const script = (model: string) => `export const meta = { name: 'joined', description: 'One agent step the person steps into' }
return await agent(${JSON.stringify(PROMPT)}, { label: 'impl', model: '${model}', until: 'turn' })`;

/** What the program sous opened was given, and what sous's server listed to it. */
interface Opened {
  args: string[];
  env: Record<string, string | undefined>;
  /** The MCP config file, for a program that reads one. */
  config?: string;
  /** sous's server entry, from the config file or the command line. */
  server: Record<string, unknown>;
  listed: string[];
}

/** sous's server entry: Claude Code's from its --mcp-config file, Codex's from its -c mcp_servers table. */
function sousEntry(args: string[]): { server: Record<string, unknown>; config?: string } {
  const file = args[args.indexOf("--mcp-config") + 1];
  if (args.includes("--mcp-config") && file) {
    const config = readFileSync(file, "utf8");
    return { server: (JSON.parse(config) as { mcpServers: Record<string, Record<string, unknown>> }).mcpServers.sous ?? {}, config };
  }
  const table = args.find((arg) => arg.startsWith("mcp_servers=")) ?? "";
  const match = /\bsous = \{ url = "([^"]*)", bearer_token_env_var = "([^"]*)"/.exec(table);
  return { server: match ? { url: match[1], bearer_token_env_var: match[2] } : {} };
}

/** A terminal whose openProgram records the program in place of running it, and exits 0. */
function terminal(seen: Opened[]): Machine {
  const no = () => {
    throw new Error("the terminal machine does not do this");
  };
  return {
    readText: (file) => readFileSync(file, "utf8"),
    exists: (file) => existsSync(file),
    writeText: no,
    remove: no,
    guideDir: "",
    skillDir: "",
    sourcesDir: "",
    platform: process.platform,
    spawnDaemon: no,
    kill: no,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    version: "0.0.0",
    cliPath: "",
    latestVersion: no,
    run: no,
    isTerminal: true,
    ask: async () => "",
    open: no,
    untilStopped: no,
    onStop: () => () => {},
    async openProgram(program) {
      const { server, config } = sousEntry(program.args);
      const response = await fetch(String(server.url), {
        method: "POST",
        headers: { authorization: `Bearer ${program.env.SOUS_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      const listed = ((await response.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((tool) => tool.name);
      seen.push({ args: program.args, env: program.env, ...(config === undefined ? {} : { config }), server, listed });
      return 0;
    },
    privateFolder() {
      const dir = mkdtempSync(join(tmpdir(), "sous-join-endpoint-test-"));
      return {
        write(name, text) {
          const file = join(dir, name);
          writeFileSync(file, text, { mode: 0o600 });
          return file;
        },
        remove: () => rmSync(dir, { recursive: true, force: true }),
      };
    },
    out: () => {},
    write: () => {},
    err: () => {},
  };
}

/** Start the run, and give its id once the step's turn runs with its prompt delivered. */
async function started(world: FakeWorld): Promise<string> {
  const run = await world.sous("run", "joined", "--json");
  assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
  const runId = (JSON.parse(run.stdout) as { runId: string }).runId;
  for (let i = 0; i < 400; i++) {
    const row = readState(world.paths, runId)?.agents?.find((agent) => agent.status === "running" && agent.session !== undefined);
    if (row?.session && row.session.delivered !== false && world.log().some((line) => line.prompt === PROMPT)) return runId;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`the step never got there:\n${JSON.stringify(readState(world.paths, runId), null, 2)}`);
}

for (const [program, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-fake"],
] as const) {
  describe(`sous join gives the fake ${program} the endpoint`, () => {
    it("passes sous's server at the address the worker serves the session on, and the token in the environment alone", async (t) => {
      const world = fakeWorld(t, { rules: HELD });
      world.workflow("joined", script(model));
      const runId = await started(world);
      const seen: Opened[] = [];
      const joined = await sous(world.paths, ["join", runId, "impl", "--json"], { machine: terminal(seen) });
      assert.equal(joined.code, 0, joined.out);
      assert.equal(seen.length, 1, "one program opened");
      const [opened] = seen as [Opened];

      const token = opened.env.SOUS_TOKEN ?? "";
      assert.match(token, /^\S{32,}$/, "the program's environment holds the session's endpoint token");
      assert.notEqual(token, opened.env.SOUS_SESSION_TOKEN, "the endpoint token is not the session's command token");
      assert.ok(!opened.args.some((arg) => arg.includes(token)), `no argument holds the token: ${JSON.stringify(opened.args)}`);
      assert.ok(!opened.config?.includes(token), "the MCP config file holds no token");

      assert.match(String(opened.server.url), ADDRESS, `sous's server is at an address of the endpoint: ${JSON.stringify(opened.server)}`);
      if (program === "claude") assert.deepEqual(opened.server.headers, { Authorization: "Bearer ${SOUS_TOKEN}" });
      else assert.equal(opened.server.bearer_token_env_var, "SOUS_TOKEN");
      // The worker's session of a running step lists report alone. The join process's own, for a
      // run with no worker, lists say and start too.
      assert.deepEqual(opened.listed, ["report"], "the token from the environment reaches the session the worker serves");

      const end = await world.sous("wait", runId, "--timeout", "30", "--json");
      assert.equal(end.code, 0, `${end.stdout}\n${end.stderr}`);
    });
  });
}
