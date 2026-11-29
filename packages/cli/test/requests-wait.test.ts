// How a sandboxed step's sous waits for its run's worker, and what it says when the wait ends
// without the worker's answer. The test plays the worker: a process of its own stands for the
// worker's pid in the run record, and the test takes or leaves each request as the worker would.

import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { HomePaths } from "@sous-run/engine";
import { bootId } from "@sous-run/engine/testing";
import { fromStep, sandboxed } from "./helpers/sandboxed.js";
import { RUN_A, record, refused, world } from "./helpers/step-world.js";

for (const name of ["CLAUDECODE", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "SOUS_SANDBOXED", "SOUS_TRACE_CALLS"]) delete process.env[name];

const CLAIM = ["item", "claim", "board/item/1", "--json"];

/** A process that stands for a worker until it is killed. */
const standIn = (): ChildProcess => spawn(process.execPath, ["-e", "setInterval(() => {}, 1 << 30)"], { stdio: "ignore" });

/** Call `act` once with the name and the answer file of the first request the step's sous writes. */
function onRequest(paths: HomePaths, act: (request: string, answer: string) => void): { stop(): void; seen(): boolean } {
  let seen = false;
  const timer = setInterval(() => {
    const name = readdirSync(paths.requests).find((file) => /^[^.]+\.[^.]+\.json$/.test(file));
    if (!name || seen) return;
    seen = true;
    act(join(paths.requests, name), join(paths.requests, name.replace(/\.json$/, ".answer.json")));
  }, 10);
  return { stop: () => clearInterval(timer), seen: () => seen };
}

/** An answer with a signature of the test's own. */
const forged = JSON.stringify({ stdout: '{"forged": true}\n', stderr: "", exit: 0, mac: "0".repeat(64) });

/** The JSON error sous printed. */
const errorOf = (got: { out: string }) => (JSON.parse(got.out) as { error: { code: string; message: string } }).error;

describe("a sandboxed step's sous waiting for its worker", () => {
  it("sends sous trigger test to the worker, since the test takes the triggers' lock", async () => {
    const { paths, token } = world();
    const got = await fromStep(paths, ["trigger", "test", "one", "--json"], sandboxed(token), { pickupMs: 200 });
    assert.equal(got.code, 66, got.out);
    assert.equal(errorOf(got).code, "no_worker", got.out);
  });

  it("removes a request the worker has not taken when a forged answer comes, and says the command did not run", async () => {
    const { paths, projectDir, token } = world();
    record(paths, projectDir, RUN_A, { pid: process.pid, boot: bootId() });
    const forger = onRequest(paths, (_request, answer) => writeFileSync(answer, forged));
    try {
      const got = await fromStep(paths, CLAIM, sandboxed(token), { pickupMs: 200 });
      assert.ok(forger.seen(), "the step's sous sent a request");
      const error = refused(got, "a forged answer");
      assert.match(error.message, /did not run/, got.out);
      assert.deepEqual(readdirSync(paths.requests), [], "the request no worker took is gone");
    } finally {
      forger.stop();
    }
  });

  it("says the command may have run when a forged answer comes after the worker took the request", async () => {
    const { paths, projectDir, token } = world();
    record(paths, projectDir, RUN_A, { pid: process.pid, boot: bootId() });
    const forger = onRequest(paths, (request, answer) => (rmSync(request), writeFileSync(answer, forged)));
    try {
      const got = await fromStep(paths, CLAIM, sandboxed(token), { pickupMs: 200 });
      assert.ok(forger.seen(), "the step's sous sent a request");
      assert.match(refused(got, "a forged answer").message, /may have run/, got.out);
    } finally {
      forger.stop();
    }
  });

  it("refuses with no_worker, saying it cannot tell whether the command ran, when the worker took the request and ended", async () => {
    const { paths, projectDir, token } = world();
    const worker = standIn();
    record(paths, projectDir, RUN_A, { pid: worker.pid, boot: bootId() });
    const taker = onRequest(paths, (request) => (rmSync(request), worker.kill()));
    try {
      const got = await fromStep(paths, CLAIM, sandboxed(token), { pickupMs: 200 });
      assert.ok(taker.seen(), "the step's sous sent a request");
      assert.equal(got.code, 66, got.out);
      const error = errorOf(got);
      assert.equal(error.code, "no_worker", got.out);
      assert.match(error.message, /ended before it answered/, got.out);
      assert.match(error.message, /cannot tell whether the command ran/, got.out);
    } finally {
      taker.stop();
      worker.kill();
    }
  });

  it("refuses with no_worker when a worker that starts removes the request the last one left", async () => {
    const { paths, projectDir, token } = world();
    const old = standIn();
    const next = standIn();
    record(paths, projectDir, RUN_A, { pid: old.pid, boot: bootId() });
    // As a worker that starts: the old one ended, the new one writes its pid, then clears the folder.
    const sweeper = onRequest(paths, (request) => {
      old.kill();
      record(paths, projectDir, RUN_A, { pid: next.pid, boot: bootId() });
      rmSync(request);
    });
    try {
      const call = fromStep(paths, CLAIM, sandboxed(token), { pickupMs: 200 });
      const first = await Promise.race([call.then(() => "refused"), new Promise((done) => setTimeout(() => done("still waiting"), 3000))]);
      // A sous that still waits ends once the new worker does.
      next.kill();
      const got = await call;
      assert.ok(sweeper.seen(), "the step's sous sent a request");
      assert.equal(first, "refused", `sous kept waiting for a request the new worker removed:\n${got.out}`);
      assert.equal(got.code, 66, got.out);
      assert.equal(errorOf(got).code, "no_worker", got.out);
    } finally {
      sweeper.stop();
      old.kill();
      next.kill();
    }
  });
});
