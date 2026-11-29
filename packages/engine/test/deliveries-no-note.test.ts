// A message counts as delivered only when the note that carried it reached the program (DESIGN,
// "The queue"). A Codex command that drops the note (/compact, /goal, /goal clear, /review with no
// instructions) takes no messages, and they go with the session's next turn that takes a note.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionRef } from "../src/protocol/calls.js";
import type { QueuedMessage, QueueStore } from "../src/protocol/queue.js";
import { createSteps } from "../src/steps/steps.js";
import { runWorkflow, type JournalEntry } from "../src/workflow.js";
import { fakePlace, onFakes } from "./helpers/fake-steps.js";
import { scriptOf } from "./helpers/protocol-steps.js";

const MODEL = "codex/gpt-6.1-sol";
const TEXT = "The API is done.";

/** A queue in memory with one message from the person for the session `rev` of the run, sent once `sent` is set. */
function oneMessage(scope: string): QueueStore & { done: Set<string>; sent: boolean } {
  const done = new Set<string>();
  const to: SessionRef = { scope, key: "rev", label: "rev" };
  const message: QueuedMessage = { id: "m0", from: { kind: "person" }, to, text: TEXT, order: 0 };
  const queue = {
    done,
    sent: false,
    append: () => assert.fail("no turn here sends a message"),
    undelivered: (ref: SessionRef) => (queue.sent && ref.scope === scope && ref.key === "rev" && !done.has(message.id) ? [message] : []),
    delivered: (ids: readonly string[]) => ids.forEach((id) => done.add(id)),
  };
  return queue;
}

describe("a Codex command that drops the note", () => {
  for (const command of ["/compact", "/goal", "/goal clear", "/review"]) {
    it(`${command} takes no messages, and the next turn delivers them`, async () => {
      const place = fakePlace([{ match: "^/review", answer: "No problems found." }, { answer: "Done." }]);
      const runId = `run-no-note-${command.replace(/\W+/g, "-")}`;
      const queue = oneMessage(runId);
      const agent = createSteps(onFakes(place, { queue }));
      const journal: JournalEntry[] = [];
      // The message comes once the first turn's row is kept, so the command is the first turn that could take it.
      const onAgentJournal = (entry: JournalEntry) => {
        journal.push(entry);
        if (entry.index === 0) queue.sent = true;
      };
      const script = scriptOf(`const rev = session({ label: 'rev', model: '${MODEL}' })
await rev.send('Start.', { until: 'turn' })
await rev.send(${JSON.stringify(command)}, { until: 'turn' })
await rev.send('Next.', { until: 'turn' })
return 'ok'`);
      try {
        const run = await runWorkflow(script, { agent, persistLogs: false, cwd: place.cwd, runId, onAgentJournal });
        assert.equal(run.result, "ok", run.logs.join("\n"));
      } finally {
        await agent.dispose();
      }
      const rows = journal.sort((left, right) => left.index - right.index);
      assert.deepEqual(rows.map((row) => row.deliveries?.map((one) => one.id)), [undefined, undefined, ["m0"]], "the command's row lists none, the next turn's lists the message");
      const next = place.lines().find((line) => (line.texts?.at(-1) ?? line.prompt) === "Next.");
      assert.match(JSON.stringify(next?.texts ?? next?.prompt), new RegExp(TEXT), "the next turn's note carries the message");
      assert.deepEqual([...queue.done], ["m0"]);
    });
  }
});
