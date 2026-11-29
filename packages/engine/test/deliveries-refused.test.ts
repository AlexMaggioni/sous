// A message counts as delivered only when the row of the turn that carried it is kept (DESIGN,
// "The queue"). An attempt the engine refuses after it returned keeps no row, so its messages go
// with the retry's note, and the retry's row lists them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionRef } from "../src/protocol/calls.js";
import type { QueuedMessage, QueueStore } from "../src/protocol/queue.js";
import { createSteps } from "../src/steps/steps.js";
import { runWorkflow, type JournalEntry } from "../src/workflow.js";
import { reporting } from "./helpers/runners.js";
import { scriptOf } from "./helpers/protocol-steps.js";
import { tempDirs } from "./helpers/temp.js";

const RUN = "run-refused";
const REV: SessionRef = { scope: RUN, key: "rev", label: "rev" };
const TEXT = "The API is done.";

describe("an attempt the engine refuses", () => {
  it("gives its messages back, so the retry's note carries them and its row lists them", async () => {
    const dirs = tempDirs("sous-refused");
    const done = new Set<string>();
    const message: QueuedMessage = { id: "m0", from: { kind: "person" }, to: REV, text: TEXT, order: 0 };
    const queue: QueueStore = {
      append: () => assert.fail("no turn here sends a message"),
      undelivered: (ref) => (ref.key === REV.key && !done.has(message.id) ? [message] : []),
      delivered: (ids) => ids.forEach((id) => done.add(id)),
    };
    const notes: Array<string | undefined> = [];
    // The first attempt answers with no text, which the engine refuses, and the retry answers.
    const inner = reporting({ run: async (_prompt: string, request: { note?: string }) => (notes.push(request.note), notes.length === 1 ? "" : "ok") });
    const agent = createSteps({ cwd: dirs.cwd, queue, inner });
    const journal: JournalEntry[] = [];
    const script = scriptOf(`const rev = session({ label: 'rev' })
await rev.send('One.', { until: 'turn', retries: 1 })
return 'ok'`);
    try {
      const run = await runWorkflow(script, { agent, persistLogs: false, cwd: dirs.cwd, runId: RUN, onAgentJournal: (entry) => journal.push(entry) });
      assert.equal(run.result, "ok", run.logs.join("\n"));
    } finally {
      await agent.dispose();
      dirs.cleanup();
    }
    assert.equal(notes.length, 2, "the step ran twice");
    assert.match(String(notes[1]), new RegExp(TEXT), "the retry's note carries the message");
    assert.deepEqual(journal.map((row) => row.deliveries?.map((one) => one.id)), [["m0"]], "the kept row lists the message");
    assert.deepEqual([...done], ["m0"]);
  });
});
