// Which result answers a Claude Code step's prompt. Claude Code 2.1.332 names the prompt's uuid in
// the result of the turn that read it, and a turn it starts by itself names no uuid at all: its
// result has neither user_message_uuid nor user_message_uuids. So a step reads on until a result
// names its prompt, however long the program takes to start that turn, and a step whose prompt
// gets no such result fails rather than take another turn's answer (DESIGN.md, "How a step ends"
// and "The programs' own subagents").

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Tells } from "../src/claude/tells.js";
import { createHarness, type Steer, type SteerOutcome, type StepEvents } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";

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
