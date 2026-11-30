// A worker killed while its run waits on a question. The question keeps its id on resume, so the
// answer given meanwhile is the one the run takes, and nobody is asked again.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { writeAnswer } from "../../src/runs/inbox.js";
import { createRun } from "../../src/runs/launch.js";
import { runQuestions } from "../../src/runs/run.js";
import { engineRunFiles, readState } from "../../src/runs/store.js";
import { runWorker } from "../../src/runs/worker.js";
import { PERSON } from "../../src/testing.js";
import { reporting } from "../helpers/runners.js";
import { quiet, setup } from "./fixture.js";

const CHILD = join(import.meta.dirname, "..", "fixtures", "ask-worker-child.ts");
const PICK = `export const meta = { name: 'pick', description: 'asks beside a step' }
const [a, b] = await parallel([() => ask('Which?'), () => agent('Do B.')])
return [a, b]`;
/** The same ask and step, in a workflow that the run's script runs nested. */
const NESTED = {
  pick: `export const meta = { name: 'pick', description: 'runs the child workflow' }
return await workflow('child', {}, { label: 'c' })`,
  child: `export const meta = { name: 'child', description: 'asks beside a step' }
const [a, b] = await parallel([() => ask('Which?'), () => agent('Do B.')])
return [a, b]`,
};
/** A breakpoint beside a step. */
const BREAK = `export const meta = { name: 'pick', description: 'stops at a breakpoint beside a step' }
const [a, b] = await parallel([() => breakpoint('Check the plan', { show: 'the plan' }), () => agent('Do B.')])
return [a, b]`;

/** Wait for the child's READY line. A child that exits first fails the test with its stderr. */
function readyOf(child: ChildProcess): Promise<void> {
  let out = "";
  let stderr = "";
  child.stderr?.on("data", (chunk) => (stderr += String(chunk)));
  return new Promise((resolve, reject) => {
    child.stdout?.on("data", (chunk) => (out += String(chunk)).includes("READY") && resolve());
    child.once("exit", (code, signal) => reject(new Error(`the worker exited before it was ready (${String(code ?? signal)})\n${stderr}`)));
  });
}

/** Poll until `done` holds, or fail after ten seconds. */
async function until(done: () => boolean, what: string): Promise<void> {
  for (const end = Date.now() + 10_000; !done(); ) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * Runs the workflow `pick` in a worker process, kills it once the question is asked and the step's
 * row is kept, answers the question "x", and resumes the run in this process. A question asked
 * again under another id gets an answer too, so the run still ends.
 */
async function killedAtQuestion(workflows: Record<string, string>) {
  const { paths, projectDir } = setup(workflows);
  const record = createRun(paths, { who: PERSON, workflow: "pick", projectDir, inputs: {} });
  const { events } = engineRunFiles(paths, record.runId);
  const asked = () => existsSync(events) && readFileSync(events, "utf8").includes('"asked"');
  const rows = () => (readState(paths, record.runId)?.journal ?? []).length + (readState(paths, record.runId)?.nestedJournal ?? []).length;
  let child: ChildProcess | undefined;
  try {
    child = spawn(process.execPath, ["--import", "tsx", CHILD, paths.home, record.runId], { stdio: ["ignore", "pipe", "pipe"] });
    await readyOf(child);
    await until(() => asked() && rows() > 0, "the question and the step's row");
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  const [question, ...more] = runQuestions(paths, record.runId);
  assert.ok(question, "the dead worker left its question");
  assert.deepEqual(more, []);
  writeAnswer(paths, question, "x", PERSON);

  const askedAgain: string[] = [];
  let resumed = false;
  const watch = (async () => {
    while (!resumed) {
      for (const again of runQuestions(paths, record.runId)) {
        if (again.id === question.id || askedAgain.includes(again.id)) continue;
        askedAgain.push(again.id);
        writeAnswer(paths, again, "asked again", PERSON);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  })();
  let ran = 0;
  const done = await runWorker(record.runId, "resume", { paths, inner: reporting({ run: async () => ((ran += 1), "B done") }), pollMs: 20, log: quiet }).finally(() => (resumed = true));
  await watch;
  return { done, ran, askedAgain };
}

describe("a worker killed while its run waits on a question", () => {
  it("resumes with the question under its id, and takes the answer given meanwhile", async () => {
    const { done, ran, askedAgain } = await killedAtQuestion({ pick: PICK });
    assert.deepEqual(askedAgain, [], "nobody was asked again");
    assert.equal(done?.status, "completed");
    // The result is an array of the script's own realm, so it compares through JSON.
    assert.deepEqual(JSON.parse(JSON.stringify(done?.result)), ["x", "B done"]);
    assert.equal(ran, 0, "the step's row replays");
  });

  it("resumes a nested workflow's question under its id, and takes the answer given meanwhile", async () => {
    const { done, ran, askedAgain } = await killedAtQuestion(NESTED);
    assert.deepEqual(askedAgain, [], "nobody was asked again");
    assert.equal(done?.status, "completed", JSON.stringify(done?.logs));
    assert.deepEqual(JSON.parse(JSON.stringify(done?.result)), ["x", "B done"]);
    assert.equal(ran, 0, "the step's row replays");
  });

  it("resumes a breakpoint under its id, and takes the answer given meanwhile", async () => {
    const { done, ran, askedAgain } = await killedAtQuestion({ pick: BREAK });
    assert.deepEqual(askedAgain, [], "nobody was asked again");
    assert.equal(done?.status, "completed", JSON.stringify(done?.logs));
    // A reply that is not approve or stop sends back, with the reply as its note.
    assert.deepEqual(JSON.parse(JSON.stringify(done?.result)), [{ decision: "send back", note: "x" }, "B done"]);
    assert.equal(ran, 0, "the step's row replays");
  });
});
