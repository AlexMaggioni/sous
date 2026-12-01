// Live engine-protocol scenario 11: a lead and its helpers. A lead with the `start` grant starts one
// helper named fix-add to fix add in the calculator fixture and one named fix-subtract to fix
// subtract, waits for both, and reports done. Each scenario runs on Claude Code, and again on
// Codex.
//
// The checks are a script's. `sous show --json` lists three sessions, lead, fix-add and
// fix-subtract, the two helpers with the parent lead, and each one reported done. The fixture's
// tests of add and subtract pass. `sous join <run> fix-add`, in a tmux session of the test's own,
// opens a program in fix-add's session: a process under the pane names the session's id. In a
// second run, `sous stop <run> --step lead` while both helpers work stops all three: the run
// pauses with the reason step_stopped, and no step runs.
//
// The second run's prompt asks each helper to run `sleep 120` before it fixes anything, so the
// helpers still work when the test stops the lead. Scenario 11's own prompt gives a model no
// reason to wait, and a helper on haiku can fix one line in a few seconds.
//
// It is off by default. It needs tmux, Claude Code and Codex and your own logins, so run it from
// packages/cli without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/children.test.ts
//
// Claude Code runs on haiku at low effort, and Codex on gpt-6-luna at low effort. The grant's
// model names the program too, since a bare model name routes to Claude Code.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { listRecords } from "@sous-run/engine";
import { CALC_FILE } from "../helpers/calculator.js";
import { capstoneProject, dropOuterSession, liveSkip, processesUnder, tmuxSession, until } from "../helpers/capstones.js";
import { liveWorld, turnLine, turnsOf, type LiveWorld } from "../helpers/live-run.js";

const MODELS = { claude: "claude/haiku", codex: "codex/gpt-6-luna" } as const;
type Program = keyof typeof MODELS;
const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
/** The built sous command, the cli package's bin. */
const SOUS = join(PACKAGE, (JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as { bin: { sous: string } }).bin.sous);

/** Scenario 11's prompt, as ACCEPTANCE.md writes it. */
const PROMPT = "Start one helper named fix-add to fix add and one named fix-subtract to fix subtract. Wait for both, then report done.";
/** The second run's prompt: the helpers wait two minutes before they fix anything. */
const SLOW_PROMPT =
  "Start one helper named fix-add to fix add and one named fix-subtract to fix subtract. Tell each helper to run the shell command `sleep 120` before it reads or fixes anything. Wait for both, then report done.";
const HELPERS = ["fix-add", "fix-subtract"];

/** The lead on `program`, with a grant to start two helpers on the same model. */
const WORKFLOW = (program: Program, prompt: string) => `export const meta = { name: 'helpers', description: 'A lead and its helpers', place: 'folder' }
const lead = session({ label: 'lead', model: '${MODELS[program]}', effort: 'low', can: { start: { max: 2, model: '${MODELS[program]}' } } })
return await lead.send(${JSON.stringify(prompt)})`;

dropOuterSession();

interface ShownStep {
  label: string;
  status: string;
  parent?: { label: string; turn: number };
}
interface Shown {
  runId: string;
  status: string;
  pauseReason?: string;
  steps: ShownStep[];
}

/** What `sous show --json` gives of the one run. */
async function show(world: LiveWorld, runId: string): Promise<Shown> {
  const printed = await world.sous("show", runId, "--json");
  assert.equal(printed.code, 0, `${printed.stdout}\n${printed.stderr}`);
  return JSON.parse(printed.stdout) as Shown;
}

/** The last step `sous show --json` lists with this label. */
const stepNamed = (steps: ShownStep[], label: string) => steps.filter((step) => step.label === label).at(-1);

/** A new world with the fixture and the workflow on `program` with `prompt`. */
function world(t: TestContext, name: string, program: Program, prompt: string): LiveWorld {
  const made = liveWorld(t, `children-${name}-${program}`);
  capstoneProject(made.project, made.paths, { name: "helpers", workflow: WORKFLOW(program, prompt) });
  t.diagnostic(`home ${made.home}, project ${made.project}`);
  return made;
}

/** Prints each turn of the lead and its helpers. */
function printTurns(t: TestContext, world: LiveWorld): void {
  const state = world.state();
  t.diagnostic(`run ${state.runId} ${state.status}: $${state.tokenUsage?.cost ?? "?"}, ${state.tokenUsage?.total ?? "?"} tokens`);
  for (const label of ["lead", ...HELPERS]) for (const turn of turnsOf(state, label)) t.diagnostic(turnLine(turn));
}

for (const program of ["claude", "codex"] as const) {
  describe(`live children of the engine protocol on ${MODELS[program]}`, { skip: liveSkip([program]) }, () => {
    test("scenario 11: the lead's two helpers fix add and subtract, and sous join opens fix-add's session", { timeout: 1_200_000 }, async (t) => {
      const w = world(t, "done", program, PROMPT);
      const run = await w.sous("run", "helpers", "--wait", "--json");
      printTurns(t, w);
      assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
      const records = listRecords(w.paths);
      assert.equal(records.length, 1, "the home holds one run");
      const runId = records[0]!.runId;

      const shown = await show(w, runId);
      assert.equal(shown.status, "completed", JSON.stringify(shown));
      const sessions = [...new Set(shown.steps.map((step) => step.label))].sort();
      assert.deepEqual(sessions, ["fix-add", "fix-subtract", "lead"], "the run has three sessions");
      for (const label of sessions) assert.equal(stepNamed(shown.steps, label)?.status, "done", `${label} reported done: ${JSON.stringify(shown.steps)}`);
      for (const step of shown.steps) assert.equal(step.parent?.label, step.label === "lead" ? undefined : "lead", `the parent of ${step.label}`);

      const tests = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "--test-name-pattern", "^(add|subtract) ", "calc-test.js"], { cwd: w.project, encoding: "utf8" });
      assert.equal(tests.status, 0, `the tests of add and subtract pass in ${CALC_FILE}:\n${tests.stdout}\n${tests.stderr}`);
      assert.match(tests.stdout, /# pass 2\b/, "two tests ran");

      const step = await w.sous("step", runId, "fix-add", "--json");
      assert.equal(step.code, 0, `${step.stdout}\n${step.stderr}`);
      const session = (JSON.parse(step.stdout) as { session?: { id: string; join: string } }).session;
      assert.ok(session?.id, `fix-add has a session: ${step.stdout}`);
      assert.equal(session.join, `sous join ${runId} fix-add`);

      const person = tmuxSession(`sous-children-${program}-${process.pid}`);
      t.after(() => person.kill());
      person.start(w.project, `${process.execPath} ${SOUS} join ${runId} fix-add; sleep 600`, { SOUS_HOME: w.home });
      const opened = await until(
        () => processesUnder(person.pid()).find((one) => one.command.includes(session.id)),
        60_000,
        () => `no program opened in fix-add's session ${session.id}. The screen:\n${person.history()}`,
      );
      t.diagnostic(`the program sous join opened: ${opened.command}`);
    });

    test("scenario 11: sous stop --step lead while the helpers work stops all three", { timeout: 1_200_000 }, async (t) => {
      const w = world(t, "stop", program, SLOW_PROMPT);
      const started = await w.sous("run", "helpers", "--json");
      assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
      const runId = (JSON.parse(started.stdout) as { runId: string }).runId;

      await until(
        async () => {
          const { steps } = await show(w, runId);
          return HELPERS.every((label) => stepNamed(steps, label)?.status === "running");
        },
        600_000,
        () => "both helpers never worked at once",
      );
      const stopped = await w.sous("stop", runId, "--step", "lead", "--json");
      assert.equal(stopped.code, 0, `${stopped.stdout}\n${stopped.stderr}`);
      const waited = await w.sous("wait", runId, "--json");
      t.diagnostic(`sous wait exited ${waited.code}`);
      printTurns(t, w);

      const shown = await show(w, runId);
      assert.deepEqual([shown.status, shown.pauseReason], ["paused", "step_stopped"], JSON.stringify(shown));
      for (const label of ["lead", ...HELPERS]) assert.notEqual(stepNamed(shown.steps, label)?.status, "running", `${label} stopped: ${JSON.stringify(shown.steps)}`);
    });
  });
}
