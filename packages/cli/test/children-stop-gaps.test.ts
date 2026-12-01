// Two stops of scenario 11 that the stage 5 tests left open (DESIGN "Children").
//
// The lead's turn still runs when `sous stop --step lead` comes: it started two helpers, reported
// working, and sleeps in the same turn, as Codex's clock.sleep does. Its sleep has not ended and
// it has no journal row, so no outcome, until the stop. The stop ends the turn before its sleep
// runs out, and the pause leaves no row, so a resume runs the turn again.
//
// A helper that waits for the person is stopped alone with `sous stop --step <helper>`. Its line
// ends with "stopped", its question is withdrawn, so the inbox lists it no more, the lead's queue
// gets its reason, and the run goes on to its end. The lead's turn that reads the reason holds
// until its release file exists, so the test reads the inbox while the run is still open: a run
// that ends removes all its questions, and would hide a question the stop did not withdraw.
//
// The runs are worker processes of their own on the fake programs in test/fakes. A rule keyed by a
// session's label answers its turns. A helper that works holds its turn until a file next to the
// fakes' log exists, which these tests never write, or until its turn is stopped.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadRecord, type HomePaths } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { heldHome, json, until } from "./helpers/held.js";
import { sous } from "./sous.js";

for (const name of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_EXECUTABLE", "CODEX_PATH", "FAKE_VERSION"]) delete process.env[name];

const PERSON: NodeJS.ProcessEnv = {};
const HELPERS = ["fix-add", "fix-subtract"];
const PROMPT = "Start one helper named fix-add to fix add and one named fix-subtract to fix subtract. Wait for both, then report done.";
const ASK = "Start one helper named asker to find the file. Wait for it, then report done.";
const QUESTION = "Which file?";
const LEAD_RELEASE = "release-lead";

/** A workflow whose lead may start two helpers on haiku, and sends it `prompt`. */
const lead = (name: string, prompt: string) => ({
  [name]: `export const meta = { name: '${name}', description: 'A lead and its helpers', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 2, model: 'haiku' } } })
return await lead.send(${JSON.stringify(prompt)})`,
});

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
const working = { tool: "report", args: { status: "working" } };
const start = (name: string, prompt: string) => ({ tool: "start", args: { name, prompt } });
/** A rule for the turns of the session or child with this label. */
const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });

/** The lead starts both helpers, reports working, and then sleeps in the same turn for a minute.
 *  Each helper holds its turn until its release file exists. */
const SLEEPER = [
  by("lead", { match: "^Start one helper named fix-add", calls: [start("fix-add", "Fix add in calc.js."), start("fix-subtract", "Fix subtract in calc.js."), working], sleep: { ms: 60_000 }, answer: "Working." }),
  ...HELPERS.map((label) => by(label, { hold: `release-${label}`, calls: [done(`${label} done.`)], answer: `${label} done.` })),
];

/** The lead starts asker and waits for it. Its turn that reads that asker asked the person
 *  reports working again, and its turn that reads that the person stopped asker holds until its
 *  release file exists, then reports done.
 *  Asker's first turn answers with the status "question", so its step waits for the person. */
const ASKER = [
  by("lead", { match: "^Start one helper named asker", calls: [start("asker", "Find the file."), working], answer: "Working." }),
  by("lead", { match: "sous stop --step", hold: LEAD_RELEASE, calls: [done("Asker stopped.")], answer: "Asker stopped." }),
  by("lead", { match: "asked the person a question", calls: [working], answer: "Working." }),
  by("asker", { status: [{ status: "question", message: QUESTION }, { status: "done", result: "Used calc.js." }] }),
];

interface ShownStep {
  label: string;
  status: string;
}

/** What `sous show --json` gives of the run. */
async function show(paths: HomePaths, runId: string): Promise<{ status: string; pauseReason?: string; steps: ShownStep[] }> {
  const printed = await sous(paths, ["show", runId, "--json"], { env: PERSON });
  assert.equal(printed.code, 0, printed.out);
  return json(printed) as { status: string; pauseReason?: string; steps: ShownStep[] };
}

/** The last step `sous show --json` lists with this label. */
const stepNamed = (steps: ShownStep[], label: string) => steps.filter((step) => step.label === label).at(-1);

/** The worker ended: it clears its pid last. */
const ended = (paths: HomePaths, runId: string) => loadRecord(paths, runId)?.pid === undefined;

/** The fakes' log lines. */
function fakeLines(dir: string): Array<Record<string, unknown>> {
  const log = join(dir, "fake.log");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>) : [];
}

/** The lines the fakes log when a turn's sleep ends, for the turn with this prompt. */
const sleepEnds = (dir: string, prompt: string) => fakeLines(dir).filter((line) => line.turnPrompt === prompt && "sleep" in line);

/** The lead's journal rows. */
const leadRows = (paths: HomePaths, runId: string) => (readState(paths, runId)?.journal ?? []).filter((row) => row.call?.label === "lead").sort((a, b) => a.index - b.index);

/** The end lines of the run's child lines, as its folder keeps them. */
function endLines(paths: HomePaths, runId: string): Array<{ name: string; how: string }> {
  const file = join(paths.records, `${runId}.children.jsonl`);
  const entries = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { kind: string; name?: string; how?: string }) : [];
  return entries.filter((entry) => entry.kind === "end").map((entry) => ({ name: entry.name!, how: entry.how! }));
}

/** The questions `sous inbox --json` lists. */
async function inbox(paths: HomePaths): Promise<Array<{ id: string; runId: string }>> {
  const printed = await sous(paths, ["inbox", "--json"], { env: PERSON });
  assert.equal(printed.code, 0, printed.out);
  return json(printed).questions as Array<{ id: string; runId: string }>;
}

/** The files in the inbox folder. */
const inboxFiles = (paths: HomePaths) => (existsSync(paths.inbox) ? readdirSync(paths.inbox) : []);

/** Stop a run whose worker still runs after a failed test, then drop the fakes' folder. */
async function cleanUp(paths: HomePaths, runId: string, dir: string): Promise<void> {
  for (const label of HELPERS) writeFileSync(join(dir, `release-${label}`), "");
  writeFileSync(join(dir, LEAD_RELEASE), "");
  if (!ended(paths, runId)) {
    await sous(paths, ["stop", runId, "--json"], { env: PERSON });
    await until(async () => ended(paths, runId), "the stopped worker to end").catch(() => {});
  }
  rmSync(dir, { recursive: true, force: true });
}

describe("the stops scenario 11 left open", () => {
  it("sous stop --step lead mid-turn: the lead's turn line has no outcome until the stop", { timeout: 120_000 }, async () => {
    const { paths, projectDir, dir } = heldHome(lead("helpers", PROMPT), SLEEPER);
    const run = await sous(paths, ["run", "helpers", "--json", "--project", projectDir], { env: PERSON });
    assert.equal(run.code, 0, run.out);
    const runId = json(run).runId as string;
    try {
      await until(async () => fakeLines(dir).some((line) => line.prompt === PROMPT && Array.isArray(line.calls)), "the lead's calls");
      await until(async () => {
        const { steps } = await show(paths, runId);
        return ["lead", ...HELPERS].every((label) => stepNamed(steps, label)?.status === "running");
      }, "both helpers to work while the lead's turn runs");

      // The lead's turn still runs: its sleep has not ended, and its row has no outcome.
      assert.deepEqual(sleepEnds(dir, PROMPT), [], "the lead's sleep has not ended before the stop");
      assert.deepEqual(leadRows(paths, runId), [], "the lead's turn has no row, so no outcome, before the stop");

      const stopped = await sous(paths, ["stop", runId, "--step", "lead", "--json"], { env: PERSON });
      assert.equal(stopped.code, 0, stopped.out);
      assert.equal(json(stopped).stopping, true, stopped.out);
      await until(async () => ended(paths, runId), "the stopped worker to end");

      // The stop ended the turn, well before its minute of sleep was up.
      assert.deepEqual(sleepEnds(dir, PROMPT).filter((line) => line.sleep === "time"), [], "the lead's sleep never ran out");
      assert.deepEqual(leadRows(paths, runId), [], "the stopped turn left no row, so a resume runs it again");
      const shown = await show(paths, runId);
      assert.deepEqual([shown.status, shown.pauseReason], ["paused", "step_stopped"], JSON.stringify(shown));
    } finally {
      await cleanUp(paths, runId, dir);
    }
  });

  it("sous stop --step on a helper that waits for the person stops it and withdraws its question", { timeout: 120_000 }, async () => {
    const { paths, projectDir, dir } = heldHome(lead("asks", ASK), ASKER);
    const run = await sous(paths, ["run", "asks", "--json", "--project", projectDir], { env: PERSON });
    assert.equal(run.code, 0, run.out);
    const runId = json(run).runId as string;
    try {
      await until(async () => (await inbox(paths)).some((question) => question.runId === runId), "asker's question in the inbox");
      assert.equal(stepNamed((await show(paths, runId)).steps, "asker")?.status, "asks", "asker waits for the person");
      assert.notDeepEqual(inboxFiles(paths), [], "the question has its file");
      // The lead reads that asker asked the person, and waits on.
      await until(async () => leadRows(paths, runId).length === 2, "the lead's turn that reads asker's question");
      assert.equal(stepNamed((await show(paths, runId)).steps, "asker")?.status, "asks", "asker still waits for the person");

      const stopped = await sous(paths, ["stop", runId, "--step", "asker", "--json"], { env: PERSON });
      assert.equal(stopped.code, 0, stopped.out);
      assert.equal(json(stopped).stopping, true, stopped.out);
      await until(async () => endLines(paths, runId).some((line) => line.name === "asker" && line.how === "stopped"), "asker's line to end with stopped");

      // The lead's turn that reads the reason still holds, so the run is open: the question is
      // gone because the stop withdrew it, not because the run ended.
      assert.equal(ended(paths, runId), false, "the run is still open");
      assert.deepEqual((await inbox(paths)).filter((question) => question.runId === runId), [], "the inbox lists the question no more while the run is open");
      assert.deepEqual(inboxFiles(paths), [], "the question's files are gone while the run is open");

      writeFileSync(join(dir, LEAD_RELEASE), "");
      await until(async () => ended(paths, runId), "the run to end");

      const shown = await show(paths, runId);
      assert.equal(shown.status, "completed", `the run goes on: ${JSON.stringify(shown)}`);
      assert.deepEqual(await inbox(paths), [], "the inbox lists the question no more");
      assert.deepEqual(inboxFiles(paths), [], "the question's files are gone");
      assert.deepEqual(endLines(paths, runId), [{ name: "asker", how: "stopped" }], "asker was stopped");
      const heard = leadRows(paths, runId)
        .flatMap((row) => row.deliveries ?? [])
        .filter((message) => message.from.kind === "child" && message.from.session.label === "asker");
      assert.deepEqual(
        heard.map((message) => message.from.kind === "child" && message.from.event),
        ["asked", "failed"],
        `the lead read that asker asked, then that it failed: ${JSON.stringify(heard)}`,
      );
      assert.match(heard[1]!.text, /stopped/, "its reason says it was stopped");
    } finally {
      await cleanUp(paths, runId, dir);
    }
  });
});
