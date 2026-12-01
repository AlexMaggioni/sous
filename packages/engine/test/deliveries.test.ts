// What a turn does with its session's queue: at its start, the messages that wait for the session
// go in its note block, and its journal row lists them as delivered. A replayed turn calls no
// program, and its row's deliveries count as delivered. The note stays out of the call's hash.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { SessionRef } from "../src/protocol/calls.js";
import type { ResumeRow } from "../src/resume-rows.js";
import type { QueuedMessage, QueueStore } from "../src/protocol/queue.js";
import { WORDS } from "../src/protocol/words.js";
import { openMessageStore } from "../src/runs/persistence/message-store.js";
import { createSteps } from "../src/steps/steps.js";
import { runWorkflow, type JournalEntry } from "../src/workflow.js";
import { journalResume } from "./helpers/journal-resume.js";
import { reporting } from "./helpers/runners.js";

const RUN = "run-deliveries";
const REV: SessionRef = { scope: RUN, key: "rev", label: "rev" };
const LEAD: SessionRef = { scope: RUN, key: "lead", label: "lead" };

const SCRIPT = `export const meta = { name: 'rev', description: 'Two turns of one session' }
const rev = session({ label: 'rev' })
await rev.send('One.', { until: 'turn' })
await rev.send('Two.', { until: 'turn' })
return 'reviewed'`;

const base = mkdtempSync(join(tmpdir(), "sous-deliveries-"));
after(() => rmSync(base, { recursive: true, force: true }));
let files = 0;

const SENT = [
  { id: "from-lead", from: { kind: "agent", session: LEAD }, to: REV, text: "The API is done.", order: 0 },
  { id: "from-person", from: { kind: "person" }, to: REV, text: "Check the tests too.", order: 1 },
] satisfies QueuedMessage[];

/** A queue in memory that holds SENT, the message from lead stored before the person's. */
function plantedQueue(): QueueStore {
  const done = new Set<string>();
  const person = (message: QueuedMessage) => (message.from.kind === "person" ? 0 : 1);
  return {
    append: () => assert.fail("no turn here sends a message"),
    undelivered: (to) =>
      SENT.filter((one) => one.to.scope === to.scope && one.to.key === to.key && !done.has(one.id)).sort((left, right) => person(left) - person(right) || left.order - right.order),
    delivered: (ids) => ids.forEach((id) => done.add(id)),
  };
}

/** The run's message store on a file of its own, with SENT stored in it. */
function plantedStore(): { file: string; queue: QueueStore } {
  const file = join(base, `messages-${++files}.jsonl`);
  const queue = openMessageStore(file);
  for (const { to, order: _order, ...message } of SENT) queue.append({ ...message, to: [to] });
  return { file, queue };
}

/** Runs the script on a runner of its own with `queue`, and gives each turn's note and the rows. */
async function run(queue: QueueStore, resume?: ReturnType<typeof journalResume>) {
  const notes: Array<{ prompt: string; note?: string }> = [];
  const journal: JournalEntry[] = [];
  const agent = createSteps({ cwd: base, queue, inner: reporting({ run: async (prompt, request) => (notes.push({ prompt, note: request.note }), "ok") }) });
  try {
    const result = await runWorkflow(SCRIPT, { agent, persistLogs: false, cwd: base, runId: RUN, ...resume, onAgentJournal: (entry) => journal.push(entry) });
    assert.equal(result.result, "reviewed", result.logs.join("\n"));
  } finally {
    await agent.dispose();
  }
  return { notes, rows: journal.sort((left, right) => left.index - right.index) };
}

describe("a turn's deliveries", () => {
  it("the recipient's next turn holds the message in its note, and its row lists it as delivered", async () => {
    const queue = plantedQueue();
    const { notes, rows } = await run(queue);
    const note = [WORDS.messages, "", `From ${WORDS.person}:`, "Check the tests too.", "", "From lead:", "The API is done."].join("\n");
    assert.deepEqual(notes, [{ prompt: "One.", note }, { prompt: "Two.", note: undefined }], "the first turn delivers both, the person's first, and the next turn none");
    assert.deepEqual(rows.map((row) => row.deliveries?.map((one) => one.id)), [["from-person", "from-lead"], undefined]);
    assert.deepEqual(rows[0]!.deliveries![0], { id: "from-person", from: { kind: "person" }, text: "Check the tests too.", order: 1 });
    assert.deepEqual(queue.undelivered(REV), [], "nothing waits for rev now");
  });

  it("a replayed turn calls no program and its row's deliveries count as delivered", async () => {
    const { file, queue } = plantedStore();
    const first = await run(queue);
    // A resumed worker opens the store on the same file. Each row it replays marks its deliveries.
    const resumed = openMessageStore(file);
    const again = await run(resumed, journalResume(first.rows, RUN));
    assert.deepEqual(again.notes, [], "the resume calls no program");
    assert.deepEqual(resumed.undelivered(REV), [], "the replayed row's deliveries count as delivered");
    // A resume of the same run keeps its rows as they are and journals none again. A new run that
    // copies the rows, as a resume from an earlier run does, journals each copy with its deliveries.
    const rows: ResumeRow[] = first.rows.map((entry) => ({ index: entry.index, kind: "agent", hash: entry.hash, outcome: "result", sourceRunId: RUN, entry }));
    const copied = await run(resumed, { runId: "run-copied", resume: { rows: new Map([["run-copied", { rows, key: "hash" as const }]]) } });
    assert.deepEqual(copied.notes, [], "the copy calls no program");
    assert.deepEqual(copied.rows.map((row) => row.deliveries), first.rows.map((row) => row.deliveries), "each copied row keeps its deliveries");
  });

  it("the message stays out of the call's hash", async () => {
    const empty: QueueStore = { append: () => [], undelivered: () => [], delivered: () => undefined };
    const plain = await run(empty);
    const noted = await run(plantedQueue());
    assert.equal(plain.notes[0]!.note, undefined);
    assert.notEqual(noted.notes[0]!.note, undefined, "the planted messages went in the note");
    assert.deepEqual(noted.rows.map((row) => row.hash), plain.rows.map((row) => row.hash), "the same calls hash the same, with or without messages");
  });
});
