// Live capstone 5, "Step in", on Claude Code. The workflow in helpers/step-in.ts runs two steps in
// parallel in the calculator fixture's folder, with every bug but divide's fixed and committed
// first. rename asks the person for a new name for power, and divide waits for the file person-in
// before it fixes divide. Once the run asks, the person runs `sous join <run> rename` in a tmux
// session of the test's own and writes person-in once the program is open, so divide ends while
// the person is in. The person waits until divide has ended and types the name raise. The agent
// renames power in calc.js and calc-test.js and reports done from the joined session. When
// Claude Code's permission dialog asks for leave to edit a file, the person gives it. If the agent
// stops without a done report, the person tells it to call report, and then leaves with `/exit`.
//
// The checks are checkStepIn's: calc.js exports raise and no power, npm test passes all five of the
// fixture's tests, divide ended after the join and before the joined done report, the step's
// result is that report's, and sous sent rename's program nothing after it. Scenario 7's recovery
// is proved on the stand-ins. Here the model may ask with no recovery, so the test prints the
// recoveries of the turn that asked and does not check them.
//
// It is off by default. It needs tmux, Claude Code and your own login, so run it from
// packages/cli without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/capstone-step-in.test.ts
//
// Both steps run on haiku at low effort. Claude Code runs on your own config folder, where
// answering its trust question for the run's folder adds that folder to its list.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { readRun, stepView } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { capstoneProject, dropOuterSession, idle, liveSkip, openProgram, pause, tmuxSession, until } from "../helpers/capstones.js";
import { liveWorld, turnLine, turnsOf } from "../helpers/live-run.js";
import { askRecoveries, checkStepIn, fixOthers, isDone, joinedCalls, NAME, PERSON_IN, STEP_IN, WORKFLOW } from "../helpers/step-in.js";

const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
/** The built sous command, the cli package's bin. */
const SOUS = join(PACKAGE, (JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as { bin: { sous: string } }).bin.sous);

const ANSWER = `Call it ${NAME}.`;
const FINISH = `Rename power to ${NAME} in calc.js and in calc-test.js if you have not, then call mcp__sous__report now with status "done" and result {"name": "${NAME}"}, and end your turn.`;
/** How long the screen stays the same before the person takes the agent for stopped. */
const QUIET = 20_000;

/** Claude Code's permission dialog: its first choice and its refusal, each on a line of its own,
 *  inside the dialog's frame when it has one. */
const asksLeave = (screen: string) => /^[\s│]*(?:❯\s*)?1\. Yes[\s│]*$/m.test(screen) && /^[\s│]*(?:❯\s*)?\d\. No, and tell Claude what to do differently\b/m.test(screen);

dropOuterSession();

const quote = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/** A step's end, or undefined while it runs or before the run has it. */
function endOf(paths: Parameters<typeof stepView>[0], runId: string, label: string): string | undefined {
  try {
    return stepView(paths, runId, label).endedAt;
  } catch {
    return undefined;
  }
}

describe("live capstone 5, step in, on claude/haiku", { skip: liveSkip(["claude"]) }, () => {
  test("the person joins rename and gives raise, rename reports from the joined session, and divide ends first", { timeout: 900_000 }, async (t) => {
    const world = liveWorld(t, "capstone-step-in");
    capstoneProject(world.project, world.paths, { name: STEP_IN, workflow: WORKFLOW });
    fixOthers(world.project);
    t.diagnostic(`home ${world.home}, project ${world.project}`);

    const started = await world.sous("run", STEP_IN, "--json");
    assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
    const runId = (JSON.parse(started.stdout) as { runId: string }).runId;
    t.diagnostic(`run ${runId}`);

    await until(() => readRun(world.paths, runId).status === "asks", 300_000, () => `the run never asked: ${JSON.stringify(readRun(world.paths, runId), null, 2)}`);
    t.diagnostic(`asked: ${JSON.stringify(readRun(world.paths, runId).questions)}`);
    t.diagnostic(`the recoveries of the turn that asked (scenario 7, not checked live): ${JSON.stringify(askRecoveries(readState(world.paths, runId)) ?? "none")}`);

    const script = join(dirname(world.home), "join.sh");
    writeFileSync(script, `export SOUS_HOME=${quote(world.home)}\n${quote(process.execPath)} ${quote(SOUS)} join ${runId} rename\necho "SOUS_JOIN_EXIT=$?"\nsleep 600\n`);
    const person = tmuxSession(`sous-live-step-in-${process.pid}-${Date.now()}`);
    t.after(() => void person.kill());
    person.start(world.project, `sh ${quote(script)}`);

    let left = "";
    try {
      await openProgram(t, person, "claude");
      // The person is in: divide may go on now.
      writeFileSync(join(world.project, PERSON_IN), "in\n");
      t.diagnostic(`the person is in, ${new Date().toISOString()}`);
      const divideEnd = await until(() => endOf(world.paths, runId, "divide"), 300_000, () => `divide never ended: ${JSON.stringify(readState(world.paths, runId)?.agents)}`);
      t.diagnostic(`divide ended ${divideEnd}, the person answers ${new Date().toISOString()}`);
      await person.type(ANSWER);

      // The person gives leave to edit when the agent asks, and tells it to finish once if it stops.
      let told = false;
      let screen = person.screen();
      let changed = Date.now();
      const end = Date.now() + 300_000;
      while (!joinedCalls(readState(world.paths, runId)).some(({ call }) => isDone(call))) {
        if (Date.now() > end) assert.fail(`no done report from the joined session. The screen:\n${person.screen()}\nJoined: ${JSON.stringify(joinedCalls(readState(world.paths, runId)))}`);
        const now = person.screen();
        if (now !== screen) [screen, changed] = [now, Date.now()];
        if (asksLeave(now)) {
          t.diagnostic(`the agent asked:\n${now.trim()}`);
          person.keys("Enter");
          await pause(2_000);
          continue;
        }
        if (!told && Date.now() - changed > QUIET) {
          t.diagnostic(`the agent stopped with no done report. The screen:\n${now.trim()}`);
          await person.type(FINISH);
          told = true;
        }
        await pause(1_000);
      }
      await idle(person, 2_000, 120_000);
      await person.type("/exit");
      await until(() => /SOUS_JOIN_EXIT=/.test(person.history()), 30_000, () => {
        person.keys("C-c");
        person.keys("C-c");
        return `the program did not close. The screen:\n${person.screen()}`;
      });
      left = person.history();
    } finally {
      if (!left) t.diagnostic(`the pane at the failure:\n${person.history()}`);
      person.kill();
    }
    t.diagnostic(`the pane:\n${left.slice(-4_000).trim()}`);

    const waited = await world.sous("wait", runId, "--timeout", "300", "--json");
    const state = readState(world.paths, runId)!;
    for (const label of ["rename", "divide"]) for (const turn of turnsOf(state, label)) t.diagnostic(turnLine(turn));
    assert.equal(waited.code, 0, `${waited.stdout}\n${waited.stderr}`);
    const result = (JSON.parse(waited.stdout) as { result?: unknown }).result;
    t.diagnostic(`result ${JSON.stringify(result)}`);
    for (const line of await checkStepIn(world.paths, runId, world.project, result)) t.diagnostic(line);
  });
});
