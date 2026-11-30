// What sous serve gives the page of a failed step while its run goes on: the recovery counts and
// the sous calls of the failed call, the same as once the run has ended. A failed call writes no
// journal row, so its record is on its step, and the event log the page folds for a live run does
// not carry it. The page must still show it while another step of the run holds. The run is real,
// on the fake programs, in the run itself and in a nested run.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { listRecords, loadRecord } from "@sous-run/engine";
import { runPage, stepDetail } from "../src/serve/runs.js";
import { fakeWorld, type FakeRule } from "./helpers/fake-world.js";

const BOGUS = { tool: "report", args: { status: "bogus" } };
/** "wait" holds until the file "release" exists. "fix" ends silent, then at the refused stop
 *  makes a refused report and ends silent again, so its call fails NO_REPORT. */
const RULES: FakeRule[] = [
  { match: "^Hold on", hold: "release", calls: [{ tool: "report", args: { status: "done", result: "Held." } }], answer: "Held." },
  { match: "^Stop hook feedback", calls: [BOGUS], answer: "I will not." },
  { calls: [], answer: "I looked at calc.js." },
];

const FAILING = `export const meta = { name: 'failing', description: 'A step fails while another holds', place: 'none' }
let code
const fix = async () => { try { await agent("Fix add in calc.js.", { label: 'fix', model: 'claude/haiku', maxRepairs: 1 }) } catch (error) { code = error.code } }
await Promise.all([agent("Hold on.", { label: 'wait', model: 'claude/haiku' }), fix()])
return code`;

const OUTER = `export const meta = { name: 'outer', description: 'Runs failing', place: 'none' }
return await workflow('failing', {})`;

/** Poll a read until it holds, or 30 seconds pass. */
async function until(ready: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 600; i++) {
    if (ready()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting for ${what}`);
}

/** What the page shows of the step with this label: its status, counts and sous calls. */
function shown(world: ReturnType<typeof fakeWorld>, runId: string, label: string) {
  const step = runPage(world.paths, runId).steps.find((one) => one.label === label);
  return { status: step?.status, recoveries: step?.recoveries, sousCalls: step ? stepDetail(world.paths, runId, step.name).sousCalls : undefined };
}

describe("sous serve's records of a failed step while the run goes on", () => {
  for (const [where, workflow] of [
    ["the run", "failing"],
    ["a nested run", "outer"],
  ] as const) {
    it(`gives the failed call's counts and sous calls in ${where} while another step holds`, async (t) => {
      const world = fakeWorld(t, { rules: RULES });
      world.workflow("failing", FAILING);
      world.workflow("outer", OUTER);
      const run = await world.sous("run", workflow, "--json");
      assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
      const runId = listRecords(world.paths)[0]!.runId;
      await until(() => shown(world, runId, "fix").status === "failed", "the fix step to fail");
      const live = shown(world, runId, "fix");
      assert.equal(shown(world, runId, "wait").status, "running", "the run goes on while the page is read");

      writeFileSync(join(world.dir, "release"), "");
      await until(() => loadRecord(world.paths, runId)?.pid === undefined, "the worker to end");
      assert.equal(runPage(world.paths, runId).result, "NO_REPORT");
      const ended = shown(world, runId, "fix");
      assert.ok(ended.recoveries && ended.sousCalls?.length, `the ended run shows the failed call's record: ${JSON.stringify(ended)}`);
      assert.deepEqual(live, ended);
    });
  }
});
