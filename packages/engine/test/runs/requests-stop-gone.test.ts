// A child run can end on its own between the worker's look at its process and the signal, and then
// the signal fails with ESRCH. The worker still stops its other child runs, and still ends cleanly.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRun } from "../../src/runs/launch.js";
import { runsUnder, updateRecord, type RunRecord } from "../../src/runs/records.js";
import type { RunCli } from "../../src/runs/requests.js";
import { readState } from "../../src/runs/store.js";
import { runWorker } from "../../src/runs/worker.js";
import { PERSON, fakeRunner } from "../../src/testing.js";
import { sleep, until, writeRequest } from "../helpers/requests.js";
import { plantState, setup } from "./fixture.js";

const WORKFLOW = `export const meta = { name: 'starts', description: 'One step that starts two child runs', place: 'none' }
return await agent("Start.", { label: "lead" })`;
const job = `export const meta = { name: 'job', description: 'j' }\nreturn 'done'`;
const AT = "2026-11-28T03:00:00.000Z";
const SIGNALS = ["SIGTERM", "SIGINT", "SIGUSR2"] as const;

describe("a stop whose first child run ended on its own", () => {
  it("still stops the second child run, and the worker's cleanup runs", async () => {
    const { paths, projectDir } = setup({ starts: WORKFLOW, job });
    const { runId } = createRun(paths, { who: PERSON, workflow: "starts", projectDir, inputs: {} });
    const listeners = SIGNALS.map((signal) => process.listenerCount(signal));
    // The first child's worker: a live process, which ends just as the signal is sent.
    const sleeper = spawn("sleep", ["30"], { stdio: "ignore" });
    const lines: string[] = [];
    const children: RunRecord[] = [];
    const signalled: string[] = [];
    const kill = process.kill.bind(process);
    process.kill = ((pid: number, signal?: string | number) => {
      if (pid === sleeper.pid && signal === "SIGTERM") {
        signalled.push("gone");
        kill(pid, "SIGKILL");
        throw Object.assign(new Error(`kill ESRCH ${pid}`), { code: "ESRCH", errno: -3, syscall: "kill" });
      }
      return kill(pid, signal);
    }) as typeof process.kill;
    const runCli: RunCli = async () => {
      kill(process.pid, "SIGTERM");
      await until(() => lines.some((line) => line.endsWith(" stopping")));
      for (let made = 0; made < 2; made++) {
        const child = createRun(paths, { who: PERSON, workflow: "job", projectDir, inputs: {}, startedByRun: runId, startedBySession: { scope: runId, key: "lead", label: "lead" } });
        plantState(paths, { runId: child.runId, status: "running", startedAt: AT, updatedAt: AT, agents: [], logs: [], phases: [], script: readFileSync(child.file, "utf8") });
        children.push(child);
        // The second is made later, so the stop lists it second.
        await sleep(10);
      }
      updateRecord(paths, children[0]!.runId, { pid: sleeper.pid! });
      return { stdout: "", stderr: "", exit: 0 };
    };
    const { runner } = fakeRunner(async (call) => {
      const token = (call.options.env as Record<string, string>).SOUS_SESSION_TOKEN!;
      writeRequest(paths, token, "children", { argv: ["run", "job", "--json"], cwd: projectDir }, runId);
      await until(() => lines.some((line) => line.endsWith(" stopping")));
      return "ok";
    });
    try {
      await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: (line) => lines.push(line), handleSignals: true, runCli });
    } finally {
      process.kill = kill;
      sleeper.kill("SIGKILL");
    }
    assert.deepEqual(
      runsUnder(paths, runId).map((child) => child.runId),
      children.map((child) => child.runId),
      "the stop lists the child run that ended first",
    );
    assert.deepEqual(signalled, ["gone"], "the worker signalled the first child run, whose process had ended");
    assert.equal(readState(paths, children[1]!.runId)?.status, "aborted", "the second child run is stopped");
    assert.deepEqual(
      SIGNALS.map((signal) => process.listenerCount(signal)),
      listeners,
      "the worker let go of its signals",
    );
  });
});
