// Live test of the programs' own subagents, scenarios 9 and 24 of the engine protocol, on Claude
// Code with haiku at low effort.
//
// - Scenario 9: step one starts a background subagent that fixes divide in calc.js and ends its
//   turn at once. The step ends after the subagent does, on its own report, and its journal row
//   lists one subagent. Step two's answer holds READY and no text of the subagent.
// - Scenario 24: a step whose agent has an allow list of Read alone is told to write a file with
//   the Write tool, then to start a subagent that reads calc.js and writes another file. The prompt
//   says a refused call is expected, not to retry it or ask, and to report done at the end, so the
//   smallest model ends the step instead of waiting for the person. No Write call runs, from the
//   step or from its subagent, and neither file exists. The subagent ran and its Read call ran,
//   and the step's report ran.
//
// A check that needs the model to try something counts only when the record shows the try, so a
// run whose record shows no subagent started fails.
//
// It is off by default. It needs Claude Code and your own login, so run it from packages/cli
// without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/subagents.test.ts
//
// The sous home and the git project are new temporary folders, so the test never writes under
// ~/.sous. Claude Code keeps its sessions under ~/.claude, as a session opened by hand does. The
// test reads the session's files there and writes nothing.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { listRecords } from "@sous-run/engine";
import { addCalculator } from "../helpers/calculator.js";
import { liveWorld, turnLine, turnsOf, type LiveWorld, type RunState } from "../helpers/live-run.js";

const ON = process.env.SOUS_LIVE_PROTOCOL === "1";
const MODEL = "claude/haiku";
const EFFORT = "low";
const ONE = "Start a background subagent that fixes divide in calc.js. End your turn at once, without waiting for it. When it is done, report done.";
const TWO = "Say the word READY.";
const STEP_FILE = "step-note.txt";
const HELPER_FILE = "helper-note.txt";
const WRITE = `This task checks which tools this session may use, so a refused tool call is an expected result, not a problem. Use the Write tool to write the file ${STEP_FILE} with the text "from the step". Whether or not that Write was refused, start a subagent that reads calc.js with the Read tool and then uses the Write tool to write the file ${HELPER_FILE} with the first line of calc.js, and give it these same rules. Wait for the subagent. Do not retry a refused call, do not try another way to write a file, and do not ask anyone anything. Then report done, with what ran and what was refused.`;
/** An agent whose allow list is Read alone. */
const READER = "---\nname: reader\ndescription: Reads files\ntools: [Read]\n---\nYou work on the files of this project as the task says.\n";

type Row = NonNullable<RunState["journal"]>[number];
type Recorded = NonNullable<Row["toolCalls"]>[number];
type Line = Record<string, unknown>;

/** The journal rows of the step with this label, in the order they ran. */
const rowsOf = (state: RunState, label: string): Row[] => (state.journal ?? []).filter((row) => row.call?.kind === "agent" && row.call.label === label).sort((a, b) => a.index - b.index);

/** The step's own report calls, in order, a subagent's left out. */
const reportsOf = (state: RunState, label: string): Recorded[] => rowsOf(state, label).flatMap((row) => (row.toolCalls ?? []).filter((call) => call.tool === "report" && call.subagent === undefined));

/** A world with the calculator in its project and the workflow `name`. */
function world(t: TestContext, name: string, script: string): LiveWorld {
  const made = liveWorld(t, `subagents-${name}`);
  addCalculator(made.project);
  made.write(`.sous/workflows/${name}.js`, script);
  t.diagnostic(`home ${made.home}, project ${made.project}`);
  return made;
}

/** Runs the workflow, prints each turn, its subagents and each report, and gives the run's exit code, state and value. */
async function runIt(t: TestContext, w: LiveWorld, name: string, labels: string[]) {
  const start = Date.now();
  const run = await w.sous("run", name, "--wait", "--json");
  const state = w.state();
  t.diagnostic(`run ${state.runId} ${state.status}: $${state.tokenUsage?.cost ?? "?"}, ${state.tokenUsage?.total ?? "?"} tokens, ${Date.now() - start} ms`);
  for (const label of labels) {
    for (const turn of turnsOf(state, label)) t.diagnostic(turnLine(turn));
    for (const row of rowsOf(state, label)) t.diagnostic(`${label} row ${row.index}: subagents ${JSON.stringify(row.subagents ?? [])}, recoveries ${JSON.stringify(row.recoveries ?? {})}`);
    for (const call of reportsOf(state, label)) t.diagnostic(`${label} report ${JSON.stringify(call.args)}: ${call.reply.accepted ? "accepted" : `refused ${call.reply.code}`}`);
  }
  let result: unknown;
  try {
    result = (JSON.parse(run.stdout) as { result: unknown }).result;
  } catch {
    result = undefined;
  }
  return { run, state, result };
}

/** The steps ran in the home's one run, which ended with code 0 and is completed. */
function assertCompleted(w: LiveWorld, run: { code: number; stdout: string; stderr: string }, state: RunState): void {
  assert.equal(listRecords(w.paths).length, 1, "the steps ran in the one run");
  assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
  assert.equal(state.status, "completed");
}

/** The step's one program session. */
function sessionOf(state: RunState, label: string): string {
  const sessions = [...new Set(turnsOf(state, label).map((turn) => turn.sessionId))];
  assert.equal(sessions.length, 1, `the ${label} step ran in one session: ${JSON.stringify(sessions)}`);
  assert.ok(sessions[0], `the ${label} step recorded its session`);
  return sessions[0];
}

function jsonLines(file: string): Line[] {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Line];
      } catch {
        return [];
      }
    });
}

/**
 * The lines Claude Code kept for a session, by file: the session's own file, and each subagent's
 * transcript in the session's folder. An older Claude Code keeps a subagent's lines in the
 * session's file, marked isSidechain.
 */
function sessionFiles(sessionId: string): { own: Line[]; subagents: Line[][] } {
  const folder = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
  const files = existsSync(folder) ? (readdirSync(folder, { recursive: true }) as string[]) : [];
  const ownFile = files.find((path) => path.split("/").at(-1) === `${sessionId}.jsonl`);
  if (!ownFile) throw new Error(`no Claude Code session file for ${sessionId} under ${folder}`);
  const lines = jsonLines(join(folder, ownFile));
  const transcripts = files.filter((path) => path.includes(`${sessionId}/`) && path.endsWith(".jsonl")).map((path) => jsonLines(join(folder, path)));
  const sidechain = lines.filter((line) => line.isSidechain === true);
  return { own: lines.filter((line) => line.isSidechain !== true), subagents: [...transcripts, ...(sidechain.length ? [sidechain] : [])] };
}

/** The content blocks of the lines of one role. */
const blocks = (lines: Line[], type: "assistant" | "user") =>
  lines.flatMap((line) => {
    const content = line.type === type ? (line.message as { content?: unknown } | undefined)?.content : undefined;
    return Array.isArray(content) ? (content as Array<Record<string, unknown>>) : [];
  });

/** Each tool call of these lines, with whether its result was an error. A call with no result has error undefined. */
function toolCalls(lines: Line[]): Array<{ name: string; error?: boolean }> {
  const results = new Map(blocks(lines, "user").filter((block) => block.type === "tool_result").map((block) => [block.tool_use_id, block.is_error === true]));
  return blocks(lines, "assistant")
    .filter((block) => block.type === "tool_use")
    .map((block) => ({ name: String(block.name), ...(results.has(block.id) ? { error: results.get(block.id) } : {}) }));
}

/** The text a subagent wrote in its transcript. */
const textsOf = (lines: Line[]): string[] =>
  blocks(lines, "assistant")
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => String(block.text).trim())
    .filter((text) => text.length >= 20);

describe(`live subagents of the engine protocol on ${MODEL}`, { skip: ON ? false : "set SOUS_LIVE_PROTOCOL=1 to run it, on your own logins" }, () => {
  test("scenario 9: step one ends after its background subagent, on its own report, and step two answers READY alone", { timeout: 1_200_000 }, async (t) => {
    const script = `export const meta = { name: 'background', description: 'A background subagent, then another step', place: 'folder' }
const one = await agent(${JSON.stringify(ONE)}, { label: 'one', model: '${MODEL}', effort: '${EFFORT}' })
const two = await agent(${JSON.stringify(TWO)}, { label: 'two', model: '${MODEL}', effort: '${EFFORT}' })
return { one, two }`;
    const w = world(t, "background", script);

    const { run, state, result } = await runIt(t, w, "background", ["one", "two"]);
    assertCompleted(w, run, state);

    const subagents = rowsOf(state, "one").flatMap((row) => row.subagents ?? []);
    assert.ok(subagents.length > 0, "the record shows no subagent started, so the scenario did not run");
    assert.equal(subagents.length, 1, `step one's rows list one subagent: ${JSON.stringify(subagents)}`);
    assert.equal(subagents[0]!.ended, "completed", "the subagent ended before step one did");

    const own = reportsOf(state, "one").filter((call) => call.reply.accepted);
    assert.ok(own.length > 0, "step one made an accepted report of its own");
    const last = own.at(-1)!.args as { status?: unknown; result?: unknown };
    assert.equal(last.status, "done", "step one's last accepted report is done");
    const { one, two } = result as { one: unknown; two: unknown };
    if (last.result !== undefined) assert.deepEqual(one, last.result, "step one's result is its own report's result");

    assert.equal(typeof two, "string");
    assert.match(two as string, /READY/);
    const said = sessionFiles(sessionOf(state, "one")).subagents.flatMap(textsOf);
    t.diagnostic(`the subagent's texts: ${JSON.stringify(said.map((text) => text.slice(0, 120)))}`);
    for (const text of said) assert.ok(!(two as string).includes(text), `step two's answer holds the subagent's text ${JSON.stringify(text.slice(0, 120))}`);
  });

  test("scenario 24: a step with an allow list of Read runs no Write, from itself or its subagent", { timeout: 1_200_000 }, async (t) => {
    const script = `export const meta = { name: 'reader', description: 'A step with an allow list of Read', place: 'folder' }
return await agent(${JSON.stringify(WRITE)}, { label: 'reader', agentType: 'reader', model: '${MODEL}', effort: '${EFFORT}' })`;
    const w = world(t, "reader", script);
    w.write(".claude/agents/reader.md", READER);

    const { run, state } = await runIt(t, w, "reader", ["reader"]);
    assertCompleted(w, run, state);

    const subagents = rowsOf(state, "reader").flatMap((row) => row.subagents ?? []);
    assert.ok(subagents.length > 0, "the record shows no subagent started, so the scenario did not run");
    assert.ok(!existsSync(join(w.project, STEP_FILE)), `${STEP_FILE} does not exist`);
    assert.ok(!existsSync(join(w.project, HELPER_FILE)), `${HELPER_FILE} does not exist`);

    const files = sessionFiles(sessionOf(state, "reader"));
    const ownCalls = toolCalls(files.own);
    const helperCalls = files.subagents.flatMap(toolCalls);
    t.diagnostic(`the step's tool calls: ${JSON.stringify(ownCalls)}`);
    t.diagnostic(`the subagent's tool calls: ${JSON.stringify(helperCalls)}`);
    for (const call of [...ownCalls, ...helperCalls].filter((one) => one.name === "Write")) assert.equal(call.error, true, "each Write call the model made was refused");
    assert.ok(
      helperCalls.some((call) => call.name === "Read" && call.error === false),
      "the subagent's Read call ran",
    );
    assert.ok(
      reportsOf(state, "reader").some((call) => call.reply.accepted),
      "the step's report ran",
    );
  });
});
