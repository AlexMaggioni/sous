// A sandboxed step's sous gives up on a request its live worker has not taken once the pickup
// limit passes, and removes it. The worker may take it in the instant between that look and the
// remove. Then the command runs, so sous keeps waiting for the answer while that worker runs. The
// test plays the worker: a process of its own stands for the worker's pid in the run record, and
// the test takes the request, as the worker does by renaming it, just before sous removes it.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { describe, it } from "node:test";
import { bootId } from "@sous-run/engine/testing";
import { fromStep, sandboxed } from "./helpers/sandboxed.js";
import { RUN_A, record, world } from "./helpers/step-world.js";

for (const name of ["CLAUDECODE", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "SOUS_SANDBOXED", "SOUS_TRACE_CALLS"]) delete process.env[name];

describe("a sandboxed step's sous and a worker that takes its request as sous removes it", () => {
  it("keeps waiting while that worker runs, and never says the command did not run", async (t) => {
    const { paths, projectDir, token } = world();
    const worker = spawn(process.execPath, ["-e", "setInterval(() => {}, 1 << 30)"], { stdio: "ignore" });
    record(paths, projectDir, RUN_A, { pid: worker.pid, boot: bootId() });
    // The remove of the request finds it taken: the worker renamed it a moment before.
    const unlink = fs.unlinkSync;
    let takenAt: number | undefined;
    fs.unlinkSync = ((file: fs.PathLike) => {
      const name = String(file);
      if (takenAt === undefined && name.startsWith(paths.requests) && /^[^.]+\.[^.]+\.json$/.test(name.slice(paths.requests.length + 1))) {
        fs.renameSync(name, `${name}.taken`);
        takenAt = Date.now();
      }
      return unlink(file);
    }) as typeof fs.unlinkSync;
    syncBuiltinESMExports();
    t.after(() => {
      fs.unlinkSync = unlink;
      syncBuiltinESMExports();
      worker.kill();
    });
    const call = fromStep(paths, ["item", "claim", "board/item/1", "--json"], sandboxed(token), { pickupMs: 200 });
    const first = await Promise.race([call.then(() => "ended"), new Promise((done) => setTimeout(() => done("still waiting"), 3000))]);
    // The worker that took the request ends without an answer, which ends the wait.
    worker.kill();
    const got = await call;
    assert.ok(takenAt !== undefined, `sous never tried to remove the request:\n${got.out}`);
    assert.equal(first, "still waiting", `sous stopped waiting for a request its live worker took:\n${got.out}`);
    assert.equal(got.code, 66, got.out);
    const error = (JSON.parse(got.out) as { error: { code: string; message: string } }).error;
    assert.equal(error.code, "no_worker", got.out);
    assert.doesNotMatch(error.message, /did not run/, got.out);
  });
});
