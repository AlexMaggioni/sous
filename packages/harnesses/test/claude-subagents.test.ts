// A Claude Code step whose program starts subagents of its own, on the fake claude: a background
// subagent holds the turn until it ends, the turn the program then starts by itself is folded into
// the step's turn, a subagent's text and calls never pass for the step's own, the PreToolUse hook
// refuses a subagent's report and start, and the Stop hook refuses a stop at most once per turn
// the program runs.

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { ProtocolTurn } from "../src/claude/protocol.js";
import { createHarness, type HistoryEntry, type SteerOutcome, type StepEvents } from "../src/index.js";
import type { Step } from "../src/types.js";
import type { Steer } from "../src/seam.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";
import { REPORT, hookLines } from "./helpers/fake-calls.js";

interface ServerCall {
  tool: string;
  args: unknown;
  toolUseId?: string;
}
interface SousServer {
  url: string;
  token: string;
  calls: ServerCall[];
  close(): Promise<void>;
}
// The helper is plain node with no types, so it comes in by its URL.
const { sousServer } = (await import(new URL("./helpers/mcp-server.mjs", import.meta.url).href)) as { sousServer: (options?: { tools?: string[] }) => Promise<SousServer> };

const ROOT = caseRoot("claude-subagents");

/** sous's lines for a session that lists report alone, as the engine's builder gives them. */
const WORDS = 'You have one sous tool. Call mcp__sous__report with status "done" and your result when the task is done, "working" if work is left, or "question" if you need the person.';
/** The engine's WORDS.stopHook. */
const STOP = 'You have not reported to sous in this turn. Call mcp__sous__report with status "done" and your result, "working" if work is left, or "question" if you need the person. Then end your turn.';
/** The engine's REFUSALS.subagent. */
const SUBAGENT = "sous refused this call because only the agent that started you reports to sous and starts helpers. Do not call mcp__sous__report or mcp__sous__start. Give your result to the agent that started you, as your final answer.";
/** How long run() waits for a turn the program starts by itself once no subagent runs (DESIGN.md, "How a step ends"). */
const GRACE_MS = 5000;

const protocol = (server: SousServer): NonNullable<Step["protocol"]> => ({ url: server.url, token: server.token, instructions: WORDS, stopHook: STOP, subagentRefusal: SUBAGENT });

async function withServer(body: (server: SousServer) => Promise<void>, tools?: string[]) {
  const server = await sousServer(tools ? { tools } : {});
  try {
    await body(server);
  } finally {
    await server.close();
  }
}

/** The fields of the fake's log lines these tests read. */
interface Line {
  argv?: string[];
  prompt?: string;
  pid?: number;
  tools?: string[] | null;
  own?: boolean;
  subagent?: { id: string; type: string; calls: { tool: string; reply: { text?: string; isError?: boolean; refused?: string } }[]; ended: string };
  stopHook?: { active: boolean; blocked: boolean };
  preToolUse?: { tool: string; denied: boolean; reason?: string };
}
const lines = (c: { lines(): object[] }) => c.lines() as Line[];
/** The fake's turn lines, one per prompt the program got. */
const turnLines = (c: { lines(): object[] }) => lines(c).filter((line) => line.argv !== undefined);
/** What each subagent logged when it ended. */
const subagentLines = (c: { lines(): object[] }) => lines(c).flatMap((line) => (line.subagent ? [line.subagent] : []));

/** Events a run gives, kept in order. */
function recorder() {
  const history: HistoryEntry[] = [];
  const subagents: Parameters<NonNullable<StepEvents["subagent"]>>[0][] = [];
  const events: StepEvents = { history: (entry) => history.push(entry), subagent: (event) => subagents.push(event) };
  return { history, subagents, events };
}

/** The failure of a run that must fail. */
const stoppedRun = (run: Promise<unknown>) =>
  run.then(
    () => assert.fail("the stopped step gave a result"),
    (error: unknown) => error as { failure?: { kind?: string } },
  );

/** A background subagent that ends 50 ms after the step's turn, and the turn the program then starts by itself. */
const BACKGROUND = { type: "Explore", description: "Read calc.js", text: "Sub done.", background: true, delayMs: 50, ownTurn: { answer: "The helper finished." } };

describe("a Claude Code step whose program starts subagents", () => {
  test("a background subagent holds the turn until it ends, and the turn the program starts by itself is folded in", async () => {
    const c = fakeCase(ROOT, "claude", [{ match: "^Check", calls: [], answer: "Started a helper.", subagent: BACKGROUND }]);
    const harness = createHarness("claude", c.options);
    const { events, subagents } = recorder();
    const result = await harness.run(c.step({ prompt: "Check add." }), events);
    const [sub] = subagentLines(c);
    assert.ok(sub, "the fake ran no subagent");
    assert.equal(result.ownTurns, 1);
    assert.deepEqual(result.subagents, [{ id: sub.id, type: "Explore", description: "Read calc.js", ended: "completed" }]);
    assert.equal(result.text, "The helper finished.");
    assert.deepEqual(subagents, [
      { id: sub.id, type: "Explore", description: "Read calc.js" },
      { id: sub.id, type: "Explore", description: "Read calc.js", ended: "completed" },
    ]);
    // One program ran both turns, and the own turn came after the step's turn and its subagent.
    const all = lines(c);
    assert.equal(turnLines(c).length, 1);
    const turn = all.findIndex((line) => line.argv !== undefined);
    const ended = all.findIndex((line) => line.subagent !== undefined);
    const own = all.findIndex((line) => line.own === true);
    assert.ok(turn < ended && ended < own, `log order: turn ${turn}, subagent ${ended}, own turn ${own}`);
  });

  test("subagent text never becomes the step's text", async () => {
    const c = fakeCase(ROOT, "claude", [{ match: "^Check", calls: [], answer: "Started a helper.", subagent: { ...BACKGROUND, text: "PAPAYA-7" } }]);
    const harness = createHarness("claude", c.options);
    const { events, history } = recorder();
    const result = await harness.run(c.step({ prompt: "Check add." }), events);
    assert.equal(result.text.includes("PAPAYA-7"), false, `text: ${result.text}`);
    // The subagent's text is in the history, marked with its task id.
    const said = history.filter((entry) => entry.text.includes("PAPAYA-7"));
    assert.deepEqual(
      said.map((entry) => entry.subagent),
      [subagentLines(c)[0]?.id],
    );
  });

  test("a held step's next turn reads its own result, not a late own turn", async () => {
    const c = fakeCase(ROOT, "claude", [
      { match: "^Check", calls: [], answer: "Started a helper.", subagent: BACKGROUND },
      { match: "^Now sum", calls: [], answer: "The sum is 5." },
    ]);
    const harness = createHarness("claude", c.options);
    try {
      const first = await harness.run(c.step({ prompt: "Check add.", hold: true }));
      const second = await harness.run(c.step({ prompt: "Now sum 2 and 3.", resume: first.sessionId, hold: true }));
      assert.equal(first.ownTurns, 1);
      assert.equal(second.text, "The sum is 5.");
      assert.equal(second.ownTurns ?? 0, 0);
      assert.equal(new Set(turnLines(c).map((line) => line.pid)).size, 1, "both turns ran in one program");
    } finally {
      await harness.release();
    }
  });

  test("a foreground subagent ends inside the turn, with ownTurns 0", async () => {
    const c = fakeCase(ROOT, "claude", [{ match: "^Check", calls: [], answer: "Checked.", subagent: { type: "Explore", description: "Read calc.js", text: "Sub done." } }]);
    const harness = createHarness("claude", c.options);
    const started = Date.now();
    const result = await harness.run(c.step({ prompt: "Check add." }));
    const elapsed = Date.now() - started;
    assert.equal(result.ownTurns ?? 0, 0);
    assert.deepEqual(result.subagents, [{ id: subagentLines(c)[0]?.id, type: "Explore", description: "Read calc.js", ended: "completed" }]);
    assert.equal(result.text, "Checked.");
    // A foreground subagent starts no turn of the program's own, so the turn does not wait for one.
    assert.ok(elapsed < GRACE_MS, `the turn took ${elapsed} ms`);
  });

  test("a subagent that fails is recorded with ended failed, and the turn ends after the grace", async () => {
    const c = fakeCase(ROOT, "claude", [{ match: "^Check", calls: [], answer: "Started a helper.", subagent: { type: "Explore", description: "Read calc.js", background: true, delayMs: 50, ends: "failed" } }]);
    const harness = createHarness("claude", c.options);
    const started = Date.now();
    const result = await harness.run(c.step({ prompt: "Check add." }));
    const elapsed = Date.now() - started;
    assert.deepEqual(result.subagents, [{ id: subagentLines(c)[0]?.id, type: "Explore", description: "Read calc.js", ended: "failed" }]);
    assert.equal(result.ownTurns ?? 0, 0);
    assert.equal(result.text, "Started a helper.");
    assert.ok(elapsed >= GRACE_MS, `the turn ended after ${elapsed} ms, before the grace`);
  });

  test("a stopped step closes the program while its subagent runs", async () => {
    const c = fakeCase(ROOT, "claude", [{ match: "^Check", calls: [], answer: "Started a helper.", subagent: { ...BACKGROUND, delayMs: 20000 } }]);
    const harness = createHarness("claude", c.options);
    const stop = new AbortController();
    const { events, subagents } = recorder();
    // The stop comes once the step's own turn has answered, while its subagent still runs.
    const history = events.history!;
    events.history = (entry) => {
      history(entry);
      if (entry.role === "assistant" && entry.text === "Started a helper.") setTimeout(() => stop.abort(), 300);
    };
    const started = Date.now();
    const failure = await harness.run(c.step({ prompt: "Check add.", signal: stop.signal }), events).then(
      () => assert.fail("the stopped step gave a result"),
      (error: unknown) => error as { failure?: { kind?: string } },
    );
    assert.equal(failure.failure?.kind, "stopped");
    assert.ok(Date.now() - started < 20000, "the step waited for its subagent");
    // The subagent started and never ended.
    assert.equal(subagents.length, 1);
    assert.equal("ended" in (subagents[0] ?? {}), false);
    const pid = turnLines(c)[0]?.pid;
    assert.ok(pid, "the fake logged no pid");
    assert.throws(() => process.kill(pid, 0), "the program still runs");
  });

  test("a stop while a background subagent runs ends the step as stopped, though the subagent and the program's own turn end after it", async () => {
    // The subagent works until the stop closes the program's input, then completes, and the
    // program starts its own turn, as when the stop reaches Claude Code just as the subagent ends.
    const c = fakeCase(ROOT, "claude", [{ match: "^Check", calls: [], answer: "Started a helper.", subagent: { ...BACKGROUND, untilClose: true } }]);
    const harness = createHarness("claude", c.options);
    const stop = new AbortController();
    const { events, subagents, history } = recorder();
    const record = events.subagent!;
    events.subagent = (event) => {
      record(event);
      if (!event.ended) setImmediate(() => stop.abort());
    };
    const failure = await stoppedRun(harness.run(c.step({ prompt: "Check add.", signal: stop.signal }), events));
    assert.equal(failure.failure?.kind, "stopped");
    // The step read the subagent's end and the program's own turn after the stop.
    assert.deepEqual(
      subagents.map((event) => event.ended),
      [undefined, "completed"],
    );
    assert.ok(history.some((entry) => entry.text === "The helper finished."), "the step never read the program's own turn");
  });

  test("a stop after a background subagent ended, before the program's own turn, ends the step as stopped", async () => {
    // The program starts its own turn once the stop has closed its input.
    const c = fakeCase(ROOT, "claude", [{ match: "^Check", calls: [], answer: "Started a helper.", subagent: { ...BACKGROUND, ownTurn: { answer: "The helper finished.", untilClose: true } } }]);
    const harness = createHarness("claude", c.options);
    const stop = new AbortController();
    const { events, history } = recorder();
    const record = events.subagent!;
    events.subagent = (event) => {
      record(event);
      if (event.ended) setImmediate(() => stop.abort());
    };
    const failure = await stoppedRun(harness.run(c.step({ prompt: "Check add.", signal: stop.signal }), events));
    assert.equal(failure.failure?.kind, "stopped");
    assert.ok(history.some((entry) => entry.text === "The helper finished."), "the step never read the program's own turn");
  });

  test("a stop while a foreground subagent runs keeps the answer of the turn that completes after it, as a turn with no subagent does", async () => {
    // The subagent works until the stop closes the program's input, then completes, and the turn
    // answers. A foreground subagent ends before its turn's result, so it never holds the turn.
    const c = fakeCase(ROOT, "claude", [{ match: "^Check", calls: [], answer: "Checked add.", subagent: { type: "Explore", description: "Read calc.js", text: "Sub done.", untilClose: true } }]);
    const harness = createHarness("claude", c.options);
    const stop = new AbortController();
    const { events, subagents } = recorder();
    const record = events.subagent!;
    events.subagent = (event) => {
      record(event);
      if (!event.ended) setImmediate(() => stop.abort());
    };
    const result = await harness.run(c.step({ prompt: "Check add.", signal: stop.signal }), events);
    assert.equal(stop.signal.aborted, true);
    assert.equal(result.text, "Checked add.");
    assert.deepEqual(
      subagents.map((event) => event.ended),
      [undefined, "completed"],
    );
  });

  test("a running background Bash task does not hold the turn, and the program is not kept", async () => {
    const c = fakeCase(ROOT, "claude", [
      { match: "^Serve", calls: [], answer: "Started the server.", backgroundShell: { command: "npm run serve", description: "Serve the app" } },
      { match: "^Now look", calls: [], answer: "Looked." },
    ]);
    const harness = createHarness("claude", c.options);
    try {
      const started = Date.now();
      const first = await harness.run(c.step({ prompt: "Serve the app.", hold: true }));
      const elapsed = Date.now() - started;
      assert.equal(first.text, "Started the server.");
      assert.equal(first.subagents, undefined);
      assert.ok(elapsed < GRACE_MS, `the turn took ${elapsed} ms`);
      const second = await harness.run(c.step({ prompt: "Now look at it.", resume: first.sessionId, hold: true }));
      assert.equal(second.text, "Looked.");
      assert.equal(new Set(turnLines(c).map((line) => line.pid)).size, 2, "the second turn ran in a kept program");
    } finally {
      await harness.release();
    }
  });

  for (const [what, tool, call] of [
    ["report", "mcp__sous__report", REPORT],
    ["start", "mcp__sous__start", { tool: "start", args: { prompt: "Check sub.", label: "helper" } }],
  ] as const) {
    test(`a subagent's ${what} is refused by the PreToolUse hook`, async () => {
      await withServer(async (server) => {
        const c = fakeCase(ROOT, "claude", [{ match: "^Check", calls: [REPORT], answer: "Checked.", subagent: { type: "general-purpose", description: "Check add", calls: [call], text: "Sub done." } }]);
        const harness = createHarness("claude", c.options);
        const result = await harness.run(c.step({ prompt: "Check add.", protocol: protocol(server) }));
        const [sub] = subagentLines(c);
        assert.ok(sub, "the fake ran no subagent");
        const reason = `PreToolUse:${tool} hook error: ${SUBAGENT}`;
        // The subagent's call never reached the server: only the step's own report did.
        assert.deepEqual(
          server.calls.map((entry) => entry.tool),
          ["report"],
        );
        assert.equal(sub.calls[0]?.reply.refused, reason);
        assert.deepEqual(
          result.toolCalls?.map((entry) => ({ tool: entry.tool, subagent: entry.subagent })),
          [{ tool: "mcp__sous__report", subagent: undefined }, { tool: "Agent", subagent: undefined }, { tool, subagent: sub.id }],
        );
        const refused = result.toolCalls?.[2];
        assert.deepEqual(refused?.args, call.args);
        assert.equal(refused?.error, reason);
        assert.equal(refused?.hook, true);
        assert.equal(typeof refused?.id, "string");
        assert.equal(result.toolCalls?.[0]?.id, server.calls[0]?.toolUseId);
      }, ["report", "start"]);
    });
  }

  test("a subagent's refused report does not pass the Stop hook", async () => {
    await withServer(async (server) => {
      const c = fakeCase(ROOT, "claude", [
        { match: "^Check", calls: [], answer: "Checked.", subagent: { type: "general-purpose", description: "Check add", calls: [REPORT], text: "Sub done." } },
        { match: "^Stop hook feedback", calls: [], answer: "Still no report." },
      ]);
      const harness = createHarness("claude", c.options);
      const result = await harness.run(c.step({ prompt: "Check add.", protocol: protocol(server) }));
      assert.deepEqual(server.calls, []);
      assert.equal(result.refusedStops, 1);
      assert.deepEqual(
        hookLines(c.lines()).map(({ active, blocked }) => ({ active, blocked })),
        [
          { active: false, blocked: true },
          { active: true, blocked: false },
        ],
      );
    });
  });

  test("the Stop hook refuses at most once per program turn", async () => {
    await withServer(async (server) => {
      // The refused stop sends the step on to start a background helper. Its end starts the program's own turn, whose stop is refused too.
      const c = fakeCase(ROOT, "claude", [
        { match: "^Check", calls: [], answer: "Thinking it over." },
        { match: "^Stop hook feedback", times: 1, calls: [], answer: "Started a helper.", subagent: BACKGROUND },
        { match: "^Stop hook feedback", calls: [], answer: "Still no report." },
      ]);
      const harness = createHarness("claude", c.options);
      const result = await harness.run(c.step({ prompt: "Check add.", protocol: protocol(server) }));
      assert.equal(result.ownTurns, 1);
      assert.equal(result.refusedStops, 2);
      assert.deepEqual(server.calls, []);
      assert.deepEqual(
        hookLines(c.lines()).map(({ active, blocked }) => ({ active, blocked })),
        [
          { active: false, blocked: true },
          { active: true, blocked: false },
          { active: false, blocked: true },
          { active: true, blocked: false },
        ],
      );
    });
  });

  test("the Stop hook passes a stop while a subagent runs, and the program's own turn reports", async () => {
    await withServer(async (server) => {
      const c = fakeCase(ROOT, "claude", [{ match: "^Check", calls: [], answer: "Started a helper.", subagent: { ...BACKGROUND, ownTurn: { calls: [REPORT], answer: "Reported." } } }]);
      const harness = createHarness("claude", c.options);
      const result = await harness.run(c.step({ prompt: "Check add.", protocol: protocol(server) }));
      assert.equal(result.ownTurns, 1);
      assert.equal(result.refusedStops, undefined);
      assert.deepEqual(
        server.calls.map((entry) => entry.tool),
        ["report"],
      );
      assert.equal(result.text, "Reported.");
      assert.deepEqual(
        hookLines(c.lines()).map(({ active, blocked }) => ({ active, blocked })),
        [
          { active: false, blocked: false },
          { active: false, blocked: false },
        ],
      );
    });
  });

  for (const mode of ["auto", "bypassPermissions", "default"]) {
    test(`with an allow list of Read, a Write from the step and one from its subagent are refused, and mcp__sous__report, Agent and ToolSearch pass, in ${mode}`, async () => {
      await withServer(async (server) => {
        const write = (file: string) => ({ tool: "Write", args: { file_path: file, content: "written" } });
        const c = fakeCase(ROOT, "claude", [
          {
            match: "^Check",
            calls: [write("step.txt"), { tool: "ToolSearch", args: { query: "select:mcp__sous__report" } }, REPORT],
            answer: "Checked.",
            subagent: { type: "general-purpose", description: "Read the notes", calls: [write("sub.txt"), { tool: "Read", args: { file_path: "notes.txt" } }], text: "Sub done." },
          },
        ]);
        const step = c.step({ prompt: "Check add.", mode, tools: { allow: ["Read"] }, protocol: protocol(server) });
        writeFileSync(join(step.cwd, "notes.txt"), "read me");
        const harness = createHarness("claude", c.options);
        const result = await harness.run(step);
        assert.deepEqual(
          lines(c).flatMap((line) => (line.preToolUse ? [{ tool: line.preToolUse.tool, denied: line.preToolUse.denied }] : [])),
          [
            { tool: "Write", denied: true },
            { tool: "ToolSearch", denied: false },
            { tool: "mcp__sous__report", denied: false },
            { tool: "Agent", denied: false },
            { tool: "Write", denied: true },
            { tool: "Read", denied: false },
          ],
        );
        assert.equal(existsSync(join(step.cwd, "step.txt")), false);
        assert.equal(existsSync(join(step.cwd, "sub.txt")), false);
        const [sub] = subagentLines(c);
        assert.ok(sub, "the fake ran no subagent");
        assert.deepEqual(sub.calls[1]?.reply, { text: "read me", isError: false });
        assert.equal(server.calls.length, 1);
        // Both refused writes are in the result, the subagent's with its task id.
        assert.deepEqual(
          result.toolCalls?.filter((entry) => entry.tool === "Write").map((entry) => ({ subagent: entry.subagent, hook: entry.hook })),
          [
            { subagent: undefined, hook: true },
            { subagent: sub.id, hook: true },
          ],
        );
      });
    });
  }

  test("tools keeps Agent when the step has an allow list", async () => {
    const c = fakeCase(ROOT, "claude", [{ match: "^Check", answer: "Checked." }]);
    const harness = createHarness("claude", c.options);
    await harness.run(c.step({ prompt: "Check add.", tools: { allow: ["Read"] } }));
    const [line] = turnLines(c);
    assert.deepEqual([...(line?.tools ?? [])].sort(), ["Agent", "Read"]);
  });

  test("a kept program's next step folds in a late turn of the program's own and answers its own prompt", async () => {
    // The turn the program starts by itself comes after the grace, so the first step has ended and
    // its program is kept by then. The second step's prompt waits for that turn and runs after it.
    const late = { ...BACKGROUND, ownTurn: { answer: "The helper finished.", delayMs: GRACE_MS + 1000 } };
    const c = fakeCase(ROOT, "claude", [
      { match: "^Check", calls: [], answer: "Started a helper.", subagent: late },
      { match: "^Now sum", calls: [], answer: "The sum is 5." },
    ]);
    const harness = createHarness("claude", c.options);
    try {
      const first = await harness.run(c.step({ prompt: "Check add.", hold: true }));
      const second = await harness.run(c.step({ prompt: "Now sum 2 and 3.", resume: first.sessionId, hold: true }));
      assert.equal(first.text, "Started a helper.");
      assert.equal(first.ownTurns ?? 0, 0);
      assert.equal(second.text, "The sum is 5.");
      assert.equal(second.ownTurns, 1);
      assert.equal(new Set(turnLines(c).map((line) => line.pid)).size, 1, "both steps ran in one program");
      assert.ok(lines(c).some((line) => line.own === true), "the fake ran no turn of its own");
    } finally {
      await harness.release();
    }
  });

  test("a tell sent while a subagent holds the turn is folded in, and its turn is not one the program started by itself", async () => {
    const TOLD = "Also check sub.";
    const c = fakeCase(ROOT, "claude", [
      { match: "^Check", calls: [], answer: "Started a helper.", subagent: { ...BACKGROUND, delayMs: 1000 } },
      { match: "^Also", calls: [], answer: "Told." },
    ]);
    const harness = createHarness("claude", c.options);
    let send: Steer | undefined;
    let told: Promise<SteerOutcome> | undefined;
    const { events, history } = recorder();
    const record = events.history!;
    events.steer = (seam) => {
      if (seam) send = seam;
    };
    // The tell goes in once the step's own turn has answered, while its subagent runs.
    events.history = (entry) => {
      record(entry);
      if (entry.role === "assistant" && entry.text === "Started a helper.") setTimeout(() => (told = send?.(TOLD, "tell-1")), 200);
    };
    const result = await harness.run(c.step({ prompt: "Check add." }), events);
    assert.ok(told, "the tell was never sent");
    assert.equal(await told, "delivered");
    assert.equal(result.text, "Told.");
    // The subagent's turn counts. The tell's does not: sous started it.
    assert.equal(result.ownTurns, 1);
    assert.ok(
      history.some((entry) => entry.role === "user" && entry.text === TOLD),
      "the tell is not in the history",
    );
    assert.ok(
      history.some((entry) => entry.role === "assistant" && entry.text === "Told."),
      "the tell's turn is not in the history",
    );
  });

  test("a tell sent just before the grace ends is delivered, though Claude Code queues it after the grace, and its turn gives the step's answer", async () => {
    const TOLD = "Also check sub.";
    // The program's own turn comes after the grace, and Claude Code takes the tell in 500 ms after
    // it arrives, so the tell's queued frame comes after the grace too.
    const c = fakeCase(ROOT, "claude", [
      { match: "^Check", calls: [], answer: "Started a helper.", subagent: { ...BACKGROUND, ownTurn: { answer: "The helper finished.", delayMs: GRACE_MS + 1000 } } },
      { match: "^Also", calls: [], answer: "Told.", queuedDelayMs: 500 },
    ]);
    const harness = createHarness("claude", c.options);
    let send: Steer | undefined;
    let told: Promise<SteerOutcome> | undefined;
    const { events } = recorder();
    const record = events.subagent!;
    events.steer = (seam) => {
      if (seam) send = seam;
    };
    // The grace starts once the subagent's end is read. The tell goes in 100 ms before it ends.
    events.subagent = (event) => {
      record(event);
      if (event.ended) setTimeout(() => (told = send?.(TOLD, "tell-1")), GRACE_MS - 100);
    };
    const result = await harness.run(c.step({ prompt: "Check add." }), events);
    assert.ok(told, "the tell was never sent");
    assert.equal(await told, "delivered");
    assert.equal(result.text, "Told.");
    assert.equal(result.ownTurns, 1);
    assert.deepEqual(
      turnLines(c).map((line) => line.prompt),
      ["Check add.", TOLD],
      "the program did not run the tell's turn once, after the step's",
    );
  });

  test("usage sums the program's turns, with the last turn's cost", async () => {
    const c = fakeCase(ROOT, "claude", [
      { match: "^Check", calls: [], answer: "Started a helper.", subagent: BACKGROUND },
      { match: "^Plain", calls: [], answer: "Plain." },
    ]);
    const harness = createHarness("claude", c.options);
    // One turn with one answer, in a session of its own, gives what one of the program's turns spends.
    const one = (await harness.run(c.step({ prompt: "Plain." }))).usage;
    const both = (await harness.run(c.step({ prompt: "Check add." }))).usage;
    assert.ok(one && both, "a step gave no usage");
    assert.equal(both.input, 2 * one.input);
    assert.equal(both.output, 2 * one.output);
    assert.equal(both.total, 2 * one.total);
    // total_cost_usd is the session's cost so far, so the last result's is the step's.
    assert.ok(one.costUsd !== undefined && both.costUsd !== undefined, "a step gave no cost");
    assert.ok(Math.abs(both.costUsd - 2 * one.costUsd) < 1e-9, `cost ${both.costUsd}, one turn ${one.costUsd}`);
  });

  test("an ambient background task does not hold the turn, and the program is not kept either", async () => {
    const c = fakeCase(ROOT, "claude", [
      { match: "^Watch", calls: [], answer: "Watching.", backgroundShell: { command: "tail -f app.log", description: "Watch the log", ambient: true } },
      { match: "^Now look", calls: [], answer: "Looked." },
    ]);
    const harness = createHarness("claude", c.options);
    try {
      const started = Date.now();
      const first = await harness.run(c.step({ prompt: "Watch the log.", hold: true }));
      const elapsed = Date.now() - started;
      assert.equal(first.text, "Watching.");
      assert.ok(elapsed < GRACE_MS, `the turn took ${elapsed} ms`);
      const second = await harness.run(c.step({ prompt: "Now look at it.", resume: first.sessionId, hold: true }));
      assert.equal(second.text, "Looked.");
      assert.equal(new Set(turnLines(c).map((line) => line.pid)).size, 2, "the second turn ran in a kept program");
    } finally {
      await harness.release();
    }
  });
});

describe("the Stop hook of a Claude Code step", () => {
  test("a report call from a subagent's frames never counts as the step's report, even with no refusal", async () => {
    const turn = new ProtocolTurn();
    turn.begin(STOP);
    const agent = "toolu_agent";
    turn.frame({ type: "assistant", parent_tool_use_id: agent, message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_report", name: "mcp__sous__report", input: { status: "done" } }] } } as never, "a1234");
    turn.frame({ type: "user", parent_tool_use_id: agent, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_report", content: "sous took this report.", is_error: false }] } } as never, "a1234");
    assert.deepEqual(await turn.stop(false), { decision: "block", reason: STOP });
    assert.deepEqual(turn.result().toolCalls?.map((call) => ({ tool: call.tool, subagent: call.subagent })), [{ tool: "mcp__sous__report", subagent: "a1234" }]);
  });
});
