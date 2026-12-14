// A step's MCP servers (design 4.1): when a turn starts, the worker fills each `${NAME}` in a stdio
// server's env and an HTTP server's headers from the person's variables and then the run's
// --env-file, and a name in neither reads as empty. On the fakes with a real worker process, and on
// fillServers.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fillServers } from "../src/env.js";
import type { SessionSettings } from "../src/plan.js";
import { startRun } from "../src/dispatch.js";
import { agent, plan } from "./helpers/plan.js";
import { probeServer } from "./helpers/probe.js";
import { handoff, repliesOf, withEnv, world } from "./helpers/world.js";

/** The servers a step may name. */
type McpServer = NonNullable<SessionSettings["mcpServers"]>[number];

test("${NAME} in an HTTP server's headers is filled at the turn's start, from the person's variables and then the run's env file", async (t) => {
  const { url, seen } = await probeServer(t, ["authorization", "x-run", "x-both", "x-gone"]);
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
