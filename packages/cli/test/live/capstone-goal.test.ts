// Live capstone 4 of the engine protocol, goal with a helper, on Claude Code with haiku at low
// effort. One step runs `/goal npm test passes` in a copy of the calculator fixture, and its text
// tells the agent to give the divide bug to a background subagent and to fix the other four
// itself. A code step then runs npm test.
//
// The check is the capstone's line of ACCEPTANCE.md, read from the record, never from the model's
// words: npm test passes, the step's journal rows list one subagent, and no turn of the step's
// session has the prompt "Report on the task you were given.". A run whose record shows no
// subagent fails, since the agent never tried.
//
// It runs on Claude Code only. Codex runs a goal through thread/goal/set, and the lead left
// capstone 4's Codex run out (the last stage's plan, decision 6).
//
// It is off by default. It needs Claude Code and your own login, so run it from packages/cli
// without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/capstone-goal.test.ts
//
// The sous home and the project are new temporary folders. Claude Code keeps its session under
// its own folder, as a session opened by hand does; the test reads it and writes nothing there.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describe, test } from "node:test";
import { readState } from "@sous-run/engine/testing";
import { capstoneProject, dropOuterSession, liveSkip, sessionPrompts } from "../helpers/capstones.js";
import { liveWorld, programLines, turnLine, turnsOf } from "../helpers/live-run.js";

const GOAL = "/goal npm test passes. Give the bug in divide in calc.js to one background subagent, and fix the other four bugs yourself.";
const OBJECTIVE = GOAL.slice("/goal ".length);
const WORKFLOW = `export const meta = { name: "goal-helper", description: "A goal step that gives one bug to a background subagent", place: "folder" }

const fixed = await agent(${JSON.stringify(GOAL)}, { label: "goal", model: "claude/haiku", effort: "low" })
const tests = await sh("npm test", { label: "tests", allowFail: true })
return { fixed, tests: tests.code }
`;
const REPORT_TURN = "Report on the task you were given.";

const skip = liveSkip(["claude"]);
dropOuterSession();

/** npm test in the folder: its exit code and the last lines it printed. */
function npmTest(cwd: string): { code: number; tail: string } {
  const env: NodeJS.ProcessEnv = { npm_config_update_notifier: "false" };
  for (const [name, value] of Object.entries(process.env)) if (name !== "NODE_TEST_CONTEXT" && !name.toLowerCase().startsWith("npm_")) env[name] = value;
  try {
    const out = execFileSync("npm", ["test"], { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, tail: out.split("\n").slice(-10).join("\n") };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string };
    return { code: typeof failed.status === "number" ? failed.status : 1, tail: String(failed.stdout ?? "").split("\n").slice(-10).join("\n") };
  }
}

/** Each Agent call of the step's own session file, as Claude Code kept it: its description and whether it ran in the background. */
function agentCalls(sessionId: string): Array<{ description?: unknown; background: boolean }> {
  type Block = { type?: string; name?: string; input?: { description?: unknown; run_in_background?: unknown } };
  return programLines("claude", sessionId).flatMap((line) => {
    const content = (line.message as { content?: unknown } | undefined)?.content;
    if (line.type !== "assistant" || line.isSidechain === true || !Array.isArray(content)) return [];
    return (content as Block[])
      .filter((block) => block.type === "tool_use" && (block.name === "Agent" || block.name === "Task"))
      .map((block) => ({ description: block.input?.description, background: block.input?.run_in_background === true }));
  });
}

describe("live capstone 4, goal with a helper, on claude/haiku", { skip }, () => {
  test("npm test passes, the step's rows list one subagent, and no turn has the report prompt", { timeout: 1_500_000 }, async (t) => {
    const world = liveWorld(t, "capstone-goal");
    capstoneProject(world.project, world.paths, { name: "goal-helper", workflow: WORKFLOW });
    t.diagnostic(`home ${world.home}, project ${world.project}`);
    assert.notEqual(npmTest(world.project).code, 0, "npm test fails before the run");

    const start = Date.now();
    const run = await world.sous("run", "goal-helper", "--wait", "--json");
    let ran: { runId?: string; result?: { tests?: unknown } } = {};
    try {
      ran = JSON.parse(run.stdout) as typeof ran;
    } catch {
      assert.fail(`sous run printed no JSON: ${run.stdout}\n${run.stderr}`);
    }
    const state = ran.runId ? readState(world.paths, ran.runId) : undefined;
    assert.ok(state, `the run has a state: ${run.stdout}\n${run.stderr}`);
    const turns = turnsOf(state, "goal");
    for (const turn of turns) t.diagnostic(turnLine(turn));
    t.diagnostic(`run ${state.runId} ${state.status}: $${state.tokenUsage?.cost ?? "?"}, ${state.tokenUsage?.total ?? "?"} tokens, ${Date.now() - start} ms`);
    const rows = (state.journal ?? []).filter((row) => row.call?.kind === "agent" && row.call.label === "goal");
    for (const row of rows) t.diagnostic(`goal row ${row.index} on ${row.call?.kind === "agent" ? row.call.model : "?"} (session ${row.session?.model ?? "?"}, effort ${row.session?.effort ?? "?"}): ${JSON.stringify(row.result)}, subagents ${JSON.stringify(row.subagents ?? [])}, recoveries ${JSON.stringify(row.recoveries ?? {})}`);
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    assert.equal(state.status, "completed");

    // npm test passes, in the run's code step and in the project afterwards.
    const after = npmTest(world.project);
    t.diagnostic(`npm test after the run: exit ${after.code}\n${after.tail}`);
    assert.equal(ran.result?.tests, 0, "the run's npm test step failed");
    assert.equal(after.code, 0, "npm test fails in the project");

    // One subagent is on record, under the step, and it ended completed before the step did, on
    // the step's done report.
    const subagents = rows.flatMap((row) => row.subagents ?? []);
    assert.ok(subagents.length > 0, "the record shows no subagent started, so the capstone did not run");
    assert.equal(subagents.length, 1, `the step's rows list one subagent: ${JSON.stringify(subagents)}`);
    assert.equal(subagents[0]!.ended, "completed", `the subagent ended completed: ${JSON.stringify(subagents)}`);
    assert.equal((rows.at(-1)?.result as { status?: unknown } | undefined)?.status, "done", `the step ended on a done report: ${JSON.stringify(rows.at(-1)?.result)}`);

    // No report turn: the step's one session got the goal as written and never the report prompt.
    const sessions = [...new Set(turns.map((turn) => turn.sessionId))];
    assert.equal(sessions.length, 1, `the step ran in one session: ${JSON.stringify(sessions)}`);
    const sessionId = sessions[0];
    assert.ok(sessionId, "the step recorded its session");
    const prompts = sessionPrompts("claude", sessionId);
    t.diagnostic(`the session's user messages: ${JSON.stringify(prompts.map((text) => text.slice(0, 160)))}`);
    const calls = agentCalls(sessionId);
    t.diagnostic(`the step's Agent calls: ${JSON.stringify(calls)}`);
    // The one subagent ran in the background: Claude Code's own file holds one Agent call, with run_in_background.
    assert.deepEqual(
      calls.map((call) => call.background),
      [true],
      `the step made one Agent call, in the background: ${JSON.stringify(calls)}`,
    );
    assert.match(prompts[0] ?? "", /<command-name>\/goal<\/command-name>/);
    assert.ok(prompts[0]!.includes(OBJECTIVE), prompts[0]);
    assert.equal(prompts.filter((text) => text.includes(REPORT_TURN)).length, 0, "a turn of the session had the report prompt");
    assert.ok(
      state.agents.every((agent) => agent.prompt !== REPORT_TURN),
      JSON.stringify(state.agents.map((agent) => agent.prompt)),
    );
  });
});
