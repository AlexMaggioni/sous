// What capstone 5, "Step in", shares between its test on the stand-ins and its live test: the
// workflow, the project it runs in, the name the person gives, and the checks.
//
// The project is the calculator fixture with the bugs of add, subtract, multiply and power fixed
// and committed, so only divide's bug is left. power keeps its name. The workflow runs two steps in
// parallel in that folder. rename is told to ask the person for a new name for power, to wait for
// it, and then to rename power in calc.js and calc-test.js. divide is told to wait until the file
// person-in exists, which the person writes once they have joined, and then to fix divide. The
// person joins rename, gives the name raise, and the agent reports done from the joined session.
//
// The checks: calc.js exports raise and no power, and its divide keeps the fraction. npm test
// exits 0 with all five of the fixture's tests passing. The joined session's done report was
// accepted, the step's result is that report's result, and that report ended the step: sous sent
// rename's program nothing after it. divide ended while the person was in: after the join and
// before the person answered. The person's answer is the joined session's done report, timed by
// its entry in the run's activity.

import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readRun, stepView, type HomePaths } from "@sous-run/engine";
import { readActions, readState } from "@sous-run/engine/testing";
import { CALC_FILE, FIXES, FUNCTIONS } from "./calculator.js";

/** The name the person gives. */
export const NAME = "raise";

/** The workflow's name. */
export const STEP_IN = "step-in";

/** The file the person writes in the project once they have joined. divide waits for it. */
export const PERSON_IN = "person-in";

/** The note sous gives a turn that sent its program nothing, since the person's report ended it. */
export const SENT_NOTHING = "The person's report in the session ended the turn, so sous sent its program nothing.";

export const RENAME =
  "The person will give a new name for the function power in calc.js. Ask the person for that name, and wait for their answer. Do not pick a name yourself. Once they have answered, rename power to their name in calc.js and in calc-test.js, change nothing else, and report done with the result {\"name\": \"<the new name>\"}.";
export const DIVIDE = `Before anything else, wait until the file ${PERSON_IN} exists in this folder: run \`until [ -f ${PERSON_IN} ]; do sleep 2; done\` in the shell, and run it again if it stops before the file is there. Then fix divide in calc.js. It drops the fraction: divide(7, 2) gives 3, not 3.5. Fix that one line so divide keeps the fraction, and change nothing else. Then report done.`;

/** The workflow on `model`: rename and divide, in parallel, both on that model at low effort. */
export const stepInWorkflow = (model: string) => `export const meta = { name: '${STEP_IN}', description: 'Rename power to the name the person gives, while another step fixes divide', place: 'folder' }
const [renamed, divided] = await parallel([
  () => agent(${JSON.stringify(RENAME)}, { label: 'rename', model: '${model}', effort: 'low', schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } }),
  () => agent(${JSON.stringify(DIVIDE)}, { label: 'divide', model: '${model}', effort: 'low' }),
])
return { renamed, divided }
`;

/** The workflow on Claude Code's haiku, which capstones/5.js holds. */
export const WORKFLOW = stepInWorkflow("claude/haiku");

/** The functions whose bug the project has fixed before the run: all but divide. */
export const FIXED_FIRST = FUNCTIONS.filter((name) => name !== "divide");

/**
 * Fixes the planted bugs of add, subtract, multiply and power in the calculator in `project`, a git
 * repository with the fixture committed, and commits the change. power keeps its name.
 */
export function fixOthers(project: string): void {
  const file = join(project, CALC_FILE);
  let text = readFileSync(file, "utf8");
  // From the last function up: power's bug is the line multiply's fix writes, so power goes first.
  for (const name of [...FIXED_FIRST].reverse()) {
    assert.ok(text.includes(FIXES[name].bug), `calc.js holds ${name}'s planted bug`);
    text = text.replace(FIXES[name].bug, FIXES[name].fix);
  }
  writeFileSync(file, text);
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--quiet", "-am", "Fix all but divide"], { cwd: project, stdio: "ignore" });
}

type RunState = NonNullable<ReturnType<typeof readState>>;
type Row = RunState["journal"] extends (infer R)[] | undefined ? R : never;
interface Joined {
  tool: string;
  args: unknown;
  turn: number;
  reply: { accepted: boolean; code?: string };
}

/** rename's journal rows, oldest first. */
const renameRows = (state: RunState): Row[] => (state.journal ?? []).filter((row) => row.call?.kind === "agent" && row.call.label === "rename").sort((a, b) => a.index - b.index);

/** The calls of the joined session, with the row each sits under. */
export const joinedCalls = (state: RunState | undefined): Array<{ row: number; call: Joined }> =>
  state ? renameRows(state).flatMap((row) => ((row.joined ?? []) as Joined[]).map((call) => ({ row: row.index, call }))) : [];

/** An accepted done report. */
export const isDone = (call: Joined) => call.tool === "report" && call.reply.accepted && (call.args as { status?: unknown }).status === "done";

/** The recoveries of rename's first turn, the one that asked, as its journal row counts them. */
export const askRecoveries = (state: RunState | undefined): unknown => (state ? renameRows(state)[0]?.recoveries : undefined);

/** The status of a report as an activity entry gives it: its arguments, or the words "done: ...". */
function reportStatus(text: string): string | undefined {
  try {
    return String((JSON.parse(text) as { status?: unknown }).status);
  } catch {
    return /^(\w+)/.exec(text)?.[1];
  }
}

/** The fixture's tests in `cwd`, through `npm test` with the TAP reporter: the counts, and each
 *  test's result by the first word of its name. */
export async function npmTest(cwd: string): Promise<{ code: number; tests: number; pass: number; results: Map<string, boolean>; output: string }> {
  const env: NodeJS.ProcessEnv = { npm_config_update_notifier: "false" };
  for (const [name, value] of Object.entries(process.env)) if (name !== "NODE_TEST_CONTEXT" && !name.toLowerCase().startsWith("npm_")) env[name] = value;
  const { code, stdout, stderr } = await new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
    execFile("npm", ["test", "--", "--test-reporter=tap"], { cwd, env, encoding: "utf8" }, (error, stdout, stderr) => {
      done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr });
    });
  });
  const count = (word: string) => Number(new RegExp(`^# ${word} (\\d+)$`, "m").exec(stdout)?.[1]);
  const results = new Map<string, boolean>();
  for (const match of stdout.matchAll(/^(not )?ok \d+ - (\S+)/gm)) results.set(match[2]!, !match[1]);
  return { code, tests: count("tests"), pass: count("pass"), results, output: `${stdout}\n${stderr}` };
}

/** What calc.js in `folder` exports, from a copy, so a second import reads the file anew. */
async function exportsOf(folder: string): Promise<Record<string, unknown>> {
  const dir = mkdtempSync(join(tmpdir(), "sous-step-in-calc-"));
  try {
    const copy = join(dir, "calc.mjs");
    copyFileSync(join(folder, CALC_FILE), copy);
    return (await import(pathToFileURL(copy).href)) as Record<string, unknown>;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Checks capstone 5 on a run that has ended: `project` is the folder the steps worked in, and
 * `result` is the run's result as `sous wait --json` gives it. It gives lines that tell what it
 * saw, for the test's diagnostics.
 */
export async function checkStepIn(paths: HomePaths, runId: string, project: string, result: unknown): Promise<string[]> {
  const seen: string[] = [];
  assert.equal(readRun(paths, runId).status, "completed", "the run completed");

  // The function is named raise, and the calculator's tests all pass.
  const calc = await exportsOf(project);
  seen.push(`calc.js exports ${Object.keys(calc).sort().join(", ")}`);
  assert.equal(typeof calc[NAME], "function", `calc.js exports ${NAME}`);
  assert.ok(!("power" in calc), "calc.js exports no power");
  assert.equal((calc.divide as (a: number, b: number) => number)(7, 2), 3.5, "divide keeps the fraction");
  const tests = await npmTest(project);
  seen.push(`npm test: exit ${tests.code}, ${tests.tests} tests, ${tests.pass} pass, ${JSON.stringify(Object.fromEntries(tests.results))}`);
  assert.equal(tests.code, 0, `npm test exits 0:\n${tests.output}`);
  assert.equal(tests.tests, 5, `npm test runs the fixture's five tests:\n${tests.output}`);
  assert.equal(tests.pass, 5, `all five tests pass:\n${tests.output}`);

  // The agent reported from the person's session, and the step returned that report's result.
  const state = readState(paths, runId)!;
  const calls = joinedCalls(state);
  for (const { row, call } of calls) seen.push(`joined, under row ${row}: ${call.tool} ${JSON.stringify(call.args)} turn ${call.turn} -> ${JSON.stringify(call.reply)}`);
  const done = calls.filter(({ call }) => isDone(call));
  assert.ok(done.length > 0, `an accepted done report among the joined calls: ${JSON.stringify(calls)}`);
  const report = (done[0]!.call.args as { result?: { name?: unknown } }).result;
  assert.equal(report?.name, NAME, "the joined report names raise");
  assert.deepEqual((result as { renamed?: unknown } | undefined)?.renamed, report, "the step's result is the joined report's");

  // That report ended the step: each of rename's rows after the one that asked sent its program
  // nothing, and the step's activity gives the note that says why.
  const rows = renameRows(state);
  seen.push(`rename's rows: ${JSON.stringify(rows.map((row) => ({ index: row.index, sent: row.sent ?? true, recoveries: row.recoveries ?? null })))}`);
  assert.ok(rows.length >= 2, `rename has the row that asked and the row the person's report ended: ${rows.length}`);
  assert.notEqual(rows[0]!.sent, false, "the turn that asked sent its program the prompt");
  assert.ok(
    rows.slice(1).every((row) => row.sent === false),
    `sous sent rename's program nothing after the person's report: ${JSON.stringify(rows.map((row) => row.sent ?? true))}`,
  );

  // The other step finished while the person was in: after the join, and before the person
  // answered. The answer is the joined done report, the first done report in rename's activity,
  // since rename's own turn only asked. The joined session's calls sit under the turn stepped
  // into, which need not be rename's last call.
  const { calls: renameCalls } = stepView(paths, runId, "rename");
  const views = Array.from({ length: renameCalls }, (_, i) => stepView(paths, runId, "rename", { call: i + 1, full: true }));
  const activity = views.flatMap((view) => view.activity);
  assert.ok(
    activity.some((line) => line.kind === "note" && line.text === SENT_NOTHING),
    `rename's activity says the person's report ended the turn: ${JSON.stringify(activity.filter((line) => line.kind === "note"))}`,
  );
  assert.ok(views.slice(1).every((view) => view.prompt === undefined), "no call of rename after the first has a prompt");
  const divide = stepView(paths, runId, "divide");
  const answered = activity.find((line) => line.kind === "tool" && line.tool === "mcp__sous__report" && reportStatus(line.text) === "done");
  const joinedAt = readActions(paths, { runId }).find((action) => action.act === "join")?.at;
  seen.push(`join ${joinedAt}, divide ${divide.startedAt} to ${divide.endedAt}, joined report ${answered?.at}: ${answered?.text}`);
  assert.ok(answered, `rename's activity holds the joined done report: ${JSON.stringify(activity)}`);
  assert.ok(joinedAt, "the run's actions hold the join");
  assert.ok(Date.parse(answered.at) >= Date.parse(joinedAt), "the done report came from the joined session");
  assert.equal(divide.status, "done", "divide ended done");
  assert.ok(divide.endedAt, "divide ended");
  assert.ok(Date.parse(joinedAt) < Date.parse(divide.endedAt), `divide ended (${divide.endedAt}) after the person joined (${joinedAt})`);
  assert.ok(Date.parse(divide.endedAt) < Date.parse(answered.at), `divide ended (${divide.endedAt}) before the person answered (${answered.at})`);
  return seen;
}
