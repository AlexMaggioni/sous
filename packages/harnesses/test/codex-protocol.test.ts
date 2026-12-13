// A Codex step with sous's endpoint: the sous server in the thread's config, approved ahead of
// time, with its token in the environment, sous's Stop hook command trusted by bypass_hook_trust,
// and the refused stops counted from Codex's hook/completed notifications. Each case runs the
// adapter on the fake codex in test/fakes, which runs the hook command it is given. The fake logs
// what it reads to FAKE_DEBUG, so a case can see the thread's config as sous sent it.
// The hook command is the built dist/codex/stop-hook.js, so `pnpm build` comes first.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { newTally, tallyNotification } from "../src/codex/protocol.js";
import { createHarness } from "../src/index.js";
import type { HarnessFailure, HistoryEntry, Step } from "../src/types.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";
import { closedUrl, hookLines, logged, mcpServer, REPORT, TOKEN } from "./helpers/fake-calls.js";

const ROOT = caseRoot("codex-protocol");

interface SousServer {
  url: string;
  token: string;
  requests: { method?: string; params?: { turnId?: string }; auth?: string }[];
  calls: { tool: string; turnId?: string }[];
  close(): Promise<void>;
}
const { sousServer } = (await import(new URL("./helpers/mcp-server.mjs", import.meta.url).href)) as { sousServer: () => Promise<SousServer> };

type Protocol = NonNullable<Step["protocol"]>;

/** The session's token, as the test server's TOKEN header carries it. */
const SECRET = TOKEN.slice("Bearer ".length);
const WORDS = "You work as one step of a sous run. sous gives you the tool mcp__sous__report.";
const STOP = 'You have not reported to sous in this turn. Call mcp__sous__report with status "done" and your result, "working" if work is left, or "question" if you need the person. Then end your turn.';

const protocol = (url: string, fields: Partial<Protocol> = {}): Protocol => ({ url, token: SECRET, instructions: WORDS, ...fields });

/** A fake codex case that logs what the fake reads to its own FAKE_DEBUG file. */
function codexCase(rules: object[] = []) {
  const c = fakeCase(ROOT, "codex", rules);
  const debug = join(c.dir, "debug.log");
  process.env.FAKE_DEBUG = debug;
  const text = () => (existsSync(debug) ? readFileSync(debug, "utf8") : "");
  return {
    ...c,
    harness: createHarness("codex", c.options),
    /** Writes the person's own config.toml into the account folder, which is the step's CODEX_HOME. */
    configure: (toml: string) => writeFileSync(join(c.dir, "account", "config.toml"), toml),
    /** The JSON-RPC messages the fake read, each with its method and params. */
    read: () =>
      text()
        .split("\n")
        .flatMap((line) => {
          const match = /^codex \d+ in (.*)$/.exec(line);
          return match ? [JSON.parse(match[1]!) as { method?: string; params?: Record<string, unknown> }] : [];
        }),
    /** The argv lines the fake logged, one per process. */
    argv: () => text().split("\n").filter((line) => / argv /.test(line)),
  };
}

interface Opened {
  method: string;
  config: { mcp_servers?: Record<string, Record<string, unknown>>; hooks?: { Stop?: { hooks: { type: string; command: string; timeout: number }[] }[] }; bypass_hook_trust?: unknown };
}

/** The thread/start, thread/resume and thread/fork requests the fake read, with their config. */
const opened = (read: ReturnType<ReturnType<typeof codexCase>["read"]>): Opened[] =>
  read.filter((message) => message.method?.startsWith("thread/") && ["thread/start", "thread/resume", "thread/fork"].includes(message.method)).map((message) => ({ method: message.method!, config: (message.params?.config ?? {}) as Opened["config"] }));

/** The fake's turn lines, without the line of a handoff a turn made by itself. */
const turnLines = (lines: object[]) => lines.filter((line) => !("autoHandoff" in line)) as Array<{ mcpServers?: { name: string; transport: string }[]; developerInstructions?: string | null; prompt?: string }>;

describe("a Codex step with sous's endpoint", () => {
  test("puts mcp_servers.sous with approve and a bearer env var in thread/start's config", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = codexCase([{ answer: "Fixed the sign.", calls: [REPORT] }]);
      const history: HistoryEntry[] = [];
      const result = await c.harness.run(c.step({ prompt: "Fix the sign.", protocol: protocol(server.url) }), { history: (entry) => history.push(entry) });
      assert.equal(result.text, "Fixed the sign.");
      // The call reached the server with the token, so Codex read it from the variable it names.
      assert.deepEqual(server.calls(), [{ tool: "report", args: REPORT.args, auth: TOKEN }]);
      const [start, ...rest] = opened(c.read());
      assert.equal(start?.method, "thread/start");
      assert.deepEqual(rest, []);
      assert.deepEqual(start?.config.mcp_servers, { sous: { url: server.url, bearer_token_env_var: "SOUS_TOKEN", default_tools_approval_mode: "approve" } });
      assert.deepEqual(turnLines(c.lines())[0]?.mcpServers, [{ name: "sous", transport: "http" }]);
      // The token is in no argument, no message the program read, and no history entry.
      assert.ok(c.argv().length > 0);
      for (const line of c.argv()) assert.ok(!line.includes(SECRET), line);
      for (const message of c.read()) assert.ok(!JSON.stringify(message).includes(SECRET), JSON.stringify(message));
      for (const entry of history) assert.ok(!entry.text.includes(SECRET), entry.text);
    } finally {
      await server.close();
    }
  });

  test("sends bypass_hook_trust on thread/start, thread/resume and thread/fork", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = codexCase([{ answer: "Done." }]);
      const given = protocol(server.url, { stopHook: STOP });
      const first = await c.harness.run(c.step({ prompt: "Start.", protocol: given }));
      await c.harness.run(c.step({ prompt: "Resume.", resume: first.sessionId, protocol: given }));
      await c.harness.run(c.step({ prompt: "Fork.", resume: first.sessionId, fork: true, protocol: given }));
      const threads = opened(c.read());
      assert.deepEqual(
        threads.map((thread) => thread.method),
        ["thread/start", "thread/resume", "thread/fork"],
      );
      for (const thread of threads) {
        assert.equal(thread.config.bypass_hook_trust, true, thread.method);
        const hooks = thread.config.hooks?.Stop?.flatMap((group) => group.hooks) ?? [];
        assert.equal(hooks.length, 1, thread.method);
        assert.equal(hooks[0]?.type, "command");
        assert.equal(hooks[0]?.timeout, 30);
        // The hook's address and token reach it through the environment, never through its text.
        assert.match(hooks[0]?.command ?? "", /^".+" ".+stop-hook\.js"$/);
        assert.ok(!hooks[0]?.command.includes(SECRET));
        assert.ok(!hooks[0]?.command.includes(server.url));
      }
    } finally {
      await server.close();
    }
  });

  test("counts a blocked hook/completed as one refused stop", async () => {
    const server = await sousServer();
    try {
      const c = codexCase([
        { match: "^You have not reported", answer: "Reported now.", calls: [] },
        { answer: "First answer.", calls: [] },
      ]);
      const result = await c.harness.run(c.step({ prompt: "Fix the sign.", protocol: protocol(server.url, { token: server.token, stopHook: STOP }) }));
      assert.equal(result.refusedStops, 1);
      assert.equal(result.text, "Reported now.");
      // The hook asked the endpoint once, with the session's token, and refused with the step's words.
      const asked = server.requests.filter((entry) => entry.method === "sous/turnReported");
      assert.equal(asked.length, 1);
      assert.equal(asked[0]?.auth, `Bearer ${server.token}`);
      assert.equal(typeof asked[0]?.params?.turnId, "string");
      assert.deepEqual(
        hookLines(c.lines()).map((line) => [line.active, line.blocked, line.answer]),
        [
          [false, true, { decision: "block", reason: STOP }],
          [true, false, null],
        ],
      );
      assert.equal(logged(c.lines()).find((line) => line.continued)?.prompt, STOP);
    } finally {
      await server.close();
    }
  });

  test("blocks a stop with no report, then passes", async () => {
    const server = await sousServer();
    try {
      const c = codexCase([
        { match: "^You have not reported", answer: "Reported now.", calls: [REPORT] },
        { match: "^Report at once", answer: "Reported at once.", calls: [REPORT] },
        { answer: "First answer.", calls: [] },
      ]);
      const given = protocol(server.url, { token: server.token, stopHook: STOP });
      const late = await c.harness.run(c.step({ prompt: "Fix the sign.", protocol: given }));
      assert.equal(late.text, "Reported now.");
      assert.equal(late.refusedStops, 1);
      // The endpoint said the turn had no report, so the hook refused; the continuation reported in
      // the same turn, and the next stop passed.
      const asked = () => server.requests.filter((entry) => entry.method === "sous/turnReported");
      assert.equal(asked().length, 1);
      assert.equal(asked()[0]?.auth, `Bearer ${server.token}`);
      assert.equal(server.calls.length, 1);
      assert.equal(server.calls[0]?.turnId, asked()[0]?.params?.turnId);
      assert.deepEqual(
        hookLines(c.lines()).map((line) => [line.active, line.blocked]),
        [
          [false, true],
          [true, false],
        ],
      );
      // A turn that reported before it stopped passes at the first stop, and counts no refused stop.
      const prompt = await c.harness.run(c.step({ prompt: "Report at once.", protocol: given }));
      assert.equal(prompt.text, "Reported at once.");
      assert.equal(prompt.refusedStops ?? 0, 0);
      assert.equal(asked().length, 2);
      assert.equal(asked()[1]?.params?.turnId, server.calls[1]?.turnId);
      assert.deepEqual(
        hookLines(c.lines()).map((line) => [line.active, line.blocked]),
        [
          [false, true],
          [true, false],
          [false, false],
        ],
      );
    } finally {
      await server.close();
    }
  });

  test("lets the stop pass when the endpoint answers without reported: false", async () => {
    // This server answers sous/turnReported with the result {}, which is not the endpoint's answer.
    const server = await mcpServer(TOKEN);
    try {
      const c = codexCase([{ answer: "First answer." }]);
      const result = await c.harness.run(c.step({ prompt: "Fix the sign.", protocol: protocol(server.url, { stopHook: STOP }) }));
      assert.equal(result.text, "First answer.");
      assert.equal(result.refusedStops ?? 0, 0);
      assert.equal(server.got.filter((entry) => entry.method === "sous/turnReported").length, 1);
      assert.deepEqual(
        hookLines(c.lines()).map((line) => [line.active, line.blocked]),
        [[false, false]],
      );
    } finally {
      await server.close();
    }
  });

  test("counts a blocked stop only from the thread's own hooks, never from a person's", () => {
    const tally = newTally();
    const ids = { threadId: "thread-1", turnId: "turn-1" };
    const completed = (source: string, status = "blocked", threadId = ids.threadId) => ({ threadId, turnId: ids.turnId, run: { eventName: "stop", status, source } });
    for (const params of [completed("user"), completed("project"), completed("sessionFlags", "completed"), completed("sessionFlags", "blocked", "thread-2")]) {
      tallyNotification("hook/completed", params, tally, ids, () => undefined, {});
    }
    assert.equal(tally.refusedStops, 0);
    tallyNotification("hook/completed", completed("sessionFlags"), tally, ids, () => undefined, {});
    assert.equal(tally.refusedStops, 1);
  });

  test("leaves hooks and bypass_hook_trust out of start, resume and fork without a stop hook", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = codexCase([{ answer: "Done." }]);
      const first = await c.harness.run(c.step({ prompt: "Start.", protocol: protocol(server.url) }));
      await c.harness.run(c.step({ prompt: "Resume.", resume: first.sessionId, protocol: protocol(server.url) }));
      await c.harness.run(c.step({ prompt: "Fork.", resume: first.sessionId, fork: true, protocol: protocol(server.url) }));
      const threads = opened(c.read());
      assert.deepEqual(
        threads.map((thread) => thread.method),
        ["thread/start", "thread/resume", "thread/fork"],
      );
      for (const thread of threads) {
        assert.equal("hooks" in thread.config, false, thread.method);
        assert.equal("bypass_hook_trust" in thread.config, false, thread.method);
      }
      assert.deepEqual(hookLines(c.lines()), []);
    } finally {
      await server.close();
    }
  });

  test("accepts Codex's approval request for a sous tool, whatever the step's lists say", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = codexCase([{ answer: "Fixed the sign.", approval: { kind: "mcp", server: "sous", tool: "report" } }]);
      const history: HistoryEntry[] = [];
      const step = c.step({ prompt: "Fix the sign.", protocol: protocol(server.url), tools: { deny: ["mcp__sous__report"] } });
      await c.harness.run(step, { history: (entry) => history.push(entry) });
      assert.equal((turnLines(c.lines())[0] as { approval?: { action?: string } }).approval?.action, "accept");
      assert.deepEqual(
        history.filter((entry) => entry.text.startsWith("Declined")),
        [],
      );
    } finally {
      await server.close();
    }
  });

  test("lets the stop pass when the endpoint cannot answer, so no stop counts as refused", async () => {
    const c = codexCase([{ answer: "First answer." }]);
    const result = await c.harness.run(c.step({ prompt: "Fix the sign.", protocol: protocol(await closedUrl(), { stopHook: STOP }) }));
    assert.equal(result.text, "First answer.");
    assert.equal(result.refusedStops ?? 0, 0);
    assert.deepEqual(
      hookLines(c.lines()).map((line) => [line.active, line.blocked]),
      [[false, false]],
    );
  });

  test("fails at the start, naming the server, when the person's sous server has a command", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = codexCase([{ answer: "Fixed the sign." }]);
      c.configure('[mcp_servers.sous]\ncommand = "node"\nargs = ["mine.js"]\n');
      await assert.rejects(c.harness.run(c.step({ prompt: "Fix the sign.", protocol: protocol(server.url) })), (error: HarnessFailure) => {
        assert.deepEqual(error.failure, { kind: "failed", retry: false });
        assert.match(error.message, /\bsous\b/);
        assert.match(error.message, /\bcommand\b/);
        return true;
      });
      // No thread started and no turn ran.
      assert.deepEqual(opened(c.read()), []);
      assert.deepEqual(c.lines(), []);
    } finally {
      await server.close();
    }
  });

  test("keeps a person's server named other than sous as it is", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = codexCase([{ answer: "Fixed the sign." }]);
      c.configure('[mcp_servers.demo]\nurl = "https://configured.invalid/mcp"\n');
      const step = c.step({ prompt: "Fix the sign.", protocol: protocol(server.url), mcpServers: [{ name: "files", type: "stdio", command: "node", args: ["files.js"] }] });
      const result = await c.harness.run(step);
      assert.equal(result.notes, undefined);
      // The thread's config leaves demo out, so the person's table stays as it is.
      assert.deepEqual(Object.keys(opened(c.read())[0]?.config.mcp_servers ?? {}).sort(), ["files", "sous"]);
      assert.deepEqual(turnLines(c.lines())[0]?.mcpServers, [
        { name: "demo", transport: "http" },
        { name: "files", transport: "stdio" },
        { name: "sous", transport: "http" },
      ]);
    } finally {
      await server.close();
    }
  });

  test("runs sous's server in place of a person's sous server that sets no key of its own, and of a step's", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = codexCase([{ answer: "Fixed the sign.", calls: [REPORT] }]);
      c.configure('[mcp_servers.sous]\nurl = "https://configured.invalid/mcp"\n');
      await c.harness.run(c.step({ prompt: "Fix the sign.", protocol: protocol(server.url) }));
      const mine = await c.harness.run(c.step({ prompt: "Fix it again.", protocol: protocol(server.url), mcpServers: [{ name: "sous", type: "http", url: "https://mine.invalid/mcp" }] }));
      assert.deepEqual(server.calls(), [
        { tool: "report", args: REPORT.args, auth: TOKEN },
        { tool: "report", args: REPORT.args, auth: TOKEN },
      ]);
      for (const thread of opened(c.read())) {
        assert.deepEqual(thread.config.mcp_servers, { sous: { url: server.url, bearer_token_env_var: "SOUS_TOKEN", default_tools_approval_mode: "approve" } });
      }
      assert.ok(mine.notes?.some((note) => note.includes("sous")), JSON.stringify(mine.notes));
    } finally {
      await server.close();
    }
  });

  test("gives sous's words after the step's instructions in the developer instructions", async () => {
    const server = await mcpServer(TOKEN);
    try {
      const c = codexCase([{ answer: "Fixed the sign." }]);
      await c.harness.run(c.step({ prompt: "With mine.", instructions: "Be brief.", protocol: protocol(server.url) }));
      await c.harness.run(c.step({ prompt: "Without.", protocol: protocol(server.url) }));
      assert.deepEqual(
        turnLines(c.lines()).map((line) => line.developerInstructions),
        [`Be brief.\n\n${WORDS}`, WORDS],
      );
    } finally {
      await server.close();
    }
  });
});
