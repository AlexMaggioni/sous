// A sandboxed step's sous waits 10 seconds for its run's worker to take the request, then for as
// long as the worker's process lives (DESIGN "Requests"). A worker that lives and never takes the
// request does not hold the step's sous past the pickup limit. The test plays the worker: a process
// of its own stands for the worker's pid in the run record, and nothing takes the request.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { bootId } from "@sous-run/engine/testing";
import { fromStep, sandboxed } from "./helpers/sandboxed.js";
import { RUN_A, record, world } from "./helpers/step-world.js";

for (const name of ["CLAUDECODE", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "SOUS_SANDBOXED", "SOUS_TRACE_CALLS"]) delete process.env[name];

describe("a sandboxed step's sous and a worker that never takes its request", () => {
  it("refuses with no_worker once the pickup limit passes, says the command did not run, and removes the request", async () => {
    const { paths, projectDir, token } = world();
    const worker = spawn(process.execPath, ["-e", "setInterval(() => {}, 1 << 30)"], { stdio: "ignore" });
    record(paths, projectDir, RUN_A, { pid: worker.pid, boot: bootId() });
    try {
      const call = fromStep(paths, ["item", "claim", "board/item/1", "--json"], sandboxed(token), { pickupMs: 200 });
      const first = await Promise.race([call.then(() => "refused"), new Promise((done) => setTimeout(() => done("still waiting"), 5000))]);
      // A sous that still waits ends once the stand-in does.
      worker.kill();
      const got = await call;
      assert.equal(first, "refused", `sous waited past the pickup limit for a request no worker took:\n${got.out}`);
      assert.equal(got.code, 66, got.out);
      const error = (JSON.parse(got.out) as { error: { code: string; message: string } }).error;
      assert.equal(error.code, "no_worker", got.out);
      assert.match(error.message, /did not run/, got.out);
      assert.deepEqual(readdirSync(paths.requests), [], "the request no worker took is gone");
    } finally {
      worker.kill();
    }
  });
});
