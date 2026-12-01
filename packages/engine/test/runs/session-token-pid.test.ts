// A worker that starts removes only the token files a crash left: each file names the process
// that opened it, and only a file whose process ended goes. So a `sous join` that outlives the
// run's old worker keeps its token while `sous resume` starts a new worker.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRun } from "../../src/runs/launch.js";
import { callerOf, clearSessionTokens, openSessionToken } from "../../src/runs/session-tokens.js";
import { runWorker } from "../../src/runs/worker.js";
import { PERSON, fakeRunner } from "../../src/testing.js";
import { deadPid } from "../helpers/process.js";
import { quiet, setup } from "./fixture.js";

const ONE = `export const meta = { name: 'one', description: 'One step', place: 'none' }
return await agent("Go.", { label: "lead" })`;

const outside = (error: { code?: string }) => error.code === "outside_grant";

describe("the token files a worker removes when it starts", () => {
  it("keeps the token of a program whose opener runs, and removes the one whose opener ended", () => {
    const { paths } = setup({});
    const runId = "mx1aaaaa-runa01";
    const joined = openSessionToken(paths, runId, { scope: runId, key: "impl", label: "impl" });
    const left = openSessionToken(paths, runId, { scope: runId, key: "lead", label: "lead" }, { pid: deadPid() });
    clearSessionTokens(paths, runId);
    assert.equal(callerOf(paths, joined).session.label, "impl", "the live program's token stays");
    assert.throws(() => callerOf(paths, left), outside, "the token whose opener ended goes");
  });

  it("keeps a join's token while a new worker runs the run's steps", async () => {
    const { paths, projectDir } = setup({ one: ONE });
    const { runId } = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} });
    const joined = openSessionToken(paths, runId, { scope: runId, key: "impl", label: "impl" });
    let during: string | undefined;
    const { runner } = fakeRunner(() => {
      during = callerOf(paths, joined).session.label;
      return "ok";
    });
    const result = await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(result?.status, "completed", JSON.stringify(result));
    assert.equal(during, "impl", "the join's token was there while the step ran");
  });
});
