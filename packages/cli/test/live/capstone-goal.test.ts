// Live capstone 4 of the engine protocol, goal with a helper, on Claude Code with haiku at low
// effort, and again on Codex with gpt-6-luna at low effort. One step runs `/goal npm test passes`
// in a copy of the calculator fixture, and its text tells the agent to give the divide bug to a
// background subagent and to fix the other four itself. A code step then runs npm test.
//
// The check is the capstone's line of ACCEPTANCE.md, read from the record, never from the model's
// words: npm test passes, the step's journal rows list one subagent, and no turn of the step's
// session has the prompt "Report on the task you were given.". A run whose record shows no
// subagent fails, since the agent never tried.
//
// Each program keeps its own record of the step's session, and the test reads each one:
//
// - On Claude Code, its session file holds one Agent call, with run_in_background, and its first
//   user message is the goal as Claude Code keeps a slash command.
// - Codex has no Agent call and no background flag. Its model spawns a child thread, and sous
//   records the child by that thread's id, from the subAgentActivity item on the step's turn
//   (DESIGN, "The programs' own subagents"). The harness holds the step's turn until the child's
//   turn ends, so the child ends before the step does, whether or not the parent waits. So on
//   Codex the subagent sous recorded must be a thread other than the step's, with a rollout of its
//   own. Codex takes the goal through thread/goal/set, and its rollout keeps no "/goal" message,
//   only the goal's own context lines. So on Codex the run's record must hold the goal as the
//   step's first prompt, as typed, as scenario 3 checks it there. No user message of the rollout
//   may hold the report prompt, as on Claude Code.
//
// The Codex case has its own wording of the helper, after the same "/goal npm test passes": it
// names the spawn_agent tool, says not to fix divide itself, and says to wait for the subagent.
// With Claude Code's wording, gpt-6-luna at low effort fixed divide itself and started no subagent
// in both runs on a scratch CODEX_HOME (runs mx3p4urq-ciemvs and mx3p9e9i-zky5co), the second
// time saying background delegation was unavailable though Codex offered spawn_agent. ACCEPTANCE's
// "How each scenario proves itself" allows a live prompt worded so the smallest models do what
// the scenario needs, as scenario 2 does. The checks are the same for both wordings.
//
// It is off by default. It needs Claude Code and Codex and your own logins, so run it from
// packages/cli without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/capstone-goal.test.ts
//
// --test-name-pattern "on codex/gpt-6-luna" runs one program's case alone.
//
// The sous home and the project are new temporary folders. Claude Code keeps its session under
// your own config folder, as a session opened by hand does; the test reads it and writes nothing
// there. Codex runs on a scratch CODEX_HOME that holds only a copy of your auth.json and a config
// with the update check off, as in protocol-join.test.ts, so the model sees none of your own MCP
// servers. The test reads the rollouts before it removes that folder.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import { describe, test } from "node:test";
import { readState } from "@sous-run/engine/testing";
import { capstoneProject, dropOuterSession, liveSkip, sessionPrompts } from "../helpers/capstones.js";
import { liveWorld, programLines, scratchCodexHome, turnLine, turnsOf } from "../helpers/live-run.js";
import { sentCalls } from "../helpers/sent.js";

const GOAL = "/goal npm test passes. Give the bug in divide in calc.js to one background subagent, and fix the other four bugs yourself.";
const OBJECTIVE = GOAL.slice("/goal ".length);
/** The Codex case's goal: the same "/goal npm test passes", with the helper worded for Codex. See the head of the file. */
const CODEX_GOAL = "/goal npm test passes. Use the spawn_agent tool to start one subagent that fixes the bug in divide in calc.js, and do not fix divide yourself. Fix the other four bugs yourself, wait for the subagent, then report done.";
const WORKFLOW = `export const meta = { name: "goal-helper", description: "A goal step that gives one bug to a background subagent", place: "folder" }

const fixed = await agent(${JSON.stringify(GOAL)}, { label: "goal", model: "claude/haiku", effort: "low" })
const tests = await sh("npm test", { label: "tests", allowFail: true })
return { fixed, tests: tests.code }
`;
const REPORT_TURN = "Report on the task you were given.";
const MODELS = { claude: "claude/haiku", codex: "codex/gpt-6-luna" } as const;
/** The workflow on each program: the same text, with the program's model, and on Codex its own goal. */
const WORKFLOWS = { claude: WORKFLOW, codex: WORKFLOW.replace('model: "claude/haiku"', 'model: "codex/gpt-6-luna"').replace(JSON.stringify(GOAL), JSON.stringify(CODEX_GOAL)) } as const;
/** Each program's goal, as its workflow holds it. */
const GOALS = { claude: GOAL, codex: CODEX_GOAL } as const;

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

/** The names of the tool calls in a Codex rollout, oldest first, to print. */
function codexCalls(threadId: string): string[] {
  return programLines("codex", threadId).flatMap((line) => {
    const payload = line.payload as { type?: string; name?: string; namespace?: string } | undefined;
    if (line.type !== "response_item" || (payload?.type !== "function_call" && payload?.type !== "custom_tool_call")) return [];
    return [[payload.namespace, payload.name].filter(Boolean).join(".")];
  });
}

/** The tools Codex offered a thread, as namespace.name, from its rollout, to print. */
function codexTools(threadId: string): string[] {
  type Tool = { type?: string; name?: string; tools?: Tool[] };
  const names = (tools: Tool[], space?: string): string[] => tools.flatMap((tool) => (tool.tools ? names(tool.tools, tool.name) : [[space, tool.name].filter(Boolean).join(".")]));
  return programLines("codex", threadId).flatMap((line) => {
    const payload = line.payload as { type?: string; tools?: Tool[] } | undefined;
    return line.type === "response_item" && payload?.type === "additional_tools" ? names(payload.tools ?? []) : [];
  });
}

for (const program of ["claude", "codex"] as const) {
  describe(`live capstone 4, goal with a helper, on ${MODELS[program]}`, { skip: liveSkip([program]) }, () => {
    test("npm test passes, the step's rows list one subagent, and no turn has the report prompt", { timeout: 1_500_000 }, async (t) => {
      const world = liveWorld(t, program === "claude" ? "capstone-goal" : "capstone-goal-codex");
      if (program === "codex") scratchCodexHome(t, dirname(world.home));
      assert.ok(WORKFLOWS[program].includes(`model: "${MODELS[program]}"`), "the workflow names the program's model");
      assert.ok(WORKFLOWS[program].includes(JSON.stringify(GOALS[program])), "the workflow holds the program's goal");
      capstoneProject(world.project, world.paths, { name: "goal-helper", workflow: WORKFLOWS[program] });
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

      if (program === "codex") {
        for (const id of new Set(turns.map((turn) => turn.sessionId))) {
          if (!id) continue;
          t.diagnostic(`the tools Codex offered the step's thread ${id}: ${JSON.stringify([...new Set(codexTools(id))])}`);
          t.diagnostic(`the step's tool calls in its rollout: ${JSON.stringify(codexCalls(id))}`);
        }
      }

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
      const prompts = sessionPrompts(program, sessionId);
      t.diagnostic(`the session's user messages: ${JSON.stringify(prompts.map((text) => text.slice(0, 160)))}`);
      assert.equal(prompts.filter((text) => text.includes(REPORT_TURN)).length, 0, "a turn of the session had the report prompt");
      assert.ok(
        state.agents.every((agent) => agent.prompt !== REPORT_TURN),
        JSON.stringify(state.agents.map((agent) => agent.prompt)),
      );
      if (program === "codex") {
        // Codex: the subagent is a thread of its own, which Codex kept a rollout of, and the goal
        // went to Codex as typed. See the head of the file.
        const child = subagents[0]!.id;
        assert.notEqual(child, sessionId, "the subagent is a thread other than the step's");
        const childLines = programLines("codex", child);
        t.diagnostic(`the subagent's thread ${child}: ${childLines.length} rollout lines, tool calls ${JSON.stringify(codexCalls(child))}`);
        assert.ok(childLines.length > 0, `Codex kept a rollout of the subagent's thread ${child}`);
        const sent = sentCalls(world.paths, state.runId).filter((call) => call.label === "goal");
        t.diagnostic(`the run's prompts of the step: ${JSON.stringify(sent.map((call) => call.prompt))}`);
        assert.equal(sent[0]?.prompt, CODEX_GOAL, "the step's first prompt is the goal as typed");
        assert.ok(!sent.some((call) => call.prompt === REPORT_TURN), "no turn sous sent has the report prompt");
        return;
      }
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
    });
  });
}
