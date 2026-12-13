// A Claude Code step with sous's protocol, on the fake claude and the test MCP server in
// test/helpers/mcp-server.mjs: the sous server in the options, sous's lines in the system prompt,
// the Stop hook that refuses a stop with no accepted report once, and the PreToolUse hook that
// checks the step's tool lists in every permission mode. A tap between the SDK and the fake keeps
// what the SDK wrote to the program, since the fake's log does not show a server's alwaysLoad or
// headers.

import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { HookInput, Options, SyncHookJSONOutput } from "@anthropic-ai/claude-agent-sdk";
import { createHarness } from "../src/index.js";
import type { Step } from "../src/types.js";
import { addProtocol, ProtocolTurn } from "../src/claude/protocol.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";
import { CLAUDE, REPORT, hookLines, logged } from "./helpers/fake-calls.js";

interface ServerCall {
  tool: string;
  args: unknown;
  auth?: string;
  toolUseId?: string;
  reply: { text: string; isError: boolean };
}
interface SousServer {
  url: string;
  token: string;
  calls: ServerCall[];
  close(): Promise<void>;
}
type ServerOptions = { tools?: string[]; token?: string; answer?: (call: Omit<ServerCall, "reply">) => { text: string; isError: boolean } };
// The helper is plain node with no types, so it comes in by its URL.
const { sousServer } = (await import(new URL("./helpers/mcp-server.mjs", import.meta.url).href)) as { sousServer: (options?: ServerOptions) => Promise<SousServer> };

const ROOT = caseRoot("claude-protocol");

/** sous's lines for a session that lists report alone, as the engine's builder gives them. */
const WORDS = 'You have one sous tool. Call mcp__sous__report with status "done" and your result when the task is done, "working" if work is left, or "question" if you need the person.';
/** The engine's WORDS.stopHook. */
const STOP = 'You have not reported to sous in this turn. Call mcp__sous__report with status "done" and your result, "working" if work is left, or "question" if you need the person. Then end your turn.';
/** The engine's REFUSALS.subagent. */
const SUBAGENT = "sous refused this call because only the agent that started you reports to sous and starts helpers. Do not call mcp__sous__report or mcp__sous__start. Give your result to the agent that started you, as your final answer.";

const protocol = (server: SousServer, more: Partial<NonNullable<Step["protocol"]>> = {}): NonNullable<Step["protocol"]> => ({
  url: server.url,
  token: server.token,
  instructions: WORDS,
  stopHook: STOP,
  subagentRefusal: SUBAGENT,
  ...more,
});

/** The fields of the fake's log lines these tests read. */
interface Line {
  argv?: string[];
  pid?: number;
  prompt?: string;
  rule?: number | null;
  continued?: boolean;
  schema?: unknown;
  allowedTools?: string[];
  tools?: string[] | null;
  mcpServers?: { name: string; transport: string }[];
  appendSystemPrompt?: string | null;
  preToolUse?: { tool: string; denied: boolean; reason?: string };
}
const lines = (c: { lines(): object[] }) => c.lines() as Line[];
/** The fake's turn lines, one per prompt the program got. */
const turnLines = (c: { lines(): object[] }) => lines(c).filter((line) => line.argv !== undefined);
const preToolUses = (c: { lines(): object[] }) => lines(c).flatMap((line) => (line.preToolUse ? [{ tool: line.preToolUse.tool, denied: line.preToolUse.denied, reason: line.preToolUse.reason }] : []));

/** A program between the SDK and the fake claude that keeps each line the SDK wrote to it. */
function tapped(dir: string) {
  const path = join(dir, "tapped-claude");
  const log = join(dir, "stdin.log");
  writeFileSync(
    path,
    [
      `#!${process.execPath}`,
      'import { spawn } from "node:child_process";',
      'import { appendFileSync } from "node:fs";',
      `const child = spawn(${JSON.stringify(CLAUDE)}, process.argv.slice(2), { stdio: ["pipe", "inherit", "inherit"] });`,
      `process.stdin.on("data", (chunk) => { appendFileSync(${JSON.stringify(log)}, chunk); child.stdin.write(chunk); });`,
      'process.stdin.on("end", () => child.stdin.end());',
      'process.on("SIGTERM", () => child.kill("SIGTERM"));',
      "child.on(\"exit\", (code) => process.exit(code ?? 1));",
    ].join("\n"),
  );
  chmodSync(path, 0o755);
  const written = (): Record<string, unknown>[] => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>) : []);
  return {
    path,
    written,
    /** The initialize request the SDK sent. */
    initialize: () => {
      const message = written().find((entry) => entry.type === "control_request" && (entry.request as { subtype?: string }).subtype === "initialize");
      assert.ok(message, "the SDK sent no initialize request");
      return message.request as { mcpServers?: Record<string, unknown>; hooks?: Record<string, unknown[]> };
    },
  };
}

async function withServer(options: ServerOptions, body: (server: SousServer) => Promise<void>) {
  const server = await sousServer(options);
  try {
    await body(server);
  } finally {
    await server.close();
  }
}

describe("a Claude Code step with sous's protocol", () => {
  test("lists the sous server with alwaysLoad and initialize delivery", async () => {
    await withServer({}, async (server) => {
      const c = fakeCase(ROOT, "claude", [{ match: "^Fix", answer: "Fixed.", calls: [REPORT] }]);
      const tap = tapped(c.dir);
      const harness = createHarness("claude", { ...c.options, path: tap.path });
      // A server of the step's own named sous gives way to the endpoint.
      const theirs = { name: "sous", type: "http" as const, url: "http://127.0.0.1:9/theirs" };
      await harness.run(c.step({ prompt: "Fix the sign.", mcpServers: [theirs], protocol: protocol(server) }));
      assert.deepEqual(tap.initialize().mcpServers?.sous, { type: "http", url: server.url, headers: { Authorization: `Bearer ${server.token}` }, alwaysLoad: true });
      const [line] = turnLines(c);
      assert.deepEqual(line?.mcpServers, [{ name: "sous", transport: "http" }]);
      assert.ok(line?.allowedTools?.includes("mcp__sous"), `allowedTools: ${JSON.stringify(line?.allowedTools)}`);
      // Initialize delivery: no --mcp-config on the command line, and the token nowhere on it.
      assert.equal(line?.argv?.some((arg) => arg.startsWith("--mcp-config")), false);
      assert.equal(JSON.stringify(line?.argv).includes(server.token), false);
      // The token is in the header alone: not in the URL, and in no other line the SDK wrote.
      assert.equal(server.url.includes(server.token), false);
      assert.equal(tap.written().filter((entry) => JSON.stringify(entry).includes(server.token)).length, 1);
      assert.deepEqual(
        server.calls.map((call) => ({ tool: call.tool, auth: call.auth })),
        [{ tool: "report", auth: `Bearer ${server.token}` }],
      );
    });
  });

  test("keeps Agent in the tools and names mcp__sous in allowedTools when the step limits its tools", async () => {
    await withServer({}, async (server) => {
      const c = fakeCase(ROOT, "claude", [{ match: "^Fix", answer: "Fixed." }]);
      const harness = createHarness("claude", c.options);
      await harness.run(c.step({ prompt: "Fix the sign.", tools: { allow: ["Read"] }, protocol: protocol(server) }));
      const [line] = turnLines(c);
      assert.deepEqual([...(line?.tools ?? [])].sort(), ["Agent", "Read"]);
      assert.deepEqual([...(line?.allowedTools ?? [])].sort(), ["Read", "mcp__sous"]);
    });
  });

  test("puts the system words for report alone in the system prompt", async () => {
    await withServer({}, async (server) => {
      const c = fakeCase(ROOT, "claude", [{ match: "^Fix", answer: "Fixed.", calls: [REPORT] }]);
      const harness = createHarness("claude", c.options);
      await harness.run(c.step({ prompt: "Fix the sign.", instructions: "You fix bugs.", protocol: protocol(server) }));
      await harness.run(c.step({ prompt: "Fix the sign.", protocol: protocol(server) }));
      assert.deepEqual(
        turnLines(c).map((line) => line.appendSystemPrompt),
        [`You fix bugs.\n\n${WORDS}`, WORDS],
      );
    });
  });

  test("sends no outputFormat", async () => {
    await withServer({}, async (server) => {
      const schema = { type: "object", properties: { fixed: { type: "boolean" } }, required: ["fixed"] };
      const c = fakeCase(ROOT, "claude", [{ match: "^Fix", answer: { fixed: true }, calls: [REPORT] }]);
      const harness = createHarness("claude", c.options);
      // The Step type has no schema field once the native schema goes, so it comes in as a plain object.
      await harness.run(c.step({ prompt: "Fix the sign.", ...({ schema } as object), protocol: protocol(server) })).catch(() => undefined);
      const [line] = turnLines(c);
      assert.equal(line?.schema, null);
      assert.equal(line?.argv?.some((arg) => arg.startsWith("--json-schema")), false);
    });
  });

  test("refuses a stop with no report once, then passes the second stop", async () => {
    await withServer({}, async (server) => {
      const c = fakeCase(ROOT, "claude", [
        { match: "^Fix", answer: "I fixed it.", calls: [] },
        { match: "^Stop hook feedback", answer: "Still no report.", calls: [] },
      ]);
      const harness = createHarness("claude", c.options);
      const result = await harness.run(c.step({ prompt: "Fix the sign.", protocol: protocol(server) }));
      assert.deepEqual(
        hookLines(c.lines()).map(({ active, blocked }) => ({ active, blocked })),
        [
          { active: false, blocked: true },
          { active: true, blocked: false },
        ],
      );
      const goOn = logged(c.lines()).find((line) => line.continued);
      assert.equal(goOn?.prompt, `Stop hook feedback:\n${STOP}`);
      assert.equal(goOn?.rule, 1);
      assert.equal(result.text, "Still no report.");
      assert.equal(result.refusedStops, 1);
      assert.deepEqual(server.calls, []);
    });
  });

  test("passes a stop after an accepted report", async () => {
    await withServer({}, async (server) => {
      const c = fakeCase(ROOT, "claude", [{ match: "^Fix", answer: "Fixed.", calls: [REPORT] }]);
      const harness = createHarness("claude", c.options);
      const result = await harness.run(c.step({ prompt: "Fix the sign.", protocol: protocol(server) }));
      assert.deepEqual(
        hookLines(c.lines()).map(({ active, blocked }) => ({ active, blocked })),
        [{ active: false, blocked: false }],
      );
      assert.equal(result.refusedStops ?? 0, 0);
      assert.equal(server.calls.length, 1);
      assert.deepEqual(result.toolCalls, [{ tool: "mcp__sous__report", id: server.calls[0]?.toolUseId, args: REPORT.args }]);
    });
  });

  test("does not pass a stop after a refused report", async () => {
    const refused = "sous refused this report because its result does not fit the schema.";
    await withServer({ answer: () => ({ text: refused, isError: true }) }, async (server) => {
      const c = fakeCase(ROOT, "claude", [
        { match: "^Fix", answer: "Fixed.", calls: [REPORT] },
        { match: "^Stop hook feedback", answer: "Went on.", calls: [] },
      ]);
      const harness = createHarness("claude", c.options);
      const result = await harness.run(c.step({ prompt: "Fix the sign.", protocol: protocol(server) }));
      assert.equal(hookLines(c.lines())[0]?.blocked, true);
      assert.equal(result.refusedStops, 1);
      assert.equal(result.text, "Went on.");
      assert.deepEqual(result.toolCalls, [{ tool: "mcp__sous__report", id: server.calls[0]?.toolUseId, args: REPORT.args, error: refused }]);
    });
  });

  test("refuses a stop once in each turn of a kept program", async () => {
    await withServer({}, async (server) => {
      const c = fakeCase(ROOT, "claude", [
        { match: "^Fix", answer: "I fixed it.", calls: [] },
        { match: "^Stop hook feedback", answer: "Still no report.", calls: [] },
      ]);
      const harness = createHarness("claude", c.options);
      try {
        const first = await harness.run(c.step({ prompt: "Fix the sign.", hold: true, protocol: protocol(server) }));
        const second = await harness.run(c.step({ prompt: "Fix the sign again.", resume: first.sessionId, hold: true, protocol: protocol(server) }));
        assert.deepEqual([first.refusedStops, second.refusedStops], [1, 1]);
        // Both turns ran in one program.
        assert.equal(new Set(turnLines(c).map((line) => line.pid)).size, 1);
      } finally {
        await harness.release();
      }
    });
  });

  test("runs a turn with another token in a new program", async () => {
    await withServer({}, async (server) => {
      const c = fakeCase(ROOT, "claude", [{ match: "^Fix", answer: "Fixed.", calls: [REPORT] }]);
      const harness = createHarness("claude", c.options);
      try {
        const first = await harness.run(c.step({ prompt: "Fix the sign.", hold: true, protocol: protocol(server) }));
        await harness.run(c.step({ prompt: "Fix the sign again.", resume: first.sessionId, hold: true, protocol: protocol(server, { token: "another-token" }) }));
        assert.equal(new Set(turnLines(c).map((line) => line.pid)).size, 2);
      } finally {
        await harness.release();
      }
    });
  });

  for (const mode of ["auto", "bypassPermissions", "default"]) {
    test(`passes mcp__sous__report, Agent, Task, SubagentHandback and ToolSearch through PreToolUse in ${mode}`, async () => {
      await withServer({}, async (server) => {
        const passing = [
          REPORT,
          { tool: "Agent", args: { description: "Look", prompt: "Look around." } },
          { tool: "Task", args: { description: "Look", prompt: "Look around." } },
          { tool: "SubagentHandback", args: {} },
          { tool: "ToolSearch", args: { query: "select:Read" } },
        ];
        const c = fakeCase(ROOT, "claude", [{ match: "^Fix", answer: "Fixed.", calls: passing }]);
        const harness = createHarness("claude", c.options);
        const result = await harness.run(c.step({ prompt: "Fix the sign.", mode, tools: { allow: ["Read"] }, protocol: protocol(server) }));
        assert.deepEqual(preToolUses(c), [
          { tool: "mcp__sous__report", denied: false, reason: undefined },
          { tool: "Agent", denied: false, reason: undefined },
          { tool: "Task", denied: false, reason: undefined },
          { tool: "SubagentHandback", denied: false, reason: undefined },
          { tool: "ToolSearch", denied: false, reason: undefined },
        ]);
        assert.equal(server.calls.length, 1);
        assert.equal(
          result.toolCalls?.some((call) => call.hook),
          false,
        );
      });
    });

    test(`denies a tool outside the step's list in ${mode}`, async () => {
      await withServer({}, async (server) => {
        const write = { tool: "Write", args: { file_path: "out.txt", content: "written" } };
        const c = fakeCase(ROOT, "claude", [{ match: "^Fix", answer: "Fixed.", calls: [write, REPORT] }]);
        const harness = createHarness("claude", c.options);
        const step = c.step({ prompt: "Fix the sign.", mode, tools: { allow: ["Read"] }, protocol: protocol(server) });
        const result = await harness.run(step);
        const [refused] = preToolUses(c);
        assert.equal(refused?.tool, "Write");
        assert.equal(refused?.denied, true);
        assert.match(refused?.reason ?? "", /not on the step's allow list/);
        assert.equal(existsSync(join(step.cwd, "out.txt")), false);
        const call = result.toolCalls?.find((entry) => entry.tool === "Write");
        assert.equal(call?.hook, true);
        assert.equal(call?.error, `PreToolUse:Write hook error: ${refused?.reason}`);
        // The report still ran.
        assert.equal(server.calls.length, 1);
      });
    });
  }

  test("denies a tool on the step's deny list, and AskUserQuestion when the step has no ask, in bypassPermissions", async () => {
    await withServer({}, async (server) => {
      const write = { tool: "Write", args: { file_path: "out.txt", content: "written" } };
      const question = { tool: "AskUserQuestion", args: { questions: [{ question: "Which way?", header: "Way", options: [], multiSelect: false }] } };
      const c = fakeCase(ROOT, "claude", [{ match: "^Fix", answer: "Fixed.", calls: [write, question, REPORT] }]);
      const harness = createHarness("claude", c.options);
      const step = c.step({ prompt: "Fix the sign.", mode: "bypassPermissions", tools: { deny: ["Write"] }, protocol: protocol(server) });
      await harness.run(step);
      const asked = preToolUses(c);
      assert.deepEqual(
        asked.map(({ tool, denied }) => ({ tool, denied })),
        [
          { tool: "Write", denied: true },
          { tool: "AskUserQuestion", denied: true },
          { tool: "mcp__sous__report", denied: false },
        ],
      );
      assert.match(asked[0]?.reason ?? "", /deny list/);
      assert.equal(existsSync(join(step.cwd, "out.txt")), false);
    });
  });

  test("notes that Claude Code refuses AskUserQuestion in dontAsk when the step sets ask", async () => {
    await withServer({}, async (server) => {
      const c = fakeCase(ROOT, "claude", [{ match: "^Fix", answer: "Fixed.", calls: [REPORT] }]);
      const harness = createHarness("claude", c.options);
      const result = await harness.run(c.step({ prompt: "Fix the sign.", ask: true, mode: "dontAsk", protocol: protocol(server) }));
      assert.ok(
        result.notes?.some((note) => note.includes("dontAsk") && note.includes("AskUserQuestion")),
        `notes: ${JSON.stringify(result.notes)}`,
      );
    });
  });

  test("refuses a subagent's report and start in the PreToolUse hook, and passes its say", async () => {
    const options: Options = {};
    const step: Step = { prompt: "Fix the sign.", cwd: ROOT, protocol: { url: "http://127.0.0.1:9/mcp/x", token: "t", instructions: WORDS, stopHook: STOP, subagentRefusal: SUBAGENT } };
    addProtocol(options, step, new ProtocolTurn(), []);
    const hook = options.hooks?.PreToolUse?.[0]?.hooks[0];
    assert.ok(hook, "the options have no PreToolUse hook");
    const ask = async (tool: string, agent?: string) => {
      const input = { hook_event_name: "PreToolUse", session_id: "s", transcript_path: "t", cwd: ROOT, tool_name: tool, tool_input: {}, tool_use_id: `toolu_${tool}`, ...(agent ? { agent_id: agent, agent_type: "general-purpose" } : {}) };
      const answer = (await hook(input as HookInput, `toolu_${tool}`, { signal: new AbortController().signal })) as SyncHookJSONOutput;
      const out = answer.hookSpecificOutput as { permissionDecision?: string; permissionDecisionReason?: string } | undefined;
      return { decision: out?.permissionDecision, reason: out?.permissionDecisionReason };
    };
    assert.deepEqual(await ask("mcp__sous__report", "agent-1"), { decision: "deny", reason: SUBAGENT });
    assert.deepEqual(await ask("mcp__sous__start", "agent-1"), { decision: "deny", reason: SUBAGENT });
    assert.deepEqual(await ask("mcp__sous__say", "agent-1"), { decision: undefined, reason: undefined });
    assert.deepEqual(await ask("mcp__sous__report"), { decision: undefined, reason: undefined });
  });
});
