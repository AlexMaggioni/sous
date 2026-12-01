// A `sous stop` on a dry run. The dry run runs its worker in the cli's own process, which takes no
// signal, so the record never says the worker listens and the stop sends none. The worker reads the
// stop file instead.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { listRecords } from "../src/runs/records.js";
import { stopRun } from "../src/runs/stop.js";
import { PERSON, testHome } from "../src/testing.js";
import { dryRun } from "../src/workflows/dry-run.js";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe("a stop on a dry run", () => {
  it("sous stop on a running dry run stops it", async () => {
    const { paths, projectDir } = testHome({
      slow: `export const meta = { name: 'slow', description: 'one slow code step' }
await sh('touch "$SOUS_PROJECT/started"; sleep 30', { label: 'slow' })
return 'done'`,
    });
    const started = Date.now();
    const dry = dryRun(paths, { who: PERSON, workflow: "slow", projectDir, inputs: {} });
    const marker = join(projectDir, "started");
    while (!existsSync(marker) && Date.now() - started < 20_000) await sleep(20);
    assert.ok(existsSync(marker), "the code step started");
    const [record] = listRecords(paths).filter((one) => one.origin === "check");
    assert.ok(record, "the dry run has a record");
    assert.equal(stopRun(paths, record.runId, PERSON).outcome, "stopping");
    const stopAt = Date.now();
    const result = await dry;
    assert.equal(result.status, "aborted", result.reason);
    assert.ok(Date.now() - stopAt < 15_000, `the dry run stopped ${Date.now() - stopAt} ms after the stop, before its step ended`);
  });
});
