import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readActions } from "../../src/runs/actions.js";
import { createRun } from "../../src/runs/launch.js";
import { childRuns, updateRecord, type RunRecord } from "../../src/runs/records.js";
import { stopRun } from "../../src/runs/run.js";
import { readState } from "../../src/runs/store.js";
import { PERSON } from "../../src/testing.js";
import { plantState, setup } from "./fixture.js";

// A run that a step starts with `sous run` is a child run: its record names the run and the
// session whose step started it. A stop of the parent stops it, and the runs it started in turn,
// as the person's own stop of each would. No worker runs here, so each run is stopped cold.

const job = `export const meta = { name: 'job', description: 'j' }\nreturn 'done'`;
const AT = "2026-11-28T03:00:00.000Z";

/** Each planted run starts a second after the one before, so their order never rests on a tie. */
let planted = 0;

/** A run of "job", started by a session of `parent` when one is given, whose worker died mid-run. */
function plantRun(paths: ReturnType<typeof setup>["paths"], projectDir: string, parent?: { runId: string; label: string }, status: "running" | "completed" = "running"): RunRecord {
  const by = parent ? { startedByRun: parent.runId, startedBySession: { scope: parent.runId, key: parent.label, label: parent.label } } : {};
  const made = createRun(paths, { who: PERSON, workflow: "job", projectDir, inputs: {}, ...by });
  const record = updateRecord(paths, made.runId, { createdAt: new Date(Date.parse(AT) + 1000 * ++planted).toISOString() })!;
  plantState(paths, { runId: record.runId, status, startedAt: AT, updatedAt: AT, ...(status === "completed" ? { completedAt: AT } : {}), agents: [], logs: [], phases: [], script: readFileSync(record.file, "utf8") });
  return record;
}

describe("a stop of a run with child runs", () => {
  it("stops each run that a session of it started, and the runs those started, and no other run", () => {
    const { paths, projectDir } = setup({ job });
    const parent = plantRun(paths, projectDir);
    const child = plantRun(paths, projectDir, { runId: parent.runId, label: "lead" });
    const grandchild = plantRun(paths, projectDir, { runId: child.runId, label: "deployer" });
    const other = plantRun(paths, projectDir);
    const othersChild = plantRun(paths, projectDir, { runId: other.runId, label: "lead" });

    const stop = stopRun(paths, parent.runId, PERSON);

    assert.equal(stop.outcome, "stopped");
    assert.deepEqual(stop.children, [
      { runId: child.runId, outcome: "stopped" },
      { runId: grandchild.runId, outcome: "stopped" },
    ]);
    for (const run of [parent, child, grandchild]) assert.equal(readState(paths, run.runId)?.status, "aborted", `${run.runId} is stopped`);
    for (const run of [other, othersChild]) assert.equal(readState(paths, run.runId)?.status, "running", `${run.runId} goes on`);
    // Each child's stop is recorded as the person's, as a stop the person typed would be.
    for (const run of [child, grandchild]) {
      const stops = readActions(paths, { runId: run.runId, act: "stop" });
      assert.equal(stops.length, 1, `one stop is recorded on ${run.runId}`);
      assert.deepEqual({ by: stops[0]!.by, through: stops[0]!.through }, { by: PERSON.by, through: PERSON.through });
    }
  });

  it("stops the runs a session of it started even when the run itself has already ended", () => {
    const { paths, projectDir } = setup({ job });
    const parent = plantRun(paths, projectDir, undefined, "completed");
    const child = plantRun(paths, projectDir, { runId: parent.runId, label: "lead" });

    const stop = stopRun(paths, parent.runId, PERSON);

    assert.equal(stop.outcome, "already-ended");
    assert.deepEqual(stop.children, [{ runId: child.runId, outcome: "stopped" }]);
    assert.equal(readState(paths, child.runId)?.status, "aborted");
  });

  it("gives no children on a run that started none", () => {
    const { paths, projectDir } = setup({ job });
    const alone = plantRun(paths, projectDir);
    const stop = stopRun(paths, alone.runId, PERSON);
    assert.equal(stop.outcome, "stopped");
    assert.equal(stop.children, undefined);
  });
});

describe("the child runs of a run", () => {
  it("are the runs its sessions started, oldest first, without the runs those started", () => {
    const { paths, projectDir } = setup({ job });
    const parent = plantRun(paths, projectDir);
    const first = plantRun(paths, projectDir, { runId: parent.runId, label: "lead" });
    const second = plantRun(paths, projectDir, { runId: parent.runId, label: "reviewer" });
    plantRun(paths, projectDir, { runId: first.runId, label: "deployer" });
    plantRun(paths, projectDir);

    const children = childRuns(paths, parent.runId);
    assert.deepEqual(
      children.map((record) => ({ runId: record.runId, label: record.startedBySession?.label })),
      [
        { runId: first.runId, label: "lead" },
        { runId: second.runId, label: "reviewer" },
      ],
    );
  });
});
