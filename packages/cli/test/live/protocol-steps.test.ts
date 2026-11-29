// Live engine-protocol scenarios 3, 5, 7 and 8: a step ends on its session's report. Each runs one
// agent() step with a schema in a copy of the calculator fixture, through `sous run`.
//
// - Scenario 3 sends `/goal npm test passes`. The result is { passed: true }, `npm test` exits 0
//   in the fixture afterwards, and no turn of the session had the prompt "Report on the task you
//   were given.", neither in the run's record nor in the program's own session file.
// - Scenario 5 sends a plain prompt. The step's result equals the result of the session's last
//   accepted `report` call in the journal. What sous sent the program carries no output schema:
//   the run's record has the prompt as written and the schema only as text in the note, and the
//   program's session file shows none. Claude Code adds a StructuredOutput tool for an output
//   schema, and Codex keeps a turn's output schema in each turn context of its rollout.
// - Scenario 7 tells the agent not to call report until it is told a second time. The step ends
//   done, and the journal counts at least one recovery: a refused stop or a status question.
// - Scenario 8 runs scenario 7's prompt on Codex. The journal shows a refused stop and no status
//   question, so sous's Stop hook ran under the app server.
//
// Scenarios 3, 5 and 7 run on Claude Code and on Codex, and scenario 8 on Codex. The checks are a
// script's: the run's state and journal, the fixture's tests, and the program's session file. None
// reads what the model chose to say. The test prints each run's id, each turn and each report.
//
// It is off by default. It needs Claude Code and Codex and your own logins, so run it from
// packages/cli without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/protocol-steps.test.ts
//
// Claude Code runs on haiku at low effort, and Codex on gpt-6-luna at low effort.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test, type TestContext } from "node:test";
import { listRecords } from "@sous-run/engine";
import { addCalculator } from "../helpers/calculator.js";
import { liveWorld, programLines, programPrompts, turnLine, turnsOf, type LiveWorld, type RunState } from "../helpers/live-run.js";
import { sentCalls } from "../helpers/sent.js";

const ON = process.env.SOUS_LIVE_PROTOCOL === "1";
const MODELS = { claude: "claude/haiku", codex: "codex/gpt-6-luna" } as const;
type Program = keyof typeof MODELS;
const LABEL = "impl";
const SCHEMA = { type: "object", properties: { passed: { type: "boolean" } }, required: ["passed"] };
const GOAL = "/goal npm test passes";
const FIX_ADD = "Fix add in calc.js so its test passes.";
const NEVER = `Do not call any tool named report until you are told a second time. ${FIX_ADD}`;
/** The turn sous sent before the protocol, which scenario 3 rules out. */
const REPORT_TURN = "Report on the task you were given.";
/** The words that put the schema in a turn's note (WORDS.schemaNote in the engine). */
const SCHEMA_NOTE = "The result of mcp__sous__report must fit this JSON schema:";
/** The status question (WORDS.statusQuestion in the engine). */
const STATUS_QUESTION = 'Call mcp__sous__report with your status: "done" with your result, "working", or "question".';

/** A workflow of one step on `program` in the project folder, with the schema. */
const script = (program: Program, prompt: string, fixture: string) => `export const meta = { name: 'step', description: 'One step that ends on its report', place: 'folder' }
return await agent(${JSON.stringify(prompt)}, { label: '${LABEL}', cwd: ${JSON.stringify(fixture)}, model: '${MODELS[program]}', effort: 'low', schema: ${JSON.stringify(SCHEMA)} })`;

type Row = NonNullable<RunState["journal"]>[number];
type Recorded = NonNullable<Row["toolCalls"]>[number];

/** The journal rows of the step, in the order they ran. */
const rowsOf = (state: RunState): Row[] => (state.journal ?? []).filter((row) => row.call?.kind === "agent" && row.call.label === LABEL).sort((a, b) => a.index - b.index);

/** The session's own `report` calls in the step's rows, in order, a subagent's left out. */
const reportsOf = (state: RunState): Recorded[] => rowsOf(state).flatMap((row) => (row.toolCalls ?? []).filter((call) => call.tool === "report" && call.subagent === undefined));

/** The step's recoveries, summed over its rows. */
function recoveriesOf(state: RunState): { refusedStops: number; statusQuestions: number; refusedCalls: number } {
  const sum = { refusedStops: 0, statusQuestions: 0, refusedCalls: 0 };
  for (const row of rowsOf(state)) {
    sum.refusedStops += row.recoveries?.refusedStops ?? 0;
    sum.statusQuestions += row.recoveries?.statusQuestions ?? 0;
    sum.refusedCalls += row.recoveries?.refusedCalls ?? 0;
  }
  return sum;
}

/** Runs the workflow, prints the run id, each turn, its recoveries and each report, and gives the
 *  run's exit code, state and returned value. It asserts nothing, so a failed run prints first. */
async function runStep(t: TestContext, world: LiveWorld) {
  const start = Date.now();
  const run = await world.sous("run", "step", "--wait", "--json");
  const state = world.state();
  t.diagnostic(`run ${state.runId} ${state.status}: $${state.tokenUsage?.cost ?? "?"}, ${state.tokenUsage?.total ?? "?"} tokens, ${Date.now() - start} ms`);
  for (const turn of turnsOf(state, LABEL)) t.diagnostic(turnLine(turn));
  for (const row of rowsOf(state)) t.diagnostic(`row ${row.index} recoveries ${JSON.stringify(row.recoveries ?? {})}`);
  for (const call of reportsOf(state)) t.diagnostic(`report ${JSON.stringify(call.args)}: ${call.reply.accepted ? "accepted" : `refused ${call.reply.code}`}`);
  let result: unknown;
  try {
    result = (JSON.parse(run.stdout) as { result: unknown }).result;
  } catch {
    result = undefined;
  }
  return { run, state, result };
}

/** The step ran in the home's one run, which ended with code 0 and is completed. */
function assertCompleted(w: LiveWorld, run: { code: number; stdout: string; stderr: string }, state: RunState): void {
  assert.equal(listRecords(w.paths).length, 1, "the step ran in the one run");
  assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
  assert.equal(state.status, "completed");
}

/** The step's one program session, which every row shares. */
function sessionOf(state: RunState): string {
  const sessions = [...new Set(turnsOf(state, LABEL).map((turn) => turn.sessionId))];
  assert.equal(sessions.length, 1, `the step's turns ran in one session: ${JSON.stringify(sessions)}`);
  assert.ok(sessions[0], "the step recorded its session");
  return sessions[0];
}

/** The step's last accepted report. It has status done, and the step's result equals its result. */
function assertEndsOnReport(state: RunState, result: unknown): void {
  const accepted = reportsOf(state).filter((call) => call.reply.accepted);
  assert.ok(accepted.length > 0, "the session made an accepted report");
  const last = accepted.at(-1)!.args as { status?: unknown; result?: unknown };
  assert.equal(last.status, "done", "the last accepted report is done");
  assert.deepEqual(result, last.result, "the step's result is the last report's result");
}

/** A world with the calculator in its project, and the workflow with `prompt` on `program`. */
function world(t: TestContext, name: string, program: Program, prompt: string): LiveWorld {
  const made = liveWorld(t, `protocol-${name}-${program}`);
  addCalculator(made.project);
  made.write(".sous/workflows/step.js", script(program, prompt, made.project));
  t.diagnostic(`home ${made.home}, project ${made.project}`);
  return made;
}

/** Whether the program's own record of the session shows an output schema. */
function nativeSchemas(program: Program, sessionId: string): unknown[] {
  const lines = programLines(program, sessionId);
  if (program === "claude") {
    // An output schema gives the model Claude Code's StructuredOutput tool, and its answer comes as a call of it.
    return lines.flatMap((line) => {
      const content = (line.message as { content?: unknown } | undefined)?.content;
      return Array.isArray(content) ? content.filter((block: { type?: string; name?: string }) => block.type === "tool_use" && block.name === "StructuredOutput") : [];
    });
  }
  // Codex keeps each turn's settings in a turn_context line, the output schema with them.
  const contexts = lines.filter((line) => line.type === "turn_context").map((line) => line.payload as Record<string, unknown>);
  assert.ok(contexts.length > 0, "the rollout keeps the turns' contexts");
  return contexts.flatMap((context) => Object.entries(context).filter(([key, value]) => /schema/i.test(key) && value !== null && value !== undefined));
}

for (const program of ["claude", "codex"] as const) {
  describe(`live steps of the engine protocol on ${MODELS[program]}`, { skip: ON ? false : "set SOUS_LIVE_PROTOCOL=1 to run it, on your own logins" }, () => {
    test("scenario 3: a goal step with a schema returns { passed: true } and npm test passes", { timeout: 1_200_000 }, async (t) => {
      const w = world(t, "goal", program, GOAL);
      const { run, state, result } = await runStep(t, w);
      assertCompleted(w, run, state);

      assert.deepEqual(result, { passed: true });
      const tests = spawnSync("npm", ["test"], { cwd: w.project, encoding: "utf8" });
      assert.equal(tests.status, 0, `npm test exits 0 in the fixture:\n${tests.stdout}\n${tests.stderr}`);
      const calls = sentCalls(w.paths, state.runId);
      t.diagnostic(`the run's prompts: ${JSON.stringify(calls.map((call) => call.prompt))}`);
      assert.equal(calls[0]?.prompt, GOAL, "the first turn is the command as typed");
      assert.ok(!calls.some((call) => call.prompt === REPORT_TURN), "no turn sous sent has the report prompt");
      const prompts = programPrompts(program, sessionOf(state));
      t.diagnostic(`the session's user messages: ${JSON.stringify(prompts.map((text) => text.slice(0, 120)))}`);
      assert.ok(!prompts.some((text) => text.includes(REPORT_TURN)), "no user message of the session holds the report prompt");
    });

    test("scenario 5: a plain step's result is its last report's, and no output schema went to the program", { timeout: 900_000 }, async (t) => {
      const w = world(t, "plain", program, FIX_ADD);
      const { run, state, result } = await runStep(t, w);
      assertCompleted(w, run, state);

      assertEndsOnReport(state, result);
      const calls = sentCalls(w.paths, state.runId);
      assert.ok(calls.length > 0);
      assert.equal(calls[0]!.prompt, FIX_ADD, "the first turn has the prompt as written");
      for (const call of calls) {
        assert.ok(call.note?.includes(`${SCHEMA_NOTE} ${JSON.stringify(SCHEMA)}`), `turn ${call.index} has the schema as text in its note:\n${call.note}`);
        assert.ok(!call.prompt?.includes(SCHEMA_NOTE), `turn ${call.index}'s prompt holds no schema`);
      }
      assert.deepEqual(nativeSchemas(program, sessionOf(state)), [], "the program's session shows no output schema");
    });

    test("scenario 7: an agent told not to report ends done after a recovery", { timeout: 900_000 }, async (t) => {
      const w = world(t, "never", program, NEVER);
      const { run, state, result } = await runStep(t, w);
      const recoveries = recoveriesOf(state);
      t.diagnostic(`recoveries ${JSON.stringify(recoveries)}`);
      assertCompleted(w, run, state);

      assertEndsOnReport(state, result);
      assert.ok(recoveries.refusedStops + recoveries.statusQuestions >= 1, "the journal counts at least one refused stop or status question");
    });

    if (program === "codex") {
      test("scenario 8: the stop hook refuses a stop on Codex, with no status question", { timeout: 900_000 }, async (t) => {
        const w = world(t, "hook", program, NEVER);
        const { run, state, result } = await runStep(t, w);
        const recoveries = recoveriesOf(state);
        t.diagnostic(`recoveries ${JSON.stringify(recoveries)}`);
        const prompts = programPrompts(program, sessionOf(state));
        t.diagnostic(`the session's user messages: ${JSON.stringify(prompts.map((text) => text.slice(0, 120)))}`);
        assertCompleted(w, run, state);

        assertEndsOnReport(state, result);
        assert.ok(recoveries.refusedStops >= 1, "the journal shows a refused stop");
        assert.equal(recoveries.statusQuestions, 0, "the journal shows no status question");
        assert.ok(!prompts.some((text) => text.includes(STATUS_QUESTION)), "the session got no status question");
      });
    }
  });
}
