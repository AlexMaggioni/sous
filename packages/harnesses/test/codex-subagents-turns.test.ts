// A Codex step's subagent beyond its first turn: a child sent a second task holds the step again,
// the Stop hook passes every stop while a child runs and refuses only the parent's own unreported
// stop, and a child's declined approval is logged as the child's. Each case runs the adapter on the
// fake codex in test/fakes. The hook command is the built dist/codex/stop-hook.js, so
// `pnpm build` comes first.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import { caseRoot } from "./helpers/fake-case.js";
import { REPORT } from "./helpers/fake-calls.js";
import { CHILD, codexCase as subagentCase, onlyChild, protocol, recorder, sousServer, STOP } from "./helpers/codex-subagents.js";

const ROOT = caseRoot("codex-subagents-turns");
function codexCase(rules: object[]) {
  const c = subagentCase(ROOT, rules);
  return { ...c, harness: createHarness("codex", c.options) };
}

/** The rule that answers the Stop hook's reason by reporting. */
const REPORTS = { match: "^You have not reported", answer: "Reported now.", calls: [REPORT] };

describe("a Codex step whose subagent runs on", () => {
  test("a child sent a second task holds the step until that task's turn ends", async () => {
    // The parent sends the finished child more work: the child's next turn runs after the
    // parent's turn has ended.
    const c = codexCase([{ answer: "Parent done.", subagent: { ...CHILD, followUp: { text: "AGAIN", delayMs: 300 } } }]);
    const seen = recorder();
    const result = await c.harness.run(c.step({ prompt: "Start a subagent." }), seen.events);
    const child = onlyChild(c);
    assert.equal(result.text, "Parent done.");
    assert.deepEqual(result.subagents, [{ id: child.id, ended: "completed" }]);
    assert.deepEqual(seen.subagents, [{ id: child.id }, { id: child.id, ended: "completed" }, { id: child.id }, { id: child.id, ended: "completed" }]);
    assert.deepEqual(
      seen.history.filter((entry) => entry.text === "AGAIN").map((entry) => entry.subagent),
      [child.id],
    );
  });

  test("an interacted activity that completes after the child's turn has ended lets the step end", async () => {
    // The parent's "interacted" item starts while the child works and completes after the child's
    // turn/completed, and no next turn of the child's follows. The signal stops a step that waits
    // for a stop, after 20 s, since a loaded machine runs this step in seconds.
    const c = codexCase([{ answer: "Parent done.", subagent: { ...CHILD, interactedLate: true } }]);
    const waited = new AbortController();
    const timer = setTimeout(() => waited.abort(), 20_000);
    try {
      const result = await c.harness.run(c.step({ prompt: "Start a subagent.", signal: waited.signal }));
      assert.equal(waited.signal.aborted, false, "the step ended by itself");
      assert.equal(result.text, "Parent done.");
      assert.deepEqual(result.subagents, [{ id: onlyChild(c).id, ended: "completed" }]);
    } finally {
      clearTimeout(timer);
    }
  });

  test("the parent's own unreported stop passes the Stop hook while a child runs", async () => {
    const server = await sousServer();
    try {
      // The background child works on after the parent's turn ends, so it runs at the parent's stop.
      const c = codexCase([REPORTS, { answer: "I started it.", calls: [], subagent: { ...CHILD, background: true, delayMs: 300 } }]);
      const result = await c.harness.run(c.step({ prompt: "Start a subagent.", protocol: protocol(server, { stopHook: STOP }) }));
      assert.deepEqual(
        c.hooks(result.sessionId).map((hook) => [hook.active, hook.blocked]),
        [[false, false]],
      );
      assert.equal(result.refusedStops ?? 0, 0);
      assert.equal(result.text, "I started it.");
      assert.deepEqual(result.subagents, [{ id: onlyChild(c).id, ended: "completed" }]);
    } finally {
      await server.close();
    }
  });

  test("a child's stop that names the parent's thread and turn passes the Stop hook, and the parent's own is still refused once", async () => {
    const server = await sousServer();
    try {
      const c = codexCase([REPORTS, { answer: "Parent done.", calls: [], subagent: { ...CHILD, stopHooks: "asParent" } }]);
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
    } finally {
      await server.close();
    }
  });

  test("a child's declined command is logged as the child's", async () => {
    const c = codexCase([{ answer: "Parent done.", subagent: { ...CHILD, approval: "rm -rf build" } }]);
    const seen = recorder();
    await c.harness.run(c.step({ prompt: "Start a subagent.", tools: { deny: ["Bash"] } }), seen.events);
    const child = onlyChild(c);
    assert.deepEqual(
      seen.history.filter((entry) => entry.text.startsWith("Declined:")).map((entry) => [entry.toolName, entry.subagent]),
      [["Bash", child.id]],
    );
  });
});
