// Which result answers a Claude Code step's prompt. Claude Code 2.1.332 names the prompt's uuid in
// the result of the turn that read it, and a turn it starts by itself names no uuid at all: its
// result has neither user_message_uuid nor user_message_uuids. So a step reads on until a result
// names its prompt, however long the program takes to start that turn, and a step whose prompt
// gets no such result fails rather than take another turn's answer (DESIGN.md, "How a step ends"
// and "The programs' own subagents"). A producer older than user_message_uuids names the prompt
// in user_message_uuid alone, which counts the same. On a program that has never named a uuid in
// either field, a result that names none answers the prompt when no background subagent ran in
// the program since the prompt went in, since then no turn the program starts by itself can come.
// On a program that has named one, a result that names none is always a turn of its own.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Tells } from "../src/claude/tells.js";
import { createHarness, type SteerOutcome, type StepEvents } from "../src/index.js";
import type { Steer } from "../src/seam.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";
import { REPORT } from "./helpers/fake-calls.js";

interface SousServer {
  url: string;
  token: string;
  calls: { tool: string; toolUseId?: string }[];
  close(): Promise<void>;
}
// The helper is plain node with no types, so it comes in by its URL.
const { sousServer } = (await import(new URL("./helpers/mcp-server.mjs", import.meta.url).href)) as { sousServer: () => Promise<SousServer> };

const ROOT = caseRoot("claude-prompt-answer");

/** How long run() waits for a turn the program starts by itself once no subagent runs (DESIGN.md, "How a step ends"). */
const GRACE_MS = 5000;
/** Longer than the grace, as Claude Code 2.1.332 took up to 5.8 seconds from command_lifecycle started to init. */
const SLOW_INIT_MS = GRACE_MS + 1000;
/** A background subagent that ends 50 ms after the step's turn, and the turn the program then starts by itself. */
const BACKGROUND = { type: "Explore", description: "Read calc.js", text: "Sub done.", background: true, delayMs: 50, ownTurn: { answer: "The helper finished." } };
/** The same, with the program's own turn coming after the first step's grace, so the next step reads it. */
const LATE = { ...BACKGROUND, ownTurn: { answer: "The helper finished.", delayMs: GRACE_MS + 1000 } };

const turnLines = (c: { lines(): object[] }) => (c.lines() as { argv?: string[]; own?: boolean }[]).filter((line) => line.argv !== undefined);
/** Ends a step that never gets its answer, which would otherwise wait with no limit, as stopped. */
const LIMIT_MS = 30_000;
/** sous's lines for a session that lists report alone, as the engine's builder gives them. */
const WORDS = 'You have one sous tool. Call mcp__sous__report with status "done" and your result when the task is done, "working" if work is left, or "question" if you need the person.';
/** The engine's WORDS.stopHook. */
const STOP = 'You have not reported to sous in this turn. Call mcp__sous__report with status "done" and your result, "working" if work is left, or "question" if you need the person. Then end your turn.';
/** A foreground subagent: it ends inside the step's turn, so the program starts no turn for it. */
const FOREGROUND = { type: "Explore", description: "Read calc.js", text: "Sub done." };

describe("the result that answers a Claude Code step's prompt", () => {
  test("a kept program's next step reads past a late turn of the program's own, whose result names no prompt, to its prompt's answer", async () => {
    const c = fakeCase(ROOT, "claude", [
      { match: "^Check", calls: [], answer: "Started a helper.", subagent: LATE },
      { match: "^Now sum", calls: [], initDelayMs: SLOW_INIT_MS, answer: "The sum is 5." },
    ]);
    const harness = createHarness("claude", c.options);
    try {
      const first = await harness.run(c.step({ prompt: "Check add.", hold: true }));
      const second = await harness.run(c.step({ prompt: "Now sum 2 and 3.", resume: first.sessionId, hold: true }));
      assert.equal(first.text, "Started a helper.");
      assert.equal(second.text, "The sum is 5.");
      assert.equal(second.ownTurns, 1);
      assert.equal(turnLines(c).length, 2, "the program did not get both prompts");
    } finally {
      await harness.release();
    }
  });

  test("a step whose prompt never gets its answer fails, and does not take the answer of a turn the program started by itself", async () => {
    const c = fakeCase(ROOT, "claude", [
      { match: "^Check", calls: [], answer: "Started a helper.", subagent: LATE },
      { match: "^Now sum", exit: 3 },
    ]);
    const harness = createHarness("claude", c.options);
    try {
      const first = await harness.run(c.step({ prompt: "Check add.", hold: true }));
      await assert.rejects(harness.run(c.step({ prompt: "Now sum 2 and 3.", resume: first.sessionId, hold: true })), (error: Error & { failure?: unknown }) => {
        assert.deepEqual(error.failure, { kind: "failed", retry: true });
        assert.match(error.message, /fake crash/);
        return true;
      });
      assert.equal(turnLines(c).length, 2, "the program did not get the second prompt before it exited");
    } finally {
      await harness.release();
    }
  });

  test("a tell sent while a subagent holds the turn gets its answer, however long its turn takes to start", async () => {
    const TOLD = "Also check sub.";
    const c = fakeCase(ROOT, "claude", [
      { match: "^Check", calls: [], answer: "Started a helper.", subagent: { ...BACKGROUND, delayMs: 1000 } },
      { match: "^Also", calls: [], initDelayMs: SLOW_INIT_MS, answer: "Told." },
    ]);
    const harness = createHarness("claude", c.options);
    let send: Steer | undefined;
    let told: Promise<SteerOutcome> | undefined;
    const events: StepEvents = {
      steer: (seam) => {
        if (seam) send = seam;
      },
      // The tell goes in once the step's own turn has answered, while its subagent runs.
      history: (entry) => {
        if (entry.role === "assistant" && entry.text === "Started a helper.") setTimeout(() => (told = send?.(TOLD, "tell-1")), 200);
      },
    };
    const result = await harness.run(c.step({ prompt: "Check add." }), events);
    assert.ok(told, "the tell was never sent");
    assert.equal(await told, "delivered");
    assert.equal(result.text, "Told.");
    assert.equal(result.ownTurns, 1);
  });

  test("a result that names its prompt in user_message_uuid alone answers it, and the step ends with its report", async () => {
    const server = await sousServer();
    try {
      const c = fakeCase(ROOT, "claude", [{ match: "^Fix", calls: [REPORT], answer: "Fixed.", uuids: "older" }]);
      const harness = createHarness("claude", c.options);
      const protocol = { url: server.url, token: server.token, instructions: WORDS, stopHook: STOP };
      const result = await harness.run(c.step({ prompt: "Fix the sign.", protocol, signal: AbortSignal.timeout(LIMIT_MS) }));
      assert.equal(result.text, "Fixed.");
      assert.equal(server.calls.length, 1);
      assert.deepEqual(result.toolCalls, [{ tool: "mcp__sous__report", id: server.calls[0]?.toolUseId, args: REPORT.args }]);
      assert.equal(result.ownTurns, undefined);
    } finally {
      await server.close();
    }
  });

  test("a tell's turn that names the tell in user_message_uuid alone is not a turn the program started by itself", async () => {
    const TOLD = "Also check sub.";
    const c = fakeCase(ROOT, "claude", [
      { match: "^Check", calls: [], answer: "Started a helper.", subagent: { ...BACKGROUND, delayMs: 1000 }, uuids: "older" },
      { match: "^Also", calls: [], answer: "Told.", uuids: "older" },
    ]);
    const harness = createHarness("claude", c.options);
    let send: Steer | undefined;
    let told: Promise<SteerOutcome> | undefined;
    const events: StepEvents = {
      steer: (seam) => {
        if (seam) send = seam;
      },
      // The tell goes in once the step's own turn has answered, while its subagent runs, so it starts a turn of its own.
      history: (entry) => {
        if (entry.role === "assistant" && entry.text === "Started a helper.") setTimeout(() => (told = send?.(TOLD, "tell-1")), 200);
      },
    };
    const result = await harness.run(c.step({ prompt: "Check add.", signal: AbortSignal.timeout(LIMIT_MS) }), events);
    assert.ok(told, "the tell was never sent");
    assert.equal(await told, "delivered");
    assert.equal(result.text, "Told.");
    // The subagent's turn counts. The tell's does not: sous started it.
    assert.equal(result.ownTurns, 1);
  });

  test("a result that names neither uuid answers the prompt when no subagent ran", async () => {
    const c = fakeCase(ROOT, "claude", [{ match: "^Check", answer: "Checked.", uuids: "none" }]);
    const harness = createHarness("claude", c.options);
    const result = await harness.run(c.step({ prompt: "Check add.", signal: AbortSignal.timeout(LIMIT_MS) }));
    assert.equal(result.text, "Checked.");
    assert.equal(result.ownTurns, undefined);
  });

  test("a result that names neither uuid answers the prompt after a foreground subagent", async () => {
    const c = fakeCase(ROOT, "claude", [{ match: "^Check", calls: [], answer: "Checked with a helper.", subagent: FOREGROUND, uuids: "none" }]);
    const harness = createHarness("claude", c.options);
    const result = await harness.run(c.step({ prompt: "Check add.", signal: AbortSignal.timeout(LIMIT_MS) }));
    assert.equal(result.text, "Checked with a helper.");
    assert.equal(result.subagents?.[0]?.ended, "completed");
    assert.equal(result.ownTurns, undefined);
  });

  test("a kept program's next step whose result names its prompt in user_message_uuid alone reads past the late turn of the program's own that an earlier step's background subagent left", async () => {
    const c = fakeCase(ROOT, "claude", [
      { match: "^Check", calls: [], answer: "Started a helper.", subagent: LATE, uuids: "older" },
      { match: "^Now sum", calls: [], answer: "The sum is 5.", uuids: "older" },
    ]);
    const harness = createHarness("claude", c.options);
    try {
      const first = await harness.run(c.step({ prompt: "Check add.", hold: true }));
      const second = await harness.run(c.step({ prompt: "Now sum 2 and 3.", resume: first.sessionId, hold: true, signal: AbortSignal.timeout(LIMIT_MS) }));
      assert.equal(first.text, "Started a helper.");
      assert.equal(second.text, "The sum is 5.");
      assert.equal(second.ownTurns, 1);
      assert.equal(turnLines(c).length, 2, "the program did not get both prompts");
    } finally {
      await harness.release();
    }
  });

  test("on a program that names its prompts, a turn it starts by itself for a finished command, with no subagent, does not answer the next step's prompt", async () => {
    const c = fakeCase(ROOT, "claude", [
      { match: "^Check", calls: [], answer: "Started the tests.", backgroundShell: { command: "npm test", description: "Run the tests", ownTurn: { answer: "The tests passed.", delayMs: 500 } } },
      { match: "^Now sum", calls: [], answer: "The sum is 5." },
    ]);
    const harness = createHarness("claude", c.options);
    try {
      const first = await harness.run(c.step({ prompt: "Check add.", hold: true }));
      const second = await harness.run(c.step({ prompt: "Now sum 2 and 3.", resume: first.sessionId, hold: true, signal: AbortSignal.timeout(LIMIT_MS) }));
      assert.equal(first.text, "Started the tests.");
      assert.equal(second.text, "The sum is 5.");
      assert.equal(second.ownTurns, 1);
      assert.equal(turnLines(c).length, 2, "the program did not get both prompts");
      assert.equal((c.lines() as { own?: boolean }[]).filter((line) => line.own).length, 1, "the program started no turn by itself");
    } finally {
      await harness.release();
    }
  });

  test("a tell whose command Claude Code ends is no longer waiting for a turn", () => {
    for (const end of ["completed", "cancelled"]) {
      const tells = new Tells(() => {});
      const send = tells.open()!;
      void send("Also check sub.", "tell-1");
      tells.lifecycle("tell-1", "started");
      assert.equal(tells.pending(), true, "a tell delivered and not yet ended is waiting");
      tells.lifecycle("tell-1", end);
      assert.equal(tells.pending(), false, `a tell whose command was ${end} still waits`);
    }
  });
});
