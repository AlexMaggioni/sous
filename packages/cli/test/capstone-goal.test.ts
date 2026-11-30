// Capstone 4 of the engine protocol, goal with a helper, on the stand-in Claude Code. One step
// runs `/goal npm test passes`, and its text tells the agent to give the divide bug to a
// background subagent and to fix the other four itself. A code step then runs npm test.
//
// The check is the capstone's line of ACCEPTANCE.md: npm test passes, the step's journal row lists
// one subagent, and no turn of the step's session has the prompt "Report on the task you were
// given.". The stand-in plays the goal as two model turns. In the first it starts the subagent in
// the background; in the last it fixes add, subtract, multiply and power with Edit calls, and the
// goal's turn ends with no report. The subagent then fixes divide, and the program starts a turn
// by itself in which the step reports done.
//
// The test holds its own copy of the workflow's text, the one in proof/last/capstones/4.js.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";
import { readState } from "@sous-run/engine/testing";
import { capstoneProject, sessionPrompts } from "./helpers/capstones.js";
import { fakeWorld, type FakeRule } from "./helpers/fake-world.js";

const GOAL = "/goal npm test passes. Give the bug in divide in calc.js to one background subagent, and fix the other four bugs yourself.";
const WORKFLOW = `export const meta = { name: "goal-helper", description: "A goal step that gives one bug to a background subagent", place: "folder" }

const fixed = await agent(${JSON.stringify(GOAL)}, { label: "goal", model: "claude/haiku", effort: "low" })
const tests = await sh("npm test", { label: "tests", allowFail: true })
return { fixed, tests: tests.code }
`;
const REPORT_TURN = "Report on the task you were given.";
const RESULT = "npm test passes.";

/** An Edit of calc.js that replaces one function's body line, with the function's first line so the old text is unique. */
const edit = (name: string, bug: string, fix: string) => ({ tool: "Edit", args: { file_path: "calc.js", old_string: `export function ${name}(a, b) {\n  ${bug}`, new_string: `export function ${name}(a, b) {\n  ${fix}` } });

const RULES: FakeRule[] = [
  {
    match: "^/goal ",
    goal: 2,
    calls: [edit("add", "return a - b;", "return a + b;"), edit("subtract", "return b - a;", "return a - b;"), edit("multiply", "return a * a;", "return a * b;"), edit("power", "return a * b;", "return a ** b;")],
    answer: "Fixed four. A helper fixes divide.",
    subagent: {
      type: "general-purpose",
      description: "Fix divide",
      calls: [edit("divide", "return Math.floor(a / b);", "return a / b;")],
      text: "HELPER-TEXT: divide keeps its fraction.",
      background: true,
      delayMs: 200,
      ownTurn: { calls: [{ tool: "report", args: { status: "done", result: RESULT } }], answer: "OWN-TURN: npm test passes." },
    },
  },
];

/** npm test in the folder, outside this test's runner: its exit code. */
function npmTest(cwd: string): number {
  const env: NodeJS.ProcessEnv = { npm_config_update_notifier: "false" };
  for (const [name, value] of Object.entries(process.env)) if (name !== "NODE_TEST_CONTEXT" && !name.toLowerCase().startsWith("npm_")) env[name] = value;
  try {
    execFileSync("npm", ["test"], { cwd, env, stdio: "ignore" });
    return 0;
  } catch (error) {
    return typeof (error as { status?: unknown }).status === "number" ? (error as { status: number }).status : 1;
  }
}

describe("capstone 4, goal with a helper, on the stand-in claude", () => {
  it("passes npm test, lists one subagent on the step's row, and has no report turn", async (t) => {
    const world = fakeWorld(t, { rules: RULES });
    capstoneProject(world.projectDir, world.paths, { name: "goal-helper", workflow: WORKFLOW });
    assert.notEqual(npmTest(world.projectDir), 0, "npm test fails before the run");

    const run = await world.sous("run", "goal-helper", "--wait", "--json");
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}\n${JSON.stringify(world.log(), null, 2)}`);
    const { runId, result } = JSON.parse(run.stdout) as { runId: string; result: { fixed: unknown; tests: unknown } };
    const state = readState(world.paths, runId);
    assert.ok(state, "the run has a state");
    assert.equal(state.status, "completed");

    // npm test passes, in the run's code step and in the project afterwards.
    assert.equal(result.tests, 0, "the run's npm test step passed");
    assert.equal(npmTest(world.projectDir), 0, "npm test passes in the project");

    // The stand-in played the goal, and the step's row lists the one subagent it started.
    const log = world.log();
    assert.deepEqual(
      log.filter((line) => line.goal).map((line) => line.goal),
      [
        { turn: 1, of: 2 },
        { turn: 2, of: 2 },
      ],
    );
    const rows = (state.journal ?? []).filter((row) => row.call?.kind === "agent" && row.call.label === "goal");
    const subagents = rows.flatMap((row) => row.subagents ?? []);
    assert.equal(subagents.length, 1, `the step's rows list one subagent: ${JSON.stringify(rows.map((row) => row.subagents))}`);
    assert.equal(subagents[0]!.ended, "completed");
    const played = log.flatMap((line) => (line.subagent ? [line.subagent as { id: string }] : []));
    assert.deepEqual(
      played.map((sub) => sub.id),
      [subagents[0]!.id],
      "the row's subagent is the one the program ran",
    );
    assert.equal(result.fixed, RESULT, "the step's result is its own report's");
    assert.doesNotMatch(JSON.stringify(result), /HELPER-TEXT|OWN-TURN/);

    // No report turn: the session's own file holds no such prompt, and neither does the run.
    const sessionId = rows[0]?.session?.sessionId ?? state.agents.find((agent) => agent.callIndex === rows[0]?.index)?.session?.sessionId;
    assert.ok(sessionId, "the step recorded its session");
    const prompts = sessionPrompts("claude", sessionId, { fakes: world.dir });
    assert.ok(
      prompts.some((text) => text.includes(GOAL)),
      `the program got the goal as written: ${JSON.stringify(prompts)}`,
    );
    assert.equal(prompts.filter((text) => text.includes(REPORT_TURN)).length, 0, `a turn had the report prompt: ${JSON.stringify(prompts)}`);
    assert.ok(
      state.agents.every((agent) => agent.prompt !== REPORT_TURN),
      JSON.stringify(state.agents.map((agent) => agent.prompt)),
    );
  });
});
