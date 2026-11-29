// A joined session's calls go in the journal as they come, before their replies go back. A worker
// killed after the person's done report, while they are still in the session, resumes with the
// report: the step ends on it once they leave, with no turn of its program, and the journal is the
// one of a run nobody cut off.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { describe, it } from "node:test";
import { WORDS } from "../../src/protocol/words.js";
import { leaveSession, takeSession } from "../../src/runs/join.js";
import { joinToken } from "../../src/runs/join-endpoint.js";
import { createRun } from "../../src/runs/launch.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile, readState } from "../../src/runs/store.js";
import { runWorker } from "../../src/runs/worker.js";
import type { InnerRunner } from "../../src/steps/steps.js";
import { PERSON } from "../../src/testing.js";
import { call, inSession, JOINER, ONE_TURN, sessionRunner, start, targetOf } from "../helpers/joined.js";
import { quiet, setup } from "./fixture.js";

const DONE = { status: "done", result: "by the person" };
const CHILD = join(import.meta.dirname, "..", "fixtures", "join-worker-child.ts");

/** The run's journal by index, with its run id taken out, so two runs compare. */
function journalOf(paths: Parameters<typeof readState>[0], runId: string): unknown {
  const rows = [...(readState(paths, runId)?.journal ?? [])].sort((a, b) => a.index - b.index);
  return JSON.parse(JSON.stringify(rows).split(runId).join("<run>"));
}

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

/** The same run with nobody cutting it off: the person steps in, reports done, and leaves. */
async function uncut(): Promise<unknown> {
  const { paths, projectDir } = setup({ one: ONE_TURN });
  const { runId, worker } = start(paths, projectDir, sessionRunner(undefined, "by the program"));
  const target = await targetOf(paths, runId);
  const token = joinToken();
  await inSession(paths, target, token, worker, async () => {
    const url = readHolder(holdFile(paths, runId, "s-impl"))?.url ?? "";
    assert.deepEqual(await call(url, token, "report", DONE), { text: WORDS.reported, isError: false });
  });
  assert.equal(readState(paths, runId)?.result, "by the person");
  return journalOf(paths, runId);
}

describe("a worker killed while the person is in the session", () => {
  it("resumes with the person's done report, ends the step on it, and leaves the journal of an uncut run", async () => {
    const { paths, projectDir } = setup({ one: ONE_TURN });
    const record = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} });
    const token = joinToken();
    let ran = 0;
    const resumed: InnerRunner = { run: async () => ((ran += 1), "by the program") };
    let child: ChildProcess | undefined;
    // Set once the person holds the session, so the finally leaves only a session they took.
    let target: Awaited<ReturnType<typeof targetOf>> | undefined;
    let worker: Promise<unknown> | undefined;
    try {
      child = spawn(process.execPath, ["--import", "tsx", CHILD, paths.home, record.runId], { stdio: ["ignore", "pipe", "pipe"] });
      await readyOf(child);
      const found = await targetOf(paths, record.runId);
      await takeSession(paths, found, PERSON, { pid: JOINER, pollMs: 10, token });
      target = found;
      const url = readHolder(holdFile(paths, record.runId, "s-impl"))?.url ?? "";
      assert.deepEqual(await call(url, token, "report", DONE), { text: WORDS.reported, isError: false });
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
      worker = runWorker(record.runId, "resume", { paths, inner: resumed, pollMs: 20, log: quiet });
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      if (target) leaveSession(paths, target, PERSON, { pid: JOINER });
      await worker;
    }
    assert.equal(readState(paths, record.runId)?.result, "by the person", "the step ended on the person's report");
    assert.equal(ran, 0, "the resumed run sent the program nothing");
    assert.deepEqual(journalOf(paths, record.runId), await uncut());
  });
});
