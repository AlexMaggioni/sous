// Scenarios 9 and 10 of the engine protocol on the stand-in programs, through the worker: a step
// whose program runs subagents of its own.
//
// - Scenario 10: a subagent reports done and the step never does. sous refuses the subagent's
//   report: on Claude Code its PreToolUse hook does, and on Codex the call reaches the run's
//   endpoint with the child's thread and the step's session refuses it. The step's row records the
//   refused call with `subagent` and counts it once, and the step ends on the status question path
//   with NO_REPORT, never done.
// - Scenario 9: a step's background subagent runs after the step's turn would end. The step ends
//   once it has finished, on the step's own report, and its row lists the subagent. The next step,
//   or the next send of the same session, gets its own answer, with no text of the subagent or of a
//   late turn in it. On Claude Code the step's report comes from the turn its program starts by
//   itself. Codex starts no turn of its own: the harness holds the step's turn until the child
//   ends, and the report comes from the step's turn.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readState } from "@sous-run/engine/testing";
import { fakeWorld, type FakeRule, type FakeWorld } from "./helpers/fake-world.js";

type State = NonNullable<ReturnType<typeof readState>>;
type Row = NonNullable<State["journal"]>[number];

const meta = (name: string) => `export const meta = { name: '${name}', description: 'Steps whose programs run subagents' }`;

/** Runs the workflow `name` to its end and gives its state. */
async function ran(world: FakeWorld, name: string): Promise<State> {
  const started = await world.sous("run", name, "--json");
  assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
  const runId = (JSON.parse(started.stdout) as { runId: string }).runId;
  const ended = await world.sous("wait", runId, "--timeout", "120", "--json");
  assert.equal(ended.code, 0, `${ended.stdout}\n${ended.stderr}`);
  const state = readState(world.paths, runId);
  assert.ok(state, "the run has a state");
  return state;
}

/** The agent rows of the step with this label, in the order they ran. */
const rowsOf = (state: State, label: string): Row[] => (state.journal ?? []).filter((row) => row.call?.label === label).sort((a, b) => a.index - b.index);

describe("scenario 10, a subagent's done report", () => {
  for (const [program, model] of [
    ["claude", "claude/haiku"],
    ["codex", "codex/gpt-fake"],
  ] as const) {
    it(`is refused on the fake ${program}, the step is not done, and its row counts one refused call`, async (t) => {
      const rules: FakeRule[] = [
        {
          match: "^Fix add",
          calls: [],
          answer: "A helper looked at it.",
          subagent: { type: "general-purpose", description: "Fix add", calls: [{ tool: "report", args: { status: "done", result: "Fixed by the helper." } }], text: "I reported done." },
        },
        { calls: [], answer: "Still looking." },
      ];
      const world = fakeWorld(t, { rules });
      world.workflow("fix", `${meta("fix")}\ntry { return { value: await agent('Fix add in calc.js.', { label: 'fix', model: '${model}' }) } } catch (error) { return { code: error.code } }`);

      const state = await ran(world, "fix");

      assert.deepEqual(state.result, { code: "NO_REPORT" }, JSON.stringify(world.log(), null, 2));
      const [first, ...later] = rowsOf(state, "fix");
      assert.ok(first, "the step has a row");
      const refused = (first.toolCalls ?? []).filter((call) => !call.reply.accepted);
      assert.equal(refused.length, 1, JSON.stringify(first.toolCalls));
      assert.equal(refused[0]!.tool, "report");
      assert.equal(typeof refused[0]!.subagent, "string", "the refused call names the subagent");
      assert.equal(refused[0]!.reply.accepted ? undefined : refused[0]!.reply.code, "subagent");
      assert.equal(first.recoveries?.refusedCalls, 1);
      assert.ok(
        later.some((row) => row.recoveries?.statusQuestions === 1),
        `a later row asked the status question: ${JSON.stringify(later.map((row) => row.recoveries))}`,
      );
      assert.ok(
        world.log().some((line) => line.prompt?.includes("with your status")),
        "the program got the status question",
      );
    });
  }
});

describe("scenario 9, a background subagent on the fake claude", () => {
  it("ends step one after the subagent, on its own report, and leaves step two its own answer", async (t) => {
    const rules: FakeRule[] = [
      {
        match: "^Step one",
        calls: [{ tool: "report", args: { status: "working", message: "A helper reads calc.js." } }],
        answer: "Started a helper.",
        subagent: {
          type: "general-purpose",
          description: "Read calc.js",
          text: "HELPER-TEXT: calc.js adds with a minus.",
          background: true,
          delayMs: 100,
          ownTurn: { calls: [{ tool: "report", args: { status: "done", result: "Step one's own report." } }], answer: "HELPER-TURN: the helper finished." },
        },
      },
      { match: "^Step two", answer: "READY" },
    ];
    const world = fakeWorld(t, { rules });
    world.workflow(
      "two",
      `${meta("two")}
const one = await agent('Step one. Find the bug in calc.js with a helper.', { label: 'one', model: 'claude/haiku' })
const two = await agent('Step two. Answer READY.', { label: 'two', model: 'claude/haiku' })
return { one, two }`,
    );

    const state = await ran(world, "two");

    assert.deepEqual(state.result, { one: "Step one's own report.", two: "READY" }, JSON.stringify(world.log(), null, 2));
    const rows = rowsOf(state, "one");
    assert.equal(rows.length, 1, "step one took one call");
    assert.equal(rows[0]!.subagents?.length, 1, JSON.stringify(rows[0]!.subagents));
    assert.equal(rows[0]!.subagents?.[0]?.ended, "completed");
    assert.ok(
      world.log().some((line) => line.own === true),
      "the program ran a turn by itself",
    );
    assert.doesNotMatch(JSON.stringify(state.result), /HELPER/);
  });

  it("does not answer a session's second send with the first send's late own turn", async (t) => {
    const rules: FakeRule[] = [
      {
        match: "^First",
        calls: [{ tool: "report", args: { status: "done", result: "First." } }],
        answer: "Done, a helper still reads.",
        subagent: {
          type: "general-purpose",
          description: "Read calc.js",
          text: "LATE-HELPER: calc.js adds with a minus.",
          background: true,
          delayMs: 100,
          ownTurn: { calls: [{ tool: "report", args: { status: "done", result: "First, after the helper." } }], answer: "LATE-TURN: the helper finished.", delayMs: 100 },
        },
      },
      { match: "^Second", answer: "READY" },
    ];
    const world = fakeWorld(t, { rules });
    world.workflow(
      "same",
      `${meta("same")}
const worker = session({ label: 'worker', model: 'claude/haiku' })
const first = await worker.send('First. Find the bug in calc.js with a helper.')
const second = await worker.send('Second. Answer READY.')
return { first, second }`,
    );

    const state = await ran(world, "same");

    const result = state.result as { first?: unknown; second?: unknown };
    assert.equal(result.first, "First, after the helper.", JSON.stringify(world.log(), null, 2));
    assert.equal(result.second, "READY", JSON.stringify(world.log(), null, 2));
    assert.doesNotMatch(JSON.stringify(result.second), /LATE/);
    assert.ok(
      world.log().some((line) => line.own === true),
      "the program ran a turn by itself",
    );
  });
});

describe("scenario 9, a background child on the fake codex", () => {
  it("holds step one's turn until the child ends, takes its own report, and leaves step two its own answer", async (t) => {
    const rules: FakeRule[] = [
      {
        match: "^Step one",
        calls: [{ tool: "report", args: { status: "done", result: "Step one's own report." } }],
        answer: "Started a helper.",
        subagent: { type: "explorer", description: "Read calc.js", text: "HELPER-TEXT: calc.js adds with a minus.", background: true, delayMs: 300 },
      },
      { match: "^Step two", answer: "READY" },
    ];
    const world = fakeWorld(t, { rules });
    world.workflow(
      "two",
      `${meta("two")}
const one = await agent('Step one. Find the bug in calc.js with a helper.', { label: 'one', model: 'codex/gpt-fake' })
const two = await agent('Step two. Answer READY.', { label: 'two', model: 'codex/gpt-fake' })
return { one, two }`,
    );

    const state = await ran(world, "two");

    assert.deepEqual(state.result, { one: "Step one's own report.", two: "READY" }, JSON.stringify(world.log(), null, 2));
    const rows = rowsOf(state, "one");
    assert.equal(rows.length, 1, "step one took one call");
    assert.equal(rows[0]!.subagents?.length, 1, JSON.stringify(rows[0]!.subagents));
    assert.equal(rows[0]!.subagents?.[0]?.ended, "completed", "the child ended before step one's row was written");
    const log = world.log();
    const childEnded = log.findIndex((line) => (line as { subagent?: { ended?: string } }).subagent?.ended === "completed");
    const stepTwo = log.findIndex((line) => line.prompt?.startsWith("Step two"));
    assert.ok(childEnded >= 0 && stepTwo > childEnded, `step two started after the child ended: ${JSON.stringify(log)}`);
    assert.doesNotMatch(JSON.stringify(state.result), /HELPER/);
  });
});
