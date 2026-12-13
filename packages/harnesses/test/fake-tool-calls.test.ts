// The stand-in programs' scripted tool calls and stop hooks: a rule's calls go to an MCP server
// over HTTP, Codex asks the client before a call its config does not approve, and a Stop hook
// that blocks makes the turn go on. Each test starts a small MCP server of its own, which records
// what it got. A step runs through the adapters where they can, and through the SDK or JSON-RPC
// on stdio where they cannot yet (a Stop hook, Codex's approval settings, a closed server).
// test/fakes/lib.mjs documents each rule. The last two groups hold the stand-ins to what the
// real programs do where a test on the fake must fail as it would on the real program: the text a
// Stop hook's continuation rule sees, the names of Claude Code's built-in tools, the tool_result
// of a refused call, the discover fallback, dontAsk, the Codex approval request, and a Stop hook
// that never lets the turn end. Spikes S4 and S5 in docs/features/engine-protocol/spikes/
// recorded what the real programs do.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { HookCallback, HookInput, SyncHookJSONOutput } from "@anthropic-ai/claude-agent-sdk";
import { createHarness } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";
import { TOKEN, mcpServer, closedUrl, logged, callLines, hookLines, REPORT, REPORT_DESCRIPTION, toolUses, toolResults, stopHook, sdkTurn, resultText, userTexts, Client } from "./helpers/fake-calls.js";

const ROOT = caseRoot("fake-tool-calls");

describe("the stand-ins' scripted tool calls", () => {
  test("claude makes a rule's calls to the step's http server with its headers, logs each reply, and answers", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = fakeCase(ROOT, "claude", [{ answer: "Fixed the sign.", calls: [REPORT, { tool: "fails", args: {} }] }]);
      const harness = createHarness("claude", c.options);
      const result = await harness.run(c.step({ prompt: "Fix the sign.", mcpServers: [{ name: "sous", type: "http", url: server.url, headers: { Authorization: TOKEN } }] }));
      assert.equal(result.text, "Fixed the sign.");
      assert.deepEqual(server.calls(), [
        { tool: "report", args: REPORT.args, auth: TOKEN },
        { tool: "fails", args: {}, auth: TOKEN },
      ]);
      const methods = server.got.map((entry) => entry.method);
      assert.deepEqual(methods.slice(0, 4), ["server/discover", "initialize", "notifications/initialized", "tools/list"]);
      assert.equal(server.got.at(-1)?.session, "session-1");
      assert.deepEqual(callLines(c.lines()), [
        { ...REPORT, reply: { text: "Recorded report.", isError: false } },
        { tool: "fails", args: {}, reply: { text: "Recorded fails.", isError: true } },
      ]);
      assert.deepEqual(hookLines(c.lines()), []);
    } finally {
      await server.close();
    }
  });

  test("claude reads a server from --mcp-config as a file, logs a refused call's status and a closed server's error, and goes on", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = fakeCase(ROOT, "claude", [
        {
          answer: "Went on.",
          calls: [{ tool: "report", args: { status: "working" }, server: "wrong" }, { tool: "report", args: {}, server: "gone" }, { tool: "report", args: {}, server: "missing" }, REPORT],
        },
      ]);
      const config = join(c.dir, "mcp.json");
      const servers = {
        sous: { type: "http", url: server.url, headers: { Authorization: TOKEN } },
        wrong: { type: "http", url: server.url, headers: { Authorization: "Bearer other" } },
        gone: { type: "http", url: await closedUrl() },
      };
      writeFileSync(config, JSON.stringify({ mcpServers: servers }));
      const messages = await sdkTurn(c.step({ prompt: "x" }).cwd, "Do it.", { extraArgs: { "mcp-config": config } });
      assert.equal(resultText(messages), "Went on.");
      const calls = callLines(c.lines());
      assert.deepEqual(
        calls.map((call) => call.server ?? "sous"),
        ["wrong", "gone", "missing", "sous"],
      );
      assert.deepEqual(calls[0]?.reply, { status: 403 });
      assert.equal(typeof calls[1]?.reply.error, "string");
      assert.match(calls[2]?.reply.error ?? "", /missing/);
      assert.deepEqual(calls[3]?.reply, { text: "Recorded report.", isError: false });
      assert.deepEqual(server.calls(), [{ tool: "report", args: REPORT.args, auth: TOKEN }]);
      // The model sees each call and its result.
      const used = messages.flatMap((message) => (message.type === "assistant" ? message.message.content : [])).filter((block) => block.type === "tool_use");
      assert.deepEqual(
        used.map((block) => block.name),
        ["mcp__wrong__report", "mcp__gone__report", "mcp__missing__report", "mcp__sous__report"],
      );
    } finally {
      await server.close();
    }
  });

  test("codex asks the client about a call to a server with no approval setting, and calls only when the client accepts", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = fakeCase(ROOT, "codex", [{ answer: "Fixed the sign.", calls: [REPORT] }]);
      const harness = createHarness("codex", c.options);
      const sous = { name: "sous", type: "http" as const, url: server.url, headers: { Authorization: TOKEN } };
      const accepted = await harness.run(c.step({ prompt: "Fix the sign.", mcpServers: [sous] }));
      assert.equal(accepted.text, "Fixed the sign.");
      assert.deepEqual(server.calls(), [{ tool: "report", args: REPORT.args, auth: TOKEN }]);
      assert.deepEqual(callLines(c.lines()), [{ ...REPORT, approval: { action: "accept", content: null, _meta: null }, reply: { text: "Recorded report.", isError: false } }]);
      // An allow list without the tool makes the adapter decline the request.
      const declined = await harness.run(c.step({ prompt: "Fix the sign.", mcpServers: [sous], tools: { allow: ["Bash"] } }));
      assert.equal(declined.text, "Fixed the sign.");
      assert.equal(server.calls().length, 1);
      const second = callLines(c.lines())[1];
      assert.equal(second?.approval?.action, "decline");
      assert.match(second?.reply.error ?? "", /cancelled/);
      // Full access approves every MCP call by itself, as 0.169.0 does.
      await harness.run(c.step({ prompt: "Fix the sign.", mcpServers: [sous], mode: "agent-full-access" }));
      assert.equal(server.calls().length, 2);
      assert.equal(callLines(c.lines())[2]?.approval, undefined);
    } finally {
      await server.close();
    }
  });

  test("a rule with no calls on a server named sous calls handoff with the turn's text, or Done. for an empty text, on claude and on codex", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const sous = { name: "sous", type: "http" as const, url: server.url, headers: { Authorization: TOKEN } };
      for (const id of ["claude", "codex"] as const) {
        const c = fakeCase(ROOT, id, [
          { match: "^Fix", answer: "Fixed the sign." },
          { match: "^Tidy", answer: "" },
        ]);
        const harness = createHarness(id, c.options);
        assert.equal((await harness.run(c.step({ prompt: "Fix the sign.", mcpServers: [sous] }))).text, "Fixed the sign.");
        await harness.run(c.step({ prompt: "Tidy up.", mcpServers: [sous] }));
        assert.deepEqual(
          callLines(c.lines()).map((call) => ({ tool: call.tool, args: call.args })),
          [
            { tool: "handoff", args: { message: "Fixed the sign." } },
            { tool: "handoff", args: { message: "Done." } },
          ],
          id,
        );
      }
      assert.deepEqual(
        server.calls().map((call) => call.tool),
        ["handoff", "handoff", "handoff", "handoff"],
      );
    } finally {
      await server.close();
    }
  });

  test("codex asks nothing about a server or a tool set to approve, reads -c overrides and a bearer token variable, and refuses under never", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = fakeCase(ROOT, "codex", [{ answer: "Done.", calls: [REPORT, { tool: "report", args: { n: 2 }, server: "other" }] }]);
      const args = ["-c", `mcp_servers.sous.url=${JSON.stringify(server.url)}`, "-c", 'mcp_servers.sous.bearer_token_env_var="SOUS_TEST_TOKEN"', "-c", 'mcp_servers.sous.default_tools_approval_mode="approve"'];
      const client = await Client.open(join(c.dir, "account"), args, { SOUS_TEST_TOKEN: "tok-1234" });
      try {
        const other = { url: server.url, http_headers: { Authorization: TOKEN }, tools: { report: { approval_mode: "approve" } } };
        const threadId = await client.thread({ cwd: c.step({ prompt: "x" }).cwd, config: { mcp_servers: { other } } });
        await client.turn(threadId, "Report.");
        assert.deepEqual(client.requests, []);
        assert.deepEqual(server.calls(), [
          { tool: "report", args: REPORT.args, auth: TOKEN },
          { tool: "report", args: { n: 2 }, auth: TOKEN },
        ]);
        assert.deepEqual(
          callLines(c.lines()).map((call) => call.reply),
          [
            { text: "Recorded report.", isError: false },
            { text: "Recorded report.", isError: false },
          ],
        );
        // Without the setting, never with a sandbox refuses the call, and nobody is asked.
        const plain = await client.thread({ cwd: c.step({ prompt: "x" }).cwd, config: { mcp_servers: { other: { url: server.url, http_headers: { Authorization: TOKEN } } } } });
        await client.turn(plain, "Report.", { approvalPolicy: "never", sandboxPolicy: { type: "readOnly", networkAccess: false } });
        assert.deepEqual(client.requests, []);
        assert.equal(server.calls().length, 3);
        assert.match(callLines(c.lines())[3]?.reply.error ?? "", /approval policy is never/);
        const failed = client.notes.filter((note) => note.method === "item/completed" && (note.params.item as { type: string }).type === "mcpToolCall").at(-1);
        assert.equal((failed?.params.item as { status: string }).status, "failed");
      } finally {
        client.close();
      }
    } finally {
      await server.close();
    }
  });
});

describe("what the stand-ins' calls tell the server", () => {
  test("claude opens with server/discover, falls back to initialize on its 400, and names each call's tool_use in _meta", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = fakeCase(ROOT, "claude", [{ answer: "Done.", calls: [REPORT, { tool: "report", args: { status: "working" } }] }]);
      const mcpServers = { sous: { type: "http" as const, url: server.url, headers: { Authorization: TOKEN } } };
      const messages = await sdkTurn(c.step({ prompt: "x" }).cwd, "Do it.", { mcpServers, mcpServersDelivery: "initialize" });
      assert.equal(resultText(messages), "Done.");
      const methods = server.got.map((entry) => entry.method);
      assert.deepEqual(methods, ["server/discover", "initialize", "notifications/initialized", "tools/list", "tools/call", "tools/call"]);
      const ids = toolUses(messages).map((block) => block.id);
      assert.equal(ids.length, 2);
      assert.deepEqual(
        server.metas().map((meta) => meta?.["claudecode/toolUseId"]),
        ids,
      );
      // The tool_use frames of the step's own calls have no parent.
      const frames = messages.filter((message) => message.type === "assistant" && message.message.content.some((block) => block.type === "tool_use"));
      assert.deepEqual(
        frames.map((message) => (message.type === "assistant" ? message.parent_tool_use_id : undefined)),
        [null, null],
      );
    } finally {
      await server.close();
    }
  });

  test("codex sends no server/discover, and its tools/call carries the call, thread and turn ids in _meta as 0.169.0 does", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = fakeCase(ROOT, "codex", [{ answer: "Done.", calls: [REPORT] }]);
      const client = await Client.open(join(c.dir, "account"), [], { SOUS_TEST_TOKEN: "tok-1234" });
      try {
        const sous = { url: server.url, bearer_token_env_var: "SOUS_TEST_TOKEN", default_tools_approval_mode: "approve" };
        const threadId = await client.thread({ cwd: c.step({ prompt: "x" }).cwd, config: { mcp_servers: { sous } } });
        await client.turn(threadId, "Report.");
        assert.deepEqual(
          server.got.map((entry) => entry.method),
          ["initialize", "notifications/initialized", "tools/list", "tools/call"],
        );
        const turnId = (client.notes.find((note) => note.method === "turn/started")?.params.turn as { id: string }).id;
        const item = client.notes.find((note) => note.method === "item/started" && (note.params.item as { type: string }).type === "mcpToolCall")?.params.item as { id: string };
        // The shape a live 0.169.0 run recorded: the item's id as callId, the thread's id at the
        // top and in snake case inside x-codex-turn-metadata, with the turn's id there.
        assert.match(item.id, /^exec-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
        const metas = server.metas();
        assert.equal(metas.length, 1);
        const meta = metas[0] as Record<string, unknown> & { "x-codex-turn-metadata": Record<string, unknown> };
        assert.deepEqual(Object.keys(meta).sort(), ["callId", "itemId", "progressToken", "sessionId", "threadId", "windowId", "x-codex-turn-metadata"]);
        assert.equal(meta.callId, item.id);
        assert.equal(meta.threadId, threadId);
        assert.equal(meta.sessionId, threadId);
        assert.equal(meta.windowId, `${threadId}:0`);
        assert.match(String(meta.itemId), /^ctc_[0-9a-f]+$/);
        assert.equal(meta.progressToken, 1);
        const turnMeta = meta["x-codex-turn-metadata"];
        assert.equal(turnMeta.thread_id, threadId);
        assert.equal(turnMeta.session_id, threadId);
        assert.equal(turnMeta.turn_id, turnId);
        assert.equal(turnMeta.codex_version, "0.169.0");
        assert.equal(turnMeta.user_input_requested_during_turn, false);
        assert.deepEqual(
          ["model", "reasoning_effort", "sandbox", "sandbox_mode", "turn_started_at_unix_ms"].filter((key) => !(key in turnMeta)),
          [],
        );
        assert.deepEqual(server.calls(), [{ tool: "report", args: REPORT.args, auth: TOKEN }]);
      } finally {
        client.close();
      }
    } finally {
      await server.close();
    }
  });
});

describe("the stand-ins' stop hooks", () => {
  test("claude calls the client's Stop hook, and a block makes the turn go on with the rule that matches its reason", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = fakeCase(ROOT, "claude", [
        { match: "^Fix", answer: "Fixed the sign.", calls: [] },
        { match: "not reported", answer: "Reported.", calls: [REPORT] },
      ]);
      const inputs: HookInput[] = [];
      const hook: HookCallback = async (input) => {
        inputs.push(input);
        const active = (input as { stop_hook_active: boolean }).stop_hook_active;
        return (active ? {} : { decision: "block", reason: "You have not reported. Call report." }) satisfies SyncHookJSONOutput;
      };
      const mcpServers = { sous: { type: "http" as const, url: server.url, headers: { Authorization: TOKEN } } };
      const messages = await sdkTurn(c.step({ prompt: "x" }).cwd, "Fix the sign.", { hooks: { Stop: [{ hooks: [hook] }] }, mcpServers, mcpServersDelivery: "initialize" });
      assert.equal(resultText(messages), "Reported.");
      assert.equal(messages.filter((message) => message.type === "result").length, 1);
      assert.deepEqual(
        inputs.map((input) => [input.hook_event_name, (input as { stop_hook_active: boolean }).stop_hook_active, (input as { last_assistant_message?: string }).last_assistant_message]),
        [
          ["Stop", false, "Fixed the sign."],
          ["Stop", true, "Reported."],
        ],
      );
      assert.ok(userTexts(messages).some((text) => text.includes("You have not reported. Call report.")));
      assert.deepEqual(server.calls(), [{ tool: "report", args: REPORT.args, auth: TOKEN }]);
      const lines = logged(c.lines());
      assert.deepEqual(
        hookLines(lines).map((line) => [line.active, line.blocked]),
        [
          [false, true],
          [true, false],
        ],
      );
      const continued = lines.find((line) => line.continued);
      assert.equal(continued?.rule, 1);
      assert.deepEqual(continued?.calls, [{ ...REPORT, reply: { text: "Recorded report.", isError: false } }]);
    } finally {
      await server.close();
    }
  });

  test("claude ends the turn when the Stop hook lets it, and a hook that always blocks cannot keep the turn going forever", async () => {
    const c = fakeCase(ROOT, "claude", [{ answer: "Fixed the sign." }]);
    let calls = 0;
    const allow: HookCallback = async () => {
      calls++;
      return {};
    };
    const once = await sdkTurn(c.step({ prompt: "x" }).cwd, "Fix the sign.", { hooks: { Stop: [{ hooks: [allow] }] } });
    assert.equal(resultText(once), "Fixed the sign.");
    assert.equal(calls, 1);
    assert.deepEqual(hookLines(c.lines()), [{ active: false, blocked: false, answer: {} }]);
    assert.equal(logged(c.lines()).filter((line) => line.continued).length, 0);

    const block: HookCallback = async () => ({ decision: "block", reason: "Keep going." });
    const looped = await sdkTurn(c.step({ prompt: "x" }).cwd, "Fix the sign.", { hooks: { Stop: [{ hooks: [block] }] } });
    assert.equal(looped.filter((message) => message.type === "result").length, 1);
    const blocks = hookLines(c.lines()).slice(1);
    assert.ok(blocks.length > 1 && blocks.every((line) => line.blocked));
    assert.equal(blocks.at(-1)?.ignored, true);
  });

  test("codex runs a thread's Stop hook command under bypass_hook_trust, and a block goes on in the same turn", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = fakeCase(ROOT, "codex", [
        { match: "^Fix", answer: "Fixed the sign.", calls: [] },
        { match: "not reported", answer: "Reported.", calls: [REPORT] },
      ]);
      const hook = stopHook(c.dir);
      const client = await Client.open(join(c.dir, "account"));
      try {
        const sous = { url: server.url, http_headers: { Authorization: TOKEN }, default_tools_approval_mode: "approve" };
        const threadId = await client.thread({ cwd: c.step({ prompt: "x" }).cwd, config: { mcp_servers: { sous }, hooks: hook.config, bypass_hook_trust: true } });
        await client.turn(threadId, "Fix the sign.");
        const notes = client.notes;
        assert.equal(notes.filter((note) => note.method === "turn/completed").length, 1);
        const completed = notes.filter((note) => note.method === "hook/completed").map((note) => note.params.run as { status: string; eventName: string; entries: { kind: string; text: string }[] });
        assert.deepEqual(
          completed.map((run) => [run.eventName, run.status]),
          [
            ["stop", "blocked"],
            ["stop", "completed"],
          ],
        );
        assert.deepEqual(completed[0]?.entries, [{ kind: "feedback", text: hook.reason }]);
        assert.equal(notes.filter((note) => note.method === "hook/started").length, 2);
        const items = notes.filter((note) => note.method === "item/completed").map((note) => note.params.item as { type: string; text?: string; fragments?: { text: string }[] });
        assert.deepEqual(
          items.filter((item) => item.type === "agentMessage" || item.type === "hookPrompt").map((item) => item.text ?? item.fragments?.map((fragment) => fragment.text).join("")),
          ["Fixed the sign.", hook.reason, "Reported."],
        );
        const turnIds = new Set(notes.filter((note) => note.method === "item/completed").map((note) => note.params.turnId));
        assert.equal(turnIds.size, 1);
        const inputs = hook.inputs();
        assert.deepEqual(
          inputs.map((input) => [input.hook_event_name, input.session_id, input.stop_hook_active, input.last_assistant_message]),
          [
            ["Stop", threadId, false, "Fixed the sign."],
            ["Stop", threadId, true, "Reported."],
          ],
        );
        assert.deepEqual(server.calls(), [{ tool: "report", args: REPORT.args, auth: TOKEN }]);
        const lines = logged(c.lines());
        assert.deepEqual(
          hookLines(lines).map((line) => [line.active, line.blocked]),
          [
            [false, true],
            [true, false],
          ],
        );
        const continued = lines.find((line) => line.continued);
        assert.equal(continued?.prompt, hook.reason);
        assert.deepEqual(continued?.calls, [{ ...REPORT, reply: { text: "Recorded report.", isError: false } }]);
      } finally {
        client.close();
      }
    } finally {
      await server.close();
    }
  });

  test("codex does not run a thread's Stop hook without bypass_hook_trust", async () => {
    const c = fakeCase(ROOT, "codex", [{ answer: "Fixed the sign." }]);
    const hook = stopHook(c.dir);
    const client = await Client.open(join(c.dir, "account"));
    try {
      const threadId = await client.thread({ cwd: c.step({ prompt: "x" }).cwd, config: { hooks: hook.config } });
      await client.turn(threadId, "Fix the sign.");
      assert.deepEqual(hook.inputs(), []);
      assert.equal(client.notes.filter((note) => note.method.startsWith("hook/")).length, 0);
      assert.deepEqual(hookLines(c.lines()), []);
    } finally {
      client.close();
    }
  });
});

describe("the claude stand-in's PreToolUse hook", () => {
  test("claude runs a rule's built-in calls when no hook is registered: Write writes its file and Read reads it", async () => {
    const c = fakeCase(ROOT, "claude", [{ answer: "Wrote it.", calls: [{ tool: "Write", args: { file_path: "notes.txt", content: "plum" } }, { tool: "Read", args: { file_path: "notes.txt" } }] }]);
    const cwd = c.step({ prompt: "x" }).cwd;
    const messages = await sdkTurn(cwd, "Write the notes.");
    assert.equal(resultText(messages), "Wrote it.");
    assert.equal(readFileSync(join(cwd, "notes.txt"), "utf8"), "plum");
    assert.deepEqual(
      callLines(c.lines()).map((call) => [call.tool, call.reply.isError, call.reply.text !== undefined]),
      [
        ["Write", false, true],
        ["Read", false, true],
      ],
    );
    assert.match(callLines(c.lines())[1]?.reply.text ?? "", /plum/);
    assert.deepEqual(
      toolUses(messages).map((block) => block.name),
      ["Write", "Read"],
    );
  });

  test("claude asks a registered PreToolUse hook before each scripted call, and a deny refuses the call", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = fakeCase(ROOT, "claude", [
        {
          answer: "Done.",
          tool: "echo hi",
          calls: [{ tool: "Write", args: { file_path: "out.txt", content: "x" } }, REPORT, { tool: "Agent", args: { description: "look", prompt: "Look around." } }, { tool: "ToolSearch", args: { query: "report" } }],
        },
      ]);
      const cwd = c.step({ prompt: "x" }).cwd;
      const seen: { tool: string; input: unknown; id?: string; event: string }[] = [];
      const guard: HookCallback = async (input, toolUseId) => {
        const pre = input as { hook_event_name: string; tool_name: string; tool_input: unknown };
        seen.push({ event: pre.hook_event_name, tool: pre.tool_name, input: pre.tool_input, id: toolUseId });
        if (pre.tool_name !== "Write") return {};
        return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "Write is not in the step's tools." } };
      };
      const mcpServers = { sous: { type: "http" as const, url: server.url, headers: { Authorization: TOKEN } } };
      const messages = await sdkTurn(cwd, "Do it.", { hooks: { PreToolUse: [{ hooks: [guard] }] }, mcpServers, mcpServersDelivery: "initialize", permissionMode: "bypassPermissions" });
      assert.equal(resultText(messages), "Done.");
      assert.deepEqual(
        seen.map((entry) => [entry.event, entry.tool]),
        [
          ["PreToolUse", "Bash"],
          ["PreToolUse", "Write"],
          ["PreToolUse", "mcp__sous__report"],
          ["PreToolUse", "Agent"],
          ["PreToolUse", "ToolSearch"],
        ],
      );
      assert.deepEqual(seen[2]?.input, REPORT.args);
      // Each hook call names the tool_use the model wrote.
      const used = toolUses(messages);
      assert.deepEqual(
        seen.map((entry) => entry.id),
        used.map((block) => block.id),
      );
      // The denied Write did not run, and the model saw why.
      assert.equal(existsSync(join(cwd, "out.txt")), false);
      const writeId = used.find((block) => block.name === "Write")?.id;
      const writeResult = toolResults(messages).find((block) => block.tool_use_id === writeId);
      assert.equal(writeResult?.is_error, true);
      assert.match(String(writeResult?.content), /Write is not in the step's tools/);
      const result = messages.find((message) => message.type === "result");
      assert.deepEqual(
        result?.type === "result" ? result.permission_denials.map((denial) => denial.tool_name) : undefined,
        ["Write"],
      );
      // The allowed calls ran.
      assert.deepEqual(server.calls(), [{ tool: "report", args: REPORT.args, auth: TOKEN }]);
      const calls = callLines(c.lines());
      assert.deepEqual(
        calls.map((call) => [call.tool, call.reply.refused !== undefined]),
        [
          ["Write", true],
          ["report", false],
          ["Agent", false],
          ["ToolSearch", false],
        ],
      );
      assert.match(calls[0]?.reply.refused ?? "", /Write is not in the step's tools/);
      const pre = logged(c.lines()).filter((line) => line.preToolUse).map((line) => line.preToolUse!);
      assert.deepEqual(
        pre.map((entry) => [entry.tool, entry.denied]),
        [
          ["Bash", false],
          ["Write", true],
          ["mcp__sous__report", false],
          ["Agent", false],
          ["ToolSearch", false],
        ],
      );
    } finally {
      await server.close();
    }
  });

  test("claude asks only the PreToolUse hooks whose matcher fits the tool, and a block decision refuses too", async () => {
    const c = fakeCase(ROOT, "claude", [{ answer: "Done.", calls: [{ tool: "Read", args: { file_path: "missing.txt" } }, { tool: "Write", args: { file_path: "out.txt", content: "x" } }] }]);
    const cwd = c.step({ prompt: "x" }).cwd;
    const seen: string[] = [];
    const block: HookCallback = async (input) => {
      seen.push((input as { tool_name: string }).tool_name);
      return { decision: "block", reason: "No writing." };
    };
    const messages = await sdkTurn(cwd, "Do it.", { hooks: { PreToolUse: [{ matcher: "Write|Edit", hooks: [block] }] } });
    assert.equal(resultText(messages), "Done.");
    assert.deepEqual(seen, ["Write"]);
    assert.equal(existsSync(join(cwd, "out.txt")), false);
    const calls = callLines(c.lines());
    assert.equal(calls[0]?.reply.isError, true);
    assert.match(calls[1]?.reply.refused ?? "", /No writing/);
  });
});

describe("the claude stand-in as Claude Code 2.1.332", () => {
  test("a Stop hook's continuation rule matches the feedback text the model sees, and the log keeps it as the prompt", async () => {
    const c = fakeCase(ROOT, "claude", [{ match: "^Fix", answer: "Fixed." }, { match: "^Stop hook feedback:\\n", answer: "Saw the feedback." }, { answer: "Fallback." }]);
    let blocked = false;
    const reason = "You have not reported to sous in this turn.";
    const hook: HookCallback = async () => (blocked ? {} : ((blocked = true), { decision: "block", reason }));
    const messages = await sdkTurn(c.step({ prompt: "x" }).cwd, "Fix the sign.", { hooks: { Stop: [{ hooks: [hook] }] } });
    assert.equal(resultText(messages), "Saw the feedback.");
    const continued = logged(c.lines()).find((line) => line.continued);
    assert.equal(continued?.rule, 1);
    assert.equal(continued?.prompt, `Stop hook feedback:\n${reason}`);
  });

  test("a call to any built-in tool keeps its own name: no mcp__ prefix and no MCP request", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const names = ["Agent", "Task", "SubagentHandback", "Skill", "ToolSearch", "Glob", "Grep", "WebFetch", "WebSearch", "TodoWrite", "AskUserQuestion", "NotebookEdit", "EnterPlanMode", "ExitPlanMode", "SendMessage", "Monitor"];
      const c = fakeCase(ROOT, "claude", [{ answer: "Done.", calls: names.map((tool) => ({ tool, args: {} })) }]);
      const seen: string[] = [];
      const hook: HookCallback = async (input: HookInput) => {
        seen.push((input as { tool_name: string }).tool_name);
        return {};
      };
      const mcpServers = { sous: { type: "http" as const, url: server.url, headers: { Authorization: TOKEN } } };
      const messages = await sdkTurn(c.step({ prompt: "x" }).cwd, "Do it.", { hooks: { PreToolUse: [{ hooks: [hook] }] }, permissionMode: "bypassPermissions", mcpServers, mcpServersDelivery: "initialize" });
      assert.equal(resultText(messages), "Done.");
      assert.deepEqual(seen, names);
      assert.deepEqual(
        toolUses(messages).map((block) => block.name),
        names,
      );
      assert.deepEqual(server.got, []);
      assert.deepEqual(
        callLines(c.lines()).map((call) => [call.tool, call.reply.text]),
        names.map((tool) => [tool, "Done."]),
      );
    } finally {
      await server.close();
    }
  });

  test("a call a PreToolUse hook denies gets the tool_result \"PreToolUse:<tool> hook error: <reason>\"", async () => {
    const c = fakeCase(ROOT, "claude", [{ answer: "Done.", tool: "echo hi", calls: [{ tool: "Write", args: { file_path: "out.txt", content: "x" } }] }]);
    const hook: HookCallback = async (input: HookInput) => ({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `${(input as { tool_name: string }).tool_name} is not on the step's allow list.` },
    });
    const messages = await sdkTurn(c.step({ prompt: "x" }).cwd, "Do it.", { hooks: { PreToolUse: [{ hooks: [hook] }] }, permissionMode: "bypassPermissions" });
    const ids = new Map(toolUses(messages).map((block) => [block.id, block.name]));
    assert.deepEqual(
      toolResults(messages).map((block) => [ids.get(block.tool_use_id), block.content, block.is_error]),
      [
        ["Bash", "PreToolUse:Bash hook error: Bash is not on the step's allow list.", true],
        ["Write", "PreToolUse:Write hook error: Write is not on the step's allow list.", true],
      ],
    );
  });

  test("server/discover falls back to initialize after a 403, and ends the call after a 404", async () => {
    const forbidden = await mcpServer(undefined, { status: 403 });
    const missing = await mcpServer(undefined, { status: 404 });
    try {
      const c = fakeCase(ROOT, "claude", [{ answer: "Done.", calls: [{ ...REPORT, server: "forbidden" }, { ...REPORT, server: "missing" }] }]);
      const mcpServers = { forbidden: { type: "http" as const, url: forbidden.url }, missing: { type: "http" as const, url: missing.url } };
      const messages = await sdkTurn(c.step({ prompt: "x" }).cwd, "Do it.", { mcpServers, mcpServersDelivery: "initialize" });
      assert.equal(resultText(messages), "Done.");
      assert.deepEqual(
        forbidden.got.map((entry) => entry.method),
        ["server/discover", "initialize"],
      );
      assert.deepEqual(
        missing.got.map((entry) => entry.method),
        ["server/discover"],
      );
      assert.deepEqual(
        callLines(c.lines()).map((call) => call.reply),
        [{ status: 403 }, { status: 404 }],
      );
    } finally {
      await forbidden.close();
      await missing.close();
    }
  });

  test("dontAsk denies an MCP tool that allowedTools does not name, and runs it when allowedTools names its server or the tool", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = fakeCase(ROOT, "claude", [{ answer: "Done.", calls: [REPORT] }]);
      const cwd = c.step({ prompt: "x" }).cwd;
      const mcpServers = { sous: { type: "http" as const, url: server.url, headers: { Authorization: TOKEN } } };
      const denied = await sdkTurn(cwd, "Do it.", { mcpServers, mcpServersDelivery: "initialize", permissionMode: "dontAsk", allowedTools: ["Read"] });
      const message = "Permission to use mcp__sous__report has been denied because Claude Code is running in don't ask mode";
      assert.deepEqual(
        toolResults(denied).map((block) => [block.content, block.is_error]),
        [[message, true]],
      );
      const result = denied.find((entry) => entry.type === "result");
      assert.deepEqual(
        result?.type === "result" ? result.permission_denials.map((denial) => denial.tool_name) : undefined,
        ["mcp__sous__report"],
      );
      assert.deepEqual(server.calls(), []);
      assert.deepEqual(
        callLines(c.lines()).map((call) => call.reply),
        [{ refused: message }],
      );

      await sdkTurn(cwd, "Do it.", { mcpServers, mcpServersDelivery: "initialize", permissionMode: "dontAsk", allowedTools: ["mcp__sous"] });
      await sdkTurn(cwd, "Do it.", { mcpServers, mcpServersDelivery: "initialize", permissionMode: "dontAsk", allowedTools: ["mcp__sous__report"] });
      assert.equal(server.calls().length, 2);
    } finally {
      await server.close();
    }
  });

  test("dontAsk denies Write and a Bash touch that allowedTools does not name, runs Read and a Bash echo, and runs all four when allowedTools names Write and Bash", async () => {
    const calls = [
      { tool: "Write", args: { file_path: "made.txt", content: "x" } },
      { tool: "Bash", args: { command: "touch bash-made.txt" } },
      { tool: "Bash", args: { command: "echo bash-hello" } },
      { tool: "Read", args: { file_path: "seen.txt" } },
    ];
    const c = fakeCase(ROOT, "claude", [{ answer: "Done.", calls }]);
    const cwd = c.step({ prompt: "x" }).cwd;
    writeFileSync(join(cwd, "seen.txt"), "seen");
    const denied = await sdkTurn(cwd, "Do it.", { permissionMode: "dontAsk", allowedTools: ["mcp__sous"] });
    const words = (tool: string) => `Permission to use ${tool} has been denied because Claude Code is running in don't ask mode`;
    assert.deepEqual(
      toolResults(denied).map((block) => [block.content, block.is_error]),
      [
        [words("Write"), true],
        [words("Bash"), true],
        ["bash-hello\n", false],
        ["seen", false],
      ],
    );
    const result = denied.find((entry) => entry.type === "result");
    assert.deepEqual(
      result?.type === "result" ? result.permission_denials.map((denial) => denial.tool_name) : undefined,
      ["Write", "Bash"],
    );
    assert.equal(existsSync(join(cwd, "made.txt")), false);
    assert.equal(existsSync(join(cwd, "bash-made.txt")), false);

    const allowed = await sdkTurn(cwd, "Do it.", { permissionMode: "dontAsk", allowedTools: ["Write", "Bash"] });
    assert.deepEqual(
      toolResults(allowed).map((block) => block.is_error),
      [false, false, false, false],
    );
    assert.equal(existsSync(join(cwd, "made.txt")), true);
    assert.equal(existsSync(join(cwd, "bash-made.txt")), true);
  });

  test("a Stop hook that blocks past the fake's cap fails the turn with an error that names the cap", async () => {
    const c = fakeCase(ROOT, "claude", [{ answer: "Fixed the sign." }]);
    const block: HookCallback = async () => ({ decision: "block", reason: "Keep going." });
    const messages = await sdkTurn(c.step({ prompt: "x" }).cwd, "Fix the sign.", { hooks: { Stop: [{ hooks: [block] }] } });
    const results = messages.filter((message) => message.type === "result");
    assert.equal(results.length, 1);
    const result = results[0];
    assert.equal(result?.type === "result" && result.is_error, true);
    assert.equal(result?.type === "result" && result.subtype, "error_during_execution");
    assert.match(result?.type === "result" && result.subtype !== "success" ? result.errors.join("\n") : "", /Stop hook blocked the stop 4 times.*cap of 3/);
  });
});

describe("the codex stand-in as Codex 0.169.0", () => {
  test("the approval request for a call carries the tool's name, description, params and persist in _meta, as spike S5 recorded", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = fakeCase(ROOT, "codex", [{ answer: "Done.", calls: [REPORT] }]);
      const client = await Client.open(join(c.dir, "account"), [], { SOUS_TEST_TOKEN: "tok-1234" });
      try {
        const sous = { url: server.url, bearer_token_env_var: "SOUS_TEST_TOKEN" };
        const threadId = await client.thread({ cwd: c.step({ prompt: "x" }).cwd, config: { mcp_servers: { sous } } });
        await client.turn(threadId, "Report.");
        const asked = client.requests.filter((request) => request.method === "mcpServer/elicitation/request");
        assert.equal(asked.length, 1);
        assert.deepEqual(asked[0]?.params._meta, {
          codex_approval_kind: "mcp_tool_call",
          persist: ["session", "always"],
          tool_name: "report",
          tool_description: REPORT_DESCRIPTION,
          tool_params: REPORT.args,
          tool_params_display: [
            { name: "status", value: "done", display_name: "status" },
            { name: "result", value: { fixed: true }, display_name: "result" },
          ],
        });
        assert.equal(asked[0]?.params.message, 'Allow the sous MCP server to run tool "report"?');
      } finally {
        client.close();
      }
    } finally {
      await server.close();
    }
  });

  test("a Stop hook that blocks past the fake's cap fails the turn with an error that names the cap", async () => {
    const c = fakeCase(ROOT, "codex", [{ answer: "Fixed the sign." }]);
    const client = await Client.open(join(c.dir, "account"));
    try {
      const hooks = { Stop: [{ hooks: [{ type: "command", command: `echo '{"decision":"block","reason":"Keep going."}'`, timeout: 30 }] }] };
      const threadId = await client.thread({ cwd: c.step({ prompt: "x" }).cwd, config: { hooks, bypass_hook_trust: true } });
      await client.turn(threadId, "Fix the sign.");
      const completed = client.notes.find((note) => note.method === "turn/completed")?.params.turn as { status: string; error: { message: string } | null };
      assert.equal(completed.status, "failed");
      assert.match(completed.error?.message ?? "", /Stop hook blocked the stop 4 times.*cap of 3/);
    } finally {
      client.close();
    }
  });
});
