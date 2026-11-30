// A replayed row keeps its index (DESIGN "Resume and replay"). A resumed worker writes each
// replayed row of the run's own journal once, at the index it was recorded under. A live call that
// takes a failed row of the run keeps that row's index, and any other live call takes an index past
// the highest recorded one, so a live call never takes a replayed row's index. Indexes follow
// timing even in a run nobody cut off, so two runs are compared by session and turn, through
// journalByTurn.
//
// The lead starts A and B. A answers working after 1.5 s and B at once, and both report done on
// their next turn. The lead's turn on B's done starts D, which holds until the resume. The worker
// dies after the lead's third row, its turn on A's done. The resumed worker replays the children's
// rows in another order than they were recorded, since a replay waits for no program.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { journalByTurn } from "../src/testing.js";
import { continueRows, newRows, type SavedRunRows } from "../src/run-rows.js";
import type { JournalEntry } from "../src/workflow.js";
import type { WorkflowCallRecord } from "../src/workflow-result.js";
import { by, childStores, done, linesOf, start, working } from "./helpers/children.js";
import { fakePlace, type FakeLine, type FakePlace } from "./helpers/fake-steps.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const base = mkdtempSync(join(tmpdir(), "sous-replay-index-"));
after(() => rmSync(base, { recursive: true, force: true }));

const SCRIPT = scriptOf(`const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: true } })
return await lead.send('Start the helpers.')`);

type D = "held" | "slow" | "quick";
const helpers = (d: D) => [
  by("A", { match: "Continue the task", calls: [done("A.")], answer: "A." }),
  by("A", { match: "Do A", delayMs: 1500, calls: [working], answer: "Working." }),
  by("B", { match: "Continue the task", calls: [done("B.")], answer: "B." }),
  by("B", { match: "Do B", calls: [working], answer: "Working." }),
  by("D", { ...(d === "held" ? { hold: "never-opens" } : d === "slow" ? { delayMs: 3000 } : {}), calls: [done("D.")], answer: "D." }),
];
const leadStarts = [
  by("lead", { match: "Start the helpers", calls: [start("A", "Do A."), start("B", "Do B."), working], answer: "Working." }),
  by("lead", { match: "new messages", times: 1, calls: [start("D", "Do D."), working], answer: "Working." }),
];
const leadEnds = by("lead", { match: "new messages", calls: [done("All.")], answer: "All." });
/** The first worker's rules: the lead's turns after D's start report working. */
const FIRST = [...helpers("held"), ...leadStarts, by("lead", { match: "new messages", calls: [working], answer: "Working." })];
/** A resumed worker's rules: the lead's next turn ends the run. */
const resumed = (d: D) => [...helpers(d), leadEnds];

/** What one worker of a run did: the rows it journaled, its call rows, the rows the run saved
 *  after it, the turns its programs ran, and the run's result or error. */
interface Worker {
  journal: JournalEntry[];
  calls: WorkflowCallRecord[];
  saved: SavedRunRows;
  lines: FakeLine[];
  result?: unknown;
  error?: unknown;
}

type Seen = Pick<Worker, "journal" | "calls">;

/**
 * One worker of the run `runId`, on the run's own files numbered `n`. It resumes from `saved`
 * when given, and dies when `cut` says so after a journal or call row.
 */
async function worker(
  runId: string,
  n: number,
  rules: object[],
  place: FakePlace,
  saved: SavedRunRows | undefined,
  cut: (seen: Seen) => boolean = () => false,
): Promise<Worker> {
  const s = childStores(base, n);
  const before = place.lines().length;
  const started = saved ? continueRows(runId, saved) : { rows: newRows(runId), resume: undefined };
  const signal = new AbortController();
  const seen: Seen = { journal: [], calls: [] };
  const check = () => {
    if (!signal.signal.aborted && cut(seen)) signal.abort(new Error("died"));
  };
  const ran = await runOnEndpoint(
    rules,
    SCRIPT,
    {
      runId,
      signal: signal.signal,
      ...(started.resume ? { resume: { rows: started.resume } } : {}),
      onAgentJournal: (row) => {
        started.rows.journal(row);
        seen.journal.push(row);
        check();
      },
      onCallRecord: (record) => {
        started.rows.call(record, undefined);
        seen.calls.push(record);
        check();
      },
    },
    { queue: s.queue, children: s.children },
    place,
  ).then((out) => ({ result: out.run.result }), (error: unknown) => ({ error }));
  return { ...seen, ...ran, lines: place.lines().slice(before), saved: started.rows.saved(signal.signal.aborted ? "paused" : "completed") };
}

/** The worker dies after the lead's third row. */
const afterLeadThird = (seen: Seen) => seen.journal.filter((row) => row.call?.label === "lead").length === 3;

let numbered = 0;
/** A run cut after the lead's third row and resumed once, to its end. */
async function cutAndResumed(runId: string) {
  const n = ++numbered;
  const place = fakePlace();
  const first = await worker(runId, n, FIRST, place, undefined, afterLeadThird);
  const second = await worker(runId, n, resumed("quick"), place, first.saved);
  return { first, second };
}

const labelOf = (row: JournalEntry) => row.session?.key ?? row.call?.label ?? "";
/** A row's work, apart from its index and parent: its session, call hash, result, tool calls and deliveries. */
const workOf = (row: JournalEntry, runId: string) => {
  const [entry] = Object.values(journalByTurn([{ ...row, index: 0 }], runId));
  return JSON.stringify([labelOf(row), entry?.hash, entry?.result, entry?.toolCalls, entry?.deliveries]);
};

it("a resumed run whose children replay in another order journals each row once", { timeout: 90_000 }, async () => {
  const runId = "replay-once";
  const { first, second } = await cutAndResumed(runId);
  const before = new Set(first.journal.map((row) => workOf(row, runId)));
  const again = second.journal.filter((row) => before.has(workOf(row, runId)));
  assert.deepEqual(
    again.map((row) => `${row.index}:${labelOf(row)}`),
    [],
    "the resumed worker journals no turn the first worker journaled",
  );
});

it("a live call after a resume never takes a replayed row's index", { timeout: 90_000 }, async () => {
  const { first, second } = await cutAndResumed("replay-live");
  const journaled = new Set(first.journal.map((row) => row.index));
  const recorded = new Set(first.calls.map((row) => row.index));
  const highest = Math.max(...recorded);
  const live = second.calls.filter((row) => row.origin !== "journal-replay");
  assert.ok(live.length > 0, "the resumed worker runs D and the lead's last turn live");
  assert.deepEqual(
    live.filter((row) => journaled.has(row.index)).map((row) => `${row.index}:${row.label}`),
    [],
    "no live call takes the index of a row the first worker journaled",
  );
  assert.deepEqual(
    live.filter((row) => !recorded.has(row.index) && row.index <= highest).map((row) => `${row.index}:${row.label}`),
    [],
    `a call with no recorded row takes an index past ${highest}`,
  );
});

it("a second resume of that run replays every row the first resume replayed", { timeout: 90_000 }, async () => {
  const runId = "replay-twice";
  const n = ++numbered;
  const place = fakePlace();
  const first = await worker(runId, n, FIRST, place, undefined, afterLeadThird);
  // The resumed worker dies again once it replayed as many rows as the first worker journaled.
  // D holds again, so the lead's last turn never comes before the cut.
  const second = await worker(runId, n, [...helpers("held"), leadEnds], place, first.saved, (seen) =>
    seen.calls.filter((row) => row.origin === "journal-replay").length >= first.journal.length);
  const third = await worker(runId, n, resumed("quick"), place, second.saved);
  const replays = (calls: WorkflowCallRecord[]) => {
    const count: Record<string, number> = {};
    for (const row of calls) if (row.origin === "journal-replay") count[row.label ?? ""] = (count[row.label ?? ""] ?? 0) + 1;
    return count;
  };
  assert.equal(second.calls.filter((row) => row.origin === "journal-replay").length, first.journal.length, "the second worker replayed each row the first journaled");
  const want = replays(second.calls);
  const got = replays(third.calls);
  assert.deepEqual(
    Object.fromEntries(Object.keys(want).map((label) => [label, got[label] ?? 0])),
    want,
    "each step replays as many rows in the third worker as in the second",
  );
  const programTurns = (label: string) => linesOf(third.lines, label).length;
  const liveCalls = (label: string) => third.calls.filter((row) => row.label === label && row.origin !== "journal-replay").length;
  assert.deepEqual(
    Object.fromEntries(["lead", "A", "B", "D"].map((label) => [label, programTurns(label)])),
    Object.fromEntries(["lead", "A", "B", "D"].map((label) => [label, liveCalls(label)])),
    "a program runs only for the third worker's live calls, never for a replayed row",
  );
  assert.equal(programTurns("A") + programTurns("B"), 0, "A's and B's rows all replay");
  assert.equal(third.result, "All.");
});

it("the journal of the cut and resumed run equals the uncut run's, by session and turn", { timeout: 90_000 }, async () => {
  const runId = "replay-cut";
  const { second } = await cutAndResumed(runId);
  // D answers after 3 s, so the lead's turns take A's done before D's, as in the cut run.
  const whole = await worker("replay-whole", ++numbered, [
    ...helpers("slow"),
    ...leadStarts,
    by("lead", { match: "new messages", times: 1, calls: [working], answer: "Working." }),
    leadEnds,
  ], fakePlace(), undefined);
  assert.equal(whole.result, "All.", `the uncut run ends on the lead's done: ${String(whole.error)}`);
  assert.equal(second.result, "All.", `the resumed run ends on the lead's done: ${String(second.error)}`);
  const turns = journalByTurn(whole.saved.journal ?? [], "replay-whole");
  for (const label of ["lead", "A", "B", "D"]) {
    assert.ok(Object.keys(turns).some((key) => new RegExp(`\\b${label} #\\d+$`).test(key)), `the uncut run journaled turns of ${label}: ${Object.keys(turns).join(", ")}`);
  }
  assert.deepEqual(journalByTurn(second.saved.journal ?? [], runId), turns);
});
