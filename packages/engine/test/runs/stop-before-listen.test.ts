// A `sous stop` that lands while the worker still starts. The record names the worker from its
// launch, so a stop can reach it while Node still loads, before any handler of SIGTERM, and Node
// would end it there with no state: the run would read "not started" for good. Seen live, in
// scenario 23 on Codex: the child run's worker got the stop 1.3 s after its launch.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRun } from "../../src/runs/launch.js";
import { updateRecord } from "../../src/runs/records.js";
import { stopRun } from "../../src/runs/stop.js";
import { runWorker } from "../../src/runs/worker.js";
import { PERSON, fakeRunner } from "../../src/testing.js";
import { quiet, setup } from "./fixture.js";

const ONE = `export const meta = { name: 'one', description: 'One step' }
return await agent('Build it.', { label: 'impl' })`;

/** Counts the SIGTERMs this process gets while `body` runs, and keeps the test process alive. */
async function countingSigterm<T>(body: (count: () => number) => Promise<T>): Promise<T> {
  let count = 0;
  const onSignal = () => count++;
  process.on("SIGTERM", onSignal);
  try {
    return await body(() => count);
  } finally {
    process.off("SIGTERM", onSignal);
  }
}

describe("a stop that lands while the worker starts", () => {
  it("a worker that does not listen yet gets no SIGTERM, and stops once it listens", async () => {
    await countingSigterm(async (sigterms) => {
      const { paths, projectDir } = setup({ one: ONE });
      const { runId } = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} });
      // This process stands in for a worker that Node still loads: the launcher named it, and it
      // does not listen yet.
      updateRecord(paths, runId, { pid: process.pid, pauseFile: true });
      assert.equal(stopRun(paths, runId, PERSON).outcome, "stopping");
      // A signal reaches this process's handler on a later turn of the loop.
      await new Promise((done) => setTimeout(done, 200));
      assert.equal(sigterms(), 0, "no SIGTERM goes to a worker that does not listen");

      const fake = fakeRunner(() => "built");
      const result = await runWorker(runId, "start", { paths, inner: fake.runner, pollMs: 20, log: quiet, handleSignals: true });
      assert.equal(result?.status, "aborted", "the worker takes the stop once it listens");
      assert.equal(fake.calls.length, 0, "no step ran");
    });
  });

  it("a SIGTERM the worker gets before its run starts its steps stops the run", async () => {
    await countingSigterm(async () => {
      const { paths, projectDir } = setup({ one: ONE });
      const { runId } = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} });
      const fake = fakeRunner(() => "built");
      const worker = runWorker(runId, "start", { paths, inner: fake.runner, pollMs: 20, log: quiet, handleSignals: true });
      // The worker listens before its first await, and the engine has not taken the run yet.
      process.emit("SIGTERM");
      assert.equal((await worker)?.status, "aborted");
      assert.equal(fake.calls.length, 0, "no step ran");
    });
  });
});
