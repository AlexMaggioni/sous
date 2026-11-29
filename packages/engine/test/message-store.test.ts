// The run's message store: one JSON line per message in the folder of the run the person started.
// A resumed worker reads the lines, and each row it replays marks the messages it lists delivered,
// so a message stored and not yet delivered when the worker died is delivered after the resume, and
// the order goes on.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionRef } from "../src/protocol/calls.js";
import { nestedRunId } from "../src/resume-identity.js";
import { createRun } from "../src/runs/launch.js";
import { openMessageStore } from "../src/runs/persistence/message-store.js";
import { messageFile, readState } from "../src/runs/store.js";
import { runWorker } from "../src/runs/worker.js";
import { PERSON, fakeRunner } from "../src/testing.js";
import { quiet, setup } from "./runs/fixture.js";

const SCRIPT = `export const meta = { name: 'rev', description: 'Two turns of one session' }
const rev = session({ label: 'rev' })
await rev.send('One.', { until: 'turn' })
await rev.send('Two.', { until: 'turn' })
return 'reviewed'`;

const LEAD = (runId: string): SessionRef => ({ scope: runId, key: "lead", label: "lead" });
const REV = (runId: string): SessionRef => ({ scope: runId, key: "rev", label: "rev" });

describe("the run's message store", () => {
  it("a message stored and not yet delivered when the worker dies is delivered after the resume", async () => {
    const { paths, projectDir } = setup({ rev: SCRIPT });
    const { runId } = createRun(paths, { who: PERSON, workflow: "rev", projectDir, inputs: {} });
    // Another sender's store, as a worker of the run keeps one.
    const sender = openMessageStore(messageFile(paths, runId));
    sender.append({ id: "m0", from: { kind: "agent", session: LEAD(runId) }, to: [REV(runId)], text: "Before the first turn." });
    const control = { fails: true };
    const { runner, calls } = fakeRunner((call) => {
      if (call.prompt === "Two." && control.fails) {
        // A message comes while the turn runs, after its note block was made. Then the worker dies
        // with the step failed, and the message is not delivered.
        sender.append({ id: "m1", from: { kind: "person" }, to: [REV(runId)], text: "While the second turn ran." });
        throw new Error("the worker died");
      }
      return "ok";
    });
    const first = await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(first?.status, "paused", JSON.stringify(first));

    control.fails = false;
    const after = await runWorker(runId, "resume", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(after?.status, "completed", JSON.stringify(after));
    const notes = calls.map((call) => ({ prompt: call.prompt, note: call.options.note }));
    assert.equal(notes.filter((one) => one.prompt === "One.").length, 1, `the resume replays the first turn: ${JSON.stringify(notes)}`);
    assert.match(String(notes[0]!.note), /Before the first turn\./, "the first turn delivers the message stored before it");
    const last = notes.at(-1)!;
    assert.equal(last.prompt, "Two.");
    assert.match(String(last.note), /While the second turn ran\./, "the resumed turn delivers the message the dead worker left");
    assert.doesNotMatch(String(last.note), /Before the first turn\./, "a message the first turn delivered is not delivered again");
    const rows = [...(readState(paths, runId)?.journal ?? [])].sort((left, right) => left.index - right.index);
    assert.deepEqual(rows.map((row) => row.deliveries?.map((one) => one.id)), [["m0"], ["m1"]]);
  });

  it("the order goes on from the highest stored after a resume", () => {
    const { paths } = setup({});
    const runId = "mx1aaaaa-order1";
    const file = messageFile(paths, runId);
    const before = openMessageStore(file);
    const stored = [
      ...before.append({ id: "a", from: { kind: "person" }, to: [REV(runId)], text: "A." }),
      ...before.append({ id: "b", from: { kind: "agent", session: LEAD(runId) }, to: [REV(runId), LEAD(runId)], text: "B." }),
    ];
    assert.deepEqual(stored.map((one) => one.order), [0, 1, 2]);
    // The resumed worker opens the file again, and replays the row that delivered "a".
    const after = openMessageStore(file);
    after.delivered(["a"]);
    const [next] = after.append({ id: "c", from: { kind: "person" }, to: [REV(runId)], text: "C." });
    assert.equal(next?.order, 3);
    assert.deepEqual(after.undelivered(REV(runId)).map((one) => one.text), ["C.", "B."], "the person's message first, and the delivered one gone");
    assert.deepEqual(after.append({ id: "c", from: { kind: "person" }, to: [REV(runId)], text: "C." }), [next], "a message stored again keeps its first order");
  });

  it("orders messages of a nested run with the run's own, in one count", () => {
    const { paths } = setup({});
    const runId = "mx1aaaaa-nest01";
    const nested = nestedRunId(runId, 1);
    assert.equal(messageFile(paths, nested), messageFile(paths, runId), "a nested run's messages go in its top run's file");
    const top = openMessageStore(messageFile(paths, runId));
    const inner = openMessageStore(messageFile(paths, nested));
    const orders = [
      ...top.append({ id: "t1", from: { kind: "person" }, to: [REV(runId)], text: "Top." }),
      ...inner.append({ id: "n1", from: { kind: "agent", session: LEAD(nested) }, to: [REV(nested)], text: "Nested." }),
      ...top.append({ id: "t2", from: { kind: "agent", session: LEAD(runId) }, to: [REV(runId)], text: "Top again." }),
    ].map((one) => one.order);
    assert.deepEqual(orders, [0, 1, 2]);
    assert.deepEqual(top.undelivered(REV(nested)).map((one) => one.id), ["n1"], "each session has its own messages");
  });
});
