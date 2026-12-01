// Live capstone 5, "Step in", on Claude Code, and again on Codex. The workflow in
// helpers/step-in.ts runs two steps in parallel in the calculator fixture's folder, with every bug
// but divide's fixed and committed first. rename asks the person for a new name for power, and
// divide waits for the file person-in before it fixes divide. Once the run asks, the person runs
// `sous join <run> rename` in a tmux session of the test's own and writes person-in once the
// program is open, so divide ends while the person is in. The person waits until divide has ended
// and types "Call it raise.". On Codex the person waits until the answer shows in the composer
// before pressing Enter, and types it again when Codex drops the keys, as it can while it draws.
// The test prints the screen before the answer, after typing and after Enter. The agent renames
// power in calc.js and calc-test.js and reports done from the joined session. When Claude Code's
// permission dialog asks for leave to edit a file, the person gives it. A joined Codex session
// opens in the step's mode, agent, with --approve-for-me, so Codex asks for no leave. If the agent
// stops without a done report, the person tells it once to rename and report, and then leaves with
// `/exit` on Claude Code or `/quit` on Codex.
//
// The checks are checkStepIn's: calc.js exports raise and no power, npm test passes all five of the
// fixture's tests, divide ended after the join and before the joined done report, the step's
// result is that report's, and sous sent rename's program nothing after it. Then the program's own
// session file must hold the person's answer, before the reminder if the person sent one. The
// reminder names raise too, so without this check a run where the answer never reached the
// program would pass on the reminder alone. Scenario 7's recovery
// is proved on the stand-ins. Here the model may ask with no recovery, so the test prints the
// recoveries of the turn that asked and does not check them.
//
// It is off by default. It needs tmux, Claude Code and Codex and your own logins, so run it from
// packages/cli without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/capstone-step-in.test.ts
//
// --test-name-pattern "on codex/gpt-6-luna" runs one program's case alone.
//
// Both steps run on haiku at low effort, or on gpt-6-luna at low effort. Claude Code runs on your
// own config folder, where answering its trust question for the run's folder adds that folder to
// its list. Codex runs on a scratch CODEX_HOME that holds only a copy of your auth.json and a
// config with the update check off, as in protocol-join.test.ts, so its trust entry for the run's
// folder goes there. The test reads the rollout, then removes that folder when it ends.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { readRun, stepView } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { capstoneProject, dropOuterSession, idle, liveSkip, openProgram, pause, tmuxSession, until, type Tmux } from "../helpers/capstones.js";
import { liveWorld, programPrompts, scratchCodexHome, turnLine, turnsOf } from "../helpers/live-run.js";
import { askRecoveries, checkStepIn, fixOthers, isDone, joinedCalls, NAME, PERSON_IN, STEP_IN, stepInWorkflow } from "../helpers/step-in.js";

const MODELS = { claude: "claude/haiku", codex: "codex/gpt-6-luna" } as const;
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

/** Codex's composer line: the last "›" line, near the bottom of the screen, as openProgram finds
 *  it. A resumed session shows its earlier prompts as "›" lines too. */
function composerLine(screen: string): string {
  const lines = screen.split("\n").filter((line) => line.trim());
  const last = lines.map((line) => /^›\s/.test(line)).lastIndexOf(true);
  return last >= 0 && last >= lines.length - 4 ? lines[last]! : "";
}

/**
 * Types the person's answer into Codex and sends it. Codex 0.169.0 can ask whether to trust the
 * folder after the resumed session shows, and that question takes the keys typed into it, so the
 * person answers it first, through openProgram. Codex can also drop keys it gets while it draws,
 * so the person clears the composer and types again until the answer shows there, then presses
 * Enter a second later, and again while the answer stays in the composer. It prints the screen
 * before typing, after typing and after Enter, so a lost answer shows what took it.
 */
async function answerCodex(t: TestContext, person: Tmux): Promise<void> {
  const typed = () => composerLine(person.screen()).replace(/^›\s*/, "").startsWith(ANSWER);
  const waitFor = async (done: () => boolean) => {
    const end = Date.now() + 5_000;
    while (!done() && Date.now() < end) await pause(250);
  };
  t.diagnostic(`the screen before the answer:\n${person.screen().trim()}`);
  for (let tries = 0; tries < 3 && !typed(); tries++) {
    if (/Trust this folder\?/.test(person.screen())) await openProgram(t, person, "codex");
    if (tries > 0) {
      t.diagnostic(`the answer is not in the composer after try ${tries}. The screen:\n${person.screen().trim()}`);
      person.keys("C-u");
      await pause(500);
    }
    person.keys("-l", ANSWER);
    await waitFor(typed);
  }
  t.diagnostic(`the screen after typing the answer:\n${person.screen().trim()}`);
  assert.ok(typed(), "the answer never showed in Codex's composer");
  // Codex takes a fast Enter as part of a paste.
  await pause(1_000);
  for (let tries = 0; tries < 3 && typed(); tries++) {
    person.keys("Enter");
    await waitFor(() => !typed());
  }
  t.diagnostic(`the screen after Enter:\n${person.screen().trim()}`);
  assert.ok(!typed(), "Enter never sent the answer from Codex's composer");
}

for (const program of ["claude", "codex"] as const) {
  describe(`live capstone 5, step in, on ${MODELS[program]}`, { skip: liveSkip([program]) }, () => {
    test("the person joins rename and gives raise, rename reports from the joined session, and divide ends first", { timeout: 900_000 }, async (t) => {
      const world = liveWorld(t, program === "claude" ? "capstone-step-in" : "capstone-step-in-codex");
      capstoneProject(world.project, world.paths, { name: STEP_IN, workflow: stepInWorkflow(MODELS[program]) });
      fixOthers(world.project);
      t.diagnostic(`home ${world.home}, project ${world.project}`);

      const scratchEnv = program === "codex" ? scratchCodexHome(t, dirname(world.home)) : {};

      const started = await world.sous("run", STEP_IN, "--json");
      assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
      const runId = (JSON.parse(started.stdout) as { runId: string }).runId;
      t.diagnostic(`run ${runId}`);

      await until(() => readRun(world.paths, runId).status === "asks", 300_000, () => `the run never asked: ${JSON.stringify(readRun(world.paths, runId), null, 2)}`);
      t.diagnostic(`asked: ${JSON.stringify(readRun(world.paths, runId).questions)}`);
      t.diagnostic(`the recoveries of the turn that asked (scenario 7, not checked live): ${JSON.stringify(askRecoveries(readState(world.paths, runId)) ?? "none")}`);

      const script = join(dirname(world.home), "join.sh");
      const exports = Object.entries({ SOUS_HOME: world.home, ...scratchEnv })
        .map(([name, value]) => `export ${name}=${quote(value)}\n`)
        .join("");
      writeFileSync(script, `${exports}${quote(process.execPath)} ${quote(SOUS)} join ${runId} rename\necho "SOUS_JOIN_EXIT=$?"\nsleep 600\n`);
      const person = tmuxSession(`sous-live-step-in-${program}-${process.pid}-${Date.now()}`);
      t.after(() => void person.kill());
      person.start(world.project, `sh ${quote(script)}`);

      let left = "";
      try {
        await openProgram(t, person, program);
        // The person is in: divide may go on now.
        writeFileSync(join(world.project, PERSON_IN), "in\n");
        t.diagnostic(`the person is in, ${new Date().toISOString()}`);
        const divideEnd = await until(() => endOf(world.paths, runId, "divide"), 300_000, () => `divide never ended: ${JSON.stringify(readState(world.paths, runId)?.agents)}`);
        t.diagnostic(`divide ended ${divideEnd}, the person answers ${new Date().toISOString()}`);
        if (program === "codex") await answerCodex(t, person);
        else await person.type(ANSWER);

        // The person gives leave to edit when the agent asks, and tells it to finish once if it stops.
        let told = false;
        let screen = person.screen();
        let changed = Date.now();
        const end = Date.now() + 300_000;
        while (!joinedCalls(readState(world.paths, runId)).some(({ call }) => isDone(call))) {
          if (Date.now() > end) assert.fail(`no done report from the joined session. The screen:\n${person.screen()}\nJoined: ${JSON.stringify(joinedCalls(readState(world.paths, runId)))}`);
          const now = person.screen();
          if (now !== screen) [screen, changed] = [now, Date.now()];
          if (program === "claude" && asksLeave(now)) {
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
        await person.type(program === "claude" ? "/exit" : "/quit");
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

      // The person's answer reached rename's program in the joined session, before the reminder if
      // the person sent one. The reminder names raise too, so a run where only it arrived fails.
      const joinedRow = joinedCalls(state)[0]?.row;
      const sessionId = turnsOf(state, "rename").find((turn) => turn.index === joinedRow)?.sessionId;
      assert.ok(sessionId, `the joined turn has a session: ${JSON.stringify(turnsOf(state, "rename"))}`);
      const got = programPrompts(program, sessionId);
      t.diagnostic(`rename's program got: ${JSON.stringify(got.map((text) => text.slice(0, 160)))}`);
      const answeredAt = got.findIndex((text) => text.includes(ANSWER));
      assert.ok(answeredAt >= 0, "rename's program got the person's answer");
      const remindedAt = got.findIndex((text) => text.includes(FINISH));
      assert.ok(remindedAt < 0 || answeredAt < remindedAt, "the answer reached the program before the reminder");
    });
  });
}
