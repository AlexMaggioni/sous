// A Codex step whose model starts one of Codex's own subagents. The child is a thread of its own,
// known from the parent's subAgentActivity items, with its turn, items and usage on its own
// thread. The step records it by its thread id, keeps its text and calls apart from the step's,
// holds the step's turn until the child ends, and checks a child's approval against the child's
// tool. Each case runs the adapter on the fake codex in test/fakes, which plays the frames spike S5
// recorded. The hook command is the built dist/codex/stop-hook.js, so `pnpm build` comes first.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { HarnessFailure, Usage } from "../src/index.js";
import { createHarness } from "../src/index.js";
import { caseRoot } from "./helpers/fake-case.js";
import { mcpServer, REPORT } from "./helpers/fake-calls.js";
import { CHILD, codexCase as subagentCase, onlyChild, protocol, recorder, type Sent, sousServer, STOP } from "./helpers/codex-subagents.js";

const ROOT = caseRoot("codex-subagents");
function codexCase(rules: object[]) {
  const c = subagentCase(ROOT, rules);
  return { ...c, harness: createHarness("codex", c.options) };
}

const failureOf = async (run: Promise<unknown>): Promise<HarnessFailure> => {
  try {
    await run;
  } catch (error) {
    return error as HarnessFailure;
  }
  return assert.fail("the step did not fail");
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What a thread's usage updates spent, each counted once, as Codex counts cached tokens inside inputTokens. */
function spentOn(sent: Sent[], thread: string): Usage {
  const totals = new Set<number>();
  const spent = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  for (const message of sent) {
    const usage = message.params?.tokenUsage;
    if (message.method !== "thread/tokenUsage/updated" || message.params?.threadId !== thread || !usage || totals.has(usage.total.totalTokens)) continue;
    totals.add(usage.total.totalTokens);
    const last = usage.last as { inputTokens: number; cachedInputTokens: number; cacheWriteInputTokens: number; outputTokens: number };
    spent.input += last.inputTokens - last.cachedInputTokens - last.cacheWriteInputTokens;
    spent.output += last.outputTokens;
    spent.cacheRead += last.cachedInputTokens;
    spent.cacheWrite += last.cacheWriteInputTokens;
  }
  spent.total = spent.input + spent.output + spent.cacheRead + spent.cacheWrite;
  return spent;
}

describe("a Codex step whose model starts a subagent", () => {
  test("a spawned agent is recorded with its thread id, and ends completed", async () => {
    const c = codexCase([{ answer: "Parent done.", subagent: CHILD }]);
    const seen = recorder();
    const result = await c.harness.run(c.step({ prompt: "Start a subagent." }), seen.events);
    const child = onlyChild(c);
    assert.notEqual(child.id, result.sessionId);
    assert.deepEqual(result.subagents, [{ id: child.id, ended: "completed" }]);
    assert.deepEqual(seen.subagents, [{ id: child.id }, { id: child.id, ended: "completed" }]);
    assert.equal(result.text, "Parent done.");
  });

  test("the child's agent message never becomes the step's text", async () => {
    // In the background the child's message comes after the parent's answer.
    const c = codexCase([{ answer: "I started it.", subagent: { ...CHILD, background: true, delayMs: 200 } }]);
    const seen = recorder();
    const result = await c.harness.run(c.step({ prompt: "Start a subagent." }), seen.events);
    const child = onlyChild(c);
    assert.equal(result.text, "I started it.");
    const kiwi = seen.history.filter((entry) => entry.text === "KIWI");
    assert.deepEqual(
      kiwi.map((entry) => ({ role: entry.role, kind: entry.kind, subagent: entry.subagent })),
      [{ role: "assistant", kind: "text", subagent: child.id }],
    );
    const own = seen.history.filter((entry) => entry.text === "I started it.");
    assert.deepEqual(
      own.map((entry) => entry.subagent),
      [undefined],
    );
  });

  test("a child's call is in toolCalls with subagent set to its thread id", async () => {
    const server = await sousServer();
    try {
      const c = codexCase([{ answer: "Parent done.", calls: [REPORT], subagent: { ...CHILD, calls: [REPORT] } }]);
      const result = await c.harness.run(c.step({ prompt: "Start a subagent.", protocol: protocol(server) }));
      const child = onlyChild(c);
      assert.deepEqual(
        child.calls.map((call) => call.tool),
        ["report"],
      );
      for (const call of result.toolCalls ?? []) assert.equal(typeof call.id, "string");
      assert.deepEqual(
        (result.toolCalls ?? []).map(({ id: _id, ...call }) => call),
        [
          { tool: "mcp__sous__report", args: REPORT.args },
          { tool: "mcp__sous__report", args: REPORT.args, subagent: child.id },
        ],
      );
    } finally {
      await server.close();
    }
  });

  test("the step's turn ends only after the child ends", async () => {
    // S5's frames-nowait: the parent's turn/completed comes while the child still works.
    const c = codexCase([{ answer: "I started it.", subagent: { ...CHILD, background: true, delayMs: 300 } }]);
    const seen = recorder();
    const result = await c.harness.run(c.step({ prompt: "Start a subagent." }), seen.events);
    // The child had ended by the time the step returned.
    const ended = c.children();
    assert.deepEqual(
      ended.map((child) => child.ended),
      ["completed"],
    );
    assert.deepEqual(result.subagents, [{ id: ended[0]!.id, ended: "completed" }]);
    assert.equal(result.text, "I started it.");
    assert.ok(seen.history.some((entry) => entry.text === "KIWI" && entry.subagent === ended[0]!.id));
  });

  test("a held thread's next turn reads its own turn/completed, not a late own turn", async () => {
    // The child's subAgentActivity completed comes late, inside the thread's next turn, with the
    // first turn's id (S5's frames-nowait-next).
    const c = codexCase([
      { match: "^Start", answer: "I started it.", subagent: { ...CHILD, background: true, lateInNextTurn: true } },
      { answer: "Next done.", calls: [] },
    ]);
    try {
      const first = await c.harness.run(c.step({ prompt: "Start a subagent.", hold: true }));
      assert.deepEqual(
        first.subagents?.map((subagent) => subagent.ended),
        ["completed"],
      );
      const child = onlyChild(c);
      assert.deepEqual(first.subagents, [{ id: child.id, ended: "completed" }]);
      const seen = recorder();
      const next = await c.harness.run(c.step({ prompt: "Go on.", resume: first.sessionId }), seen.events);
      assert.equal(next.sessionId, first.sessionId);
      assert.equal(next.text, "Next done.");
      assert.equal(next.subagents, undefined);
      assert.deepEqual(seen.subagents, []);
      // The later turn recorded its own lines, and none of them is the child's.
      assert.ok(seen.history.some((entry) => entry.text === "Next done."), JSON.stringify(seen.history));
      assert.ok(seen.history.every((entry) => entry.subagent === undefined));
      // The next turn ran on the kept thread: one thread/start, no thread/resume, two turn/starts.
      assert.deepEqual(
        c
          .read()
          .map((message) => message.method)
          .filter((method) => method === "thread/start" || method === "thread/resume" || method === "turn/start"),
        ["thread/start", "turn/start", "turn/start"],
      );
    } finally {
      // A failed case may leave the first turn's program kept.
      await c.harness.release();
    }
  });

  test("a child's MCP elicitation is checked against the child's tool", async () => {
    const people = await mcpServer();
    try {
      // The person's server asks before each call, and the step's allow list names only lookup.
      const c = codexCase([{ answer: "Parent done.", subagent: { ...CHILD, calls: [{ server: "people", tool: "lookup" }, { server: "people", tool: "erase" }] } }]);
      const seen = recorder();
      await c.harness.run(c.step({ prompt: "Start a subagent.", mcpServers: [{ name: "people", type: "http", url: people.url }], tools: { allow: ["mcp__people__lookup"] } }), seen.events);
      const child = onlyChild(c);
      assert.deepEqual(
        child.calls.map((call) => [call.tool, call.approval?.action]),
        [
          ["lookup", "accept"],
          ["erase", "decline"],
        ],
      );
      assert.deepEqual(
        people.calls().map((call) => call.tool),
        ["lookup"],
      );
      const declined = seen.history.filter((entry) => entry.text.startsWith("Declined:"));
      assert.deepEqual(
        declined.map((entry) => [entry.toolName, entry.subagent]),
        [["mcp__people__erase", child.id]],
      );
    } finally {
      await people.close();
    }
  });

  test("a child thread's stop passes the Stop hook, and the parent's own stop with no report is still refused once", async () => {
    const server = await sousServer();
    try {
      const c = codexCase([
        { match: "^You have not reported", answer: "Reported now.", calls: [REPORT] },
        { answer: "Parent done.", calls: [], subagent: { ...CHILD, stopHooks: true } },
      ]);
      const result = await c.harness.run(c.step({ prompt: "Start a subagent.", protocol: protocol(server, { stopHook: STOP }) }));
      const child = onlyChild(c);
      assert.deepEqual(
        c.hooks(child.id).map((hook) => [hook.active, hook.blocked]),
        [[false, false]],
      );
      assert.deepEqual(
        c.hooks(result.sessionId).map((hook) => [hook.active, hook.blocked]),
        [
          [false, true],
          [true, false],
        ],
      );
      assert.equal(result.refusedStops, 1);
      assert.equal(result.text, "Reported now.");
      // Only the parent's first stop asked the endpoint.
      assert.equal(server.requests.filter((request) => request.method === "sous/turnReported").length, 1);
    } finally {
      await server.close();
    }
  });

  test("a child's usage adds to the step's", async () => {
    const alone = codexCase([{ answer: "Parent done." }]);
    const own = (await alone.harness.run(alone.step({ prompt: "Start a subagent." }))).usage;
    const c = codexCase([{ answer: "Parent done.", subagent: CHILD }]);
    const result = await c.harness.run(c.step({ prompt: "Start a subagent." }));
    const child = spentOn(c.sent(), onlyChild(c).id);
    assert.ok(child.total > 0, "the child spent tokens");
    assert.deepEqual(result.usage, {
      input: own.input + child.input,
      output: own.output + child.output,
      cacheRead: own.cacheRead + child.cacheRead,
      cacheWrite: own.cacheWrite + child.cacheWrite,
      total: own.total + child.total,
    });
  });

  test("a stop while a child runs ends the step as stopped", async () => {
    // The parent's turn has ended and the child works on for 5 seconds. A turn/interrupt finds no
    // active turn on the parent's thread then, and stops nothing.
    const c = codexCase([{ answer: "I started it.", subagent: { ...CHILD, background: true, delayMs: 5000 } }]);
    const controller = new AbortController();
    let thread: string | undefined;
    const run = c.harness.run(c.step({ prompt: "Start a subagent.", signal: controller.signal }), { session: (id) => (thread = id) });
    const settled = run.then(
      () => true,
      () => true,
    );
    const parentEnded = () => c.sent().some((message) => message.method === "turn/completed" && message.params?.threadId === thread);
    let stoppedAt: number | undefined;
    while (!(await Promise.race([settled, sleep(20).then(() => false)]))) {
      if (!parentEnded()) continue;
      stoppedAt = Date.now();
      controller.abort();
      break;
    }
    const failure = await failureOf(run);
    assert.equal(failure.failure.kind, "stopped");
    assert.ok(stoppedAt !== undefined, "the stop came after the parent's turn ended");
    assert.ok(Date.now() - stoppedAt < 3000, "the step ended soon after the stop, not when the child ended");
    assert.deepEqual(c.children(), []);
  });

  test("a stop that comes before the parent's turn/completed ends the step as stopped while a child runs", async () => {
    // The parent's answer and turn/completed wait for the turn/interrupt, which stops nothing, as
    // when it reaches Codex just after the turn has ended. The child works on for 5 seconds.
    const c = codexCase([{ answer: "I started it.", lateInterrupt: true, subagent: { ...CHILD, background: true, delayMs: 5000 } }]);
    const controller = new AbortController();
    let stoppedAt: number | undefined;
    const stop = () => {
      stoppedAt = Date.now();
      controller.abort();
    };
    const run = c.harness.run(c.step({ prompt: "Start a subagent.", signal: controller.signal }), { subagent: (event) => void (event.ended || setImmediate(stop)) });
    const failure = await failureOf(run);
    assert.equal(failure.failure.kind, "stopped");
    const parent = c.sent().find((message) => message.method === "turn/completed" && message.params?.threadId === failure.sessionId);
    assert.equal(parent?.params?.turn?.status, "completed", "the parent's turn completed after the stop");
    assert.ok(stoppedAt !== undefined && Date.now() - stoppedAt < 3000, "the step ended soon after the stop, not when the child ended");
    assert.deepEqual(c.children(), []);
  });
});
