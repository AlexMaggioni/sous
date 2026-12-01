// A message counts as delivered only when a row the run keeps records it (DESIGN, "The queue").
// After `sous resume --latest`, a turn whose script changed runs again, and the row its old run
// saved is not replayed. The messages that row delivered go in the new turn's note and its row.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { SessionRef } from "../src/protocol/calls.js";
import { workflowHash } from "../src/runs/approvals.js";
import { createRun } from "../src/runs/launch.js";
import { updateRecord } from "../src/runs/records.js";
import { openMessageStore } from "../src/runs/persistence/message-store.js";
import { messageFile, readState } from "../src/runs/store.js";
import { runWorker } from "../src/runs/worker.js";
import { PERSON, fakeRunner } from "../src/testing.js";
import { quiet, setup } from "./runs/fixture.js";

const script = (first: string) => `export const meta = { name: 'rev', description: 'Two turns of one session' }
const rev = session({ label: 'rev' })
await rev.send(${JSON.stringify(first)}, { until: 'turn' })
await rev.send('Two.', { until: 'turn' })
return 'reviewed'`;

const REV = (runId: string): SessionRef => ({ scope: runId, key: "rev", label: "rev" });
const TEXT = "Before the first turn.";

describe("a turn that runs again after the script changed", () => {
  it("delivers again the messages its old row delivered", async () => {
    const { paths, projectDir } = setup({ rev: script("One.") });
    const { runId, file } = createRun(paths, { who: PERSON, workflow: "rev", projectDir, inputs: {} });
    openMessageStore(messageFile(paths, runId)).append({ id: "m0", from: { kind: "person" }, to: [REV(runId)], text: TEXT });
    const control = { fails: true };
    const { runner, calls } = fakeRunner((call) => {
      if (call.prompt === "Two." && control.fails) throw new Error("the worker died");
      return "ok";
    });
    const first = await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(first?.status, "paused", JSON.stringify(first));
    assert.match(String(calls[0]?.options.note), new RegExp(TEXT), "the first run's first turn delivers the message");

    const edited = script("One, edited.");
    writeFileSync(file, edited);
    updateRecord(paths, runId, { resumeLatest: true, latestHash: workflowHash(edited) });
    control.fails = false;
    const after = await runWorker(runId, "resume", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(after?.status, "completed", JSON.stringify(after));
    const rerun = calls.find((call) => call.prompt === "One, edited.");
    assert.match(String(rerun?.options.note), new RegExp(TEXT), "the edited turn's note carries the message again");
    const rows = [...(readState(paths, runId)?.journal ?? [])].sort((left, right) => left.index - right.index);
    assert.deepEqual(rows.map((row) => row.deliveries?.map((one) => one.id)), [["m0"], undefined], "the edited turn's row lists the message");
  });
});
