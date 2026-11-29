// `sous stop` signals the worker and lists the run's child runs at once. A step's `sous run` that
// the worker had taken before the signal writes its child's record after that listing, so the
// worker stops its run's child runs itself once the requests in flight are answered.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRun } from "../../src/runs/launch.js";
import type { RunRecord } from "../../src/runs/records.js";
import type { RunCli } from "../../src/runs/requests.js";
import { readState } from "../../src/runs/store.js";
import { runWorker } from "../../src/runs/worker.js";
import { PERSON, fakeRunner } from "../../src/testing.js";
import { answerFile, sleep, until, writeRequest, type Answer } from "../helpers/requests.js";
import { plantState, setup } from "./fixture.js";

const WORKFLOW = `export const meta = { name: 'starts', description: 'One step that starts a child run', place: 'none' }
return await agent("Start.", { label: "lead" })`;
const job = `export const meta = { name: 'job', description: 'j' }\nreturn 'done'`;
const AT = "2026-11-28T03:00:00.000Z";

describe("a stop while a step's sous run is in flight", () => {
  it("stops the child run the request started, and answers the request", async () => {
    const { paths, projectDir } = setup({ starts: WORKFLOW, job });
    const { runId } = createRun(paths, { who: PERSON, workflow: "starts", projectDir, inputs: {} });
    const lines: string[] = [];
    let child: RunRecord | undefined;
    const calls: string[][] = [];
    const runCli: RunCli = async (call) => {
      calls.push(call.argv);
      // `sous stop` sends the worker SIGTERM while the command runs. This process is the worker.
      process.kill(process.pid, "SIGTERM");
      await until(() => lines.some((line) => line.endsWith(" stopping")));
      // The stop's own listing of the child runs has gone by.
      await sleep(100);
      child = createRun(paths, { who: PERSON, workflow: "job", projectDir, inputs: {}, startedByRun: runId, startedBySession: { scope: runId, key: "lead", label: "lead" } });
      plantState(paths, { runId: child.runId, status: "running", startedAt: AT, updatedAt: AT, agents: [], logs: [], phases: [], script: readFileSync(child.file, "utf8") });
      return { stdout: `${child.runId}\n`, stderr: "", exit: 0 };
    };
    const { runner } = fakeRunner(async (call) => {
      const token = (call.options.env as Record<string, string>).SOUS_SESSION_TOKEN!;
      writeRequest(paths, token, "child", { argv: ["run", "job", "--json"], cwd: projectDir }, runId);
      // The step ends with the stop, before its command has answered.
      await until(() => lines.some((line) => line.endsWith(" stopping")));
      return "ok";
    });
    await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: (line) => lines.push(line), handleSignals: true, runCli });
    assert.equal(calls.length, 1);
    assert.ok(existsSync(answerFile(paths, "child", runId)), "the request in flight got its answer before the worker ended");
    const answer = JSON.parse(readFileSync(answerFile(paths, "child", runId), "utf8")) as Answer;
    assert.equal(answer.exit, 0);
    assert.equal(readState(paths, child!.runId)?.status, "aborted", "the child run is stopped");
  });
});
