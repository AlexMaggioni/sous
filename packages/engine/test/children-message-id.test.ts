// A child's message to its parent keeps its id across a resume (DESIGN "Resume and replay": a
// child's message is keyed by the child and its row, so a replay never stores it twice). The order
// of calls follows timing, so a row the resumed worker replays can take another call index than it
// had. The message is keyed by the child's own turn, which the resume keeps, never by that index.
//
// The lead starts A, B and D in one turn. A answers working after 1.5 s and B at once, and both
// report done on their next turn. D holds until the resume. The worker dies after the lead's third
// row, and the resumed one replays A's and B's rows in another order.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { childMessage } from "../src/protocol/children.js";
import type { JournalEntry } from "../src/workflow.js";
import { by, childStores, done, from, start, working } from "./helpers/children.js";
import { fakePlace } from "./helpers/fake-steps.js";
import { journalResume } from "./helpers/journal-resume.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const base = mkdtempSync(join(tmpdir(), "sous-child-ids-"));
after(() => rmSync(base, { recursive: true, force: true }));

const SCRIPT = scriptOf(`const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: true } })
return await lead.send('Start the helpers.')`);

/** A's first turn is slow and B's quick, so the two take their call indexes in another order when they replay. */
const helpers = (heldD: boolean) => [
  by("A", { match: "Continue the task", calls: [done("A.")], answer: "A." }),
  by("A", { match: "Do A", delayMs: 1500, calls: [working], answer: "Working." }),
  by("B", { match: "Continue the task", calls: [done("B.")], answer: "B." }),
  by("B", { match: "Do B", calls: [working], answer: "Working." }),
  by("D", heldD ? { hold: "never-opens", calls: [done("D.")], answer: "D." } : { calls: [done("D.")], answer: "D." }),
];

it("a child's message keeps its id across a resume when its turn takes another index", { timeout: 90_000 }, async () => {
  const s = childStores(base, 1);
  const place = fakePlace();
  const cut = new AbortController();
  const rows: JournalEntry[] = [];
  let leadRows = 0;
  await runOnEndpoint(
    [
      ...helpers(true),
      by("lead", { match: "Start the helpers", calls: [start("A", "Do A."), start("B", "Do B."), start("D", "Do D."), working], answer: "Working." }),
      by("lead", { match: "new messages", calls: [working], answer: "Working." }),
    ],
    SCRIPT,
    {
      runId: "child-ids",
      signal: cut.signal,
      onAgentJournal: (row) => {
        rows.push(row);
        if (row.call?.label === "lead" && ++leadRows === 3) cut.abort(new Error("died"));
      },
    },
    { queue: s.queue, children: s.children },
    place,
  ).then(
    () => assert.fail("the worker dies after the lead's third row"),
    () => undefined,
  );
  const again = childStores(base, 1);
  await runOnEndpoint(
    [...helpers(false), by("lead", { match: "new messages", calls: [done("All.")], answer: "All." })],
    SCRIPT,
    journalResume(rows, "child-ids"),
    { queue: again.queue, children: again.children },
    place,
  );
  assert.equal(from(again.stored(), "A", "done").length, 1, "A's done stored once");
  assert.equal(from(again.stored(), "B", "done").length, 1, "B's done stored once");
  // Each done came from the child's second turn, its Continue turn, in both workers.
  const lead = { scope: "child-ids", key: "lead", label: "lead" };
  const idOf = (name: string) => childMessage({ name, parent: lead, turn: 0, prompt: `Do ${name}.`, model: "claude/haiku" }, { event: "done" }, 2).id;
  assert.deepEqual(
    ["A", "B"].map((name) => from(again.stored(), name, "done")[0]?.id),
    ["A", "B"].map(idOf),
    "each done is keyed by the child's own turn",
  );
});
