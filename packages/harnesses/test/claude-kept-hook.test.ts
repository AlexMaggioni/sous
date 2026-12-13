// The engine gives a turn the stop hook only while a repair is left for it, so two turns of one
// kept Claude Code session can differ in their protocol's stopHook alone. The program reads the
// stop hook's reason from the running turn, so such a turn still runs in the kept program, and it
// refuses a stop only on a turn whose protocol has a stopHook.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import type { Step } from "../src/types.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";
import { hookLines } from "./helpers/fake-calls.js";

interface SousServer {
  url: string;
  token: string;
  close(): Promise<void>;
}
// The helper is plain node with no types, so it comes in by its URL.
const { sousServer } = (await import(new URL("./helpers/mcp-server.mjs", import.meta.url).href)) as { sousServer: () => Promise<SousServer> };

const ROOT = caseRoot("claude-kept-hook");
/** The engine's WORDS.stopHook. */
const STOP = 'You have not reported to sous in this turn. Call mcp__sous__report with status "done" and your result, "working" if work is left, or "question" if you need the person. Then end your turn.';

const protocol = (server: SousServer, stopHook?: string): NonNullable<Step["protocol"]> => ({
  url: server.url,
  token: server.token,
  instructions: "Call mcp__sous__report when the task is done.",
  ...(stopHook ? { stopHook } : {}),
});

describe("a kept Claude Code session whose turns differ only in the stop hook", () => {
  for (const [name, hooks] of [
    ["a turn with no stop hook after one with it", [STOP, undefined]],
    ["a turn with the stop hook after one with none", [undefined, STOP]],
  ] as const) {
    test(`runs ${name} in the same program, and refuses a stop only in the turn that has it`, async () => {
      const server = await sousServer();
      const c = fakeCase(ROOT, "claude", [
        { match: "^Fix", answer: "I fixed it.", calls: [] },
        { match: "^Stop hook feedback", answer: "Still no report.", calls: [] },
      ]);
      const harness = createHarness("claude", c.options);
      try {
        const first = await harness.run(c.step({ prompt: "Fix the sign.", hold: true, protocol: protocol(server, hooks[0]) }));
        const second = await harness.run(c.step({ prompt: "Fix the sign again.", resume: first.sessionId, hold: true, protocol: protocol(server, hooks[1]) }));
        assert.deepEqual(
          [first.refusedStops, second.refusedStops],
          hooks.map((hook) => (hook ? 1 : undefined)),
        );
        assert.equal(hookLines(c.lines()).filter((line) => line.blocked).length, 1);
        const pids = (c.lines() as { argv?: string[]; pid?: number }[]).filter((line) => line.argv !== undefined).map((line) => line.pid);
        assert.equal(new Set(pids).size, 1, "both turns ran in one program");
      } finally {
        await harness.release();
        await server.close();
      }
    });
  }
});
