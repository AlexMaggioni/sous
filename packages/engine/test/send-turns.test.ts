// The turns of one send (scenario 11 of ACCEPTANCE.md). A session's send runs a turn, and another
// each time its agent reports working and a message wakes it. Each turn's start, and the step the
// run saves from it, says which send of its session it belongs to and its turn within that send, so
// the page draws a send's turns as one node, and names the call of the send's first turn. A second
// send starts a new count. A resumed run and a run replayed from its rows give the
// same numbers as a run nobody cut off. A replayed run starts no helper turn, since the helper's
// line has ended, so the resume test is the one that covers the helper's numbers.
//
// The steps run on the fake programs with the run's endpoint open. The run's queue and child lines
// are files of their own, and a resumed run opens new stores on the same files, as a new worker
// does.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { foldStep, type WorkflowAgentSnapshot } from "../src/display.js";
import type { RunAgentStartPayload } from "../src/run-events.js";
import type { JournalEntry } from "../src/workflow.js";
import { by, childStores, done, start, working } from "./helpers/children.js";
import { fakePlace } from "./helpers/fake-steps.js";
import { journalResume } from "./helpers/journal-resume.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const MODEL = "claude/haiku";
const base = mkdtempSync(join(tmpdir(), "sous-send-turns-"));
after(() => rmSync(base, { recursive: true, force: true }));
let files = 0;

/** A run's queue and child lines on files of their own, a way to open them again, and the fakes' place. */
const stores = () => {
  const n = ++files;
  return { first: childStores(base, n), again: () => childStores(base, n), place: fakePlace() };
};

/** The lead's first send starts a checker and waits for it; its second send runs one turn. */
const SCRIPT = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
await lead.send('Start the checker.')
return await lead.send('Sum up.')`);

const RULES = [
  by("checker", { calls: [done("Checked.")], answer: "Checked." }),
  by("lead", { match: "Start the checker", calls: [start("checker", "Check calc.js."), working], answer: "Working." }),
  by("lead", { match: "new messages", calls: [done("The checker is done.")], answer: "The checker is done." }),
  by("lead", { match: "Sum up", calls: [done("Summed up.")], answer: "Summed up." }),
  by("lead", { match: "Continue the task", calls: [done("Nobody came.")], answer: "Nobody came." }),
];

type Start = Omit<RunAgentStartPayload, "runId">;

/** The lead's turns, by what each was asked: two of its first send, which waits on the checker, and
 *  one of its second. Each names its send's first call by what that call was asked. */
const LEAD = [
  ["Start the checker", { send: 1, turn: 1 }, "Start the checker"],
  ["new messages", { send: 1, turn: 2 }, "Start the checker"],
  ["Sum up", { send: 2, turn: 1 }, "Sum up"],
];
/** The checker's one turn, which is its own send's first call. */
const CHECKER = ["Check calc.js", { send: 1, turn: 1 }, "Check calc.js"];

/** The steps a run saves from its starts, as the run's manager folds them. */
function saved(starts: Start[]): WorkflowAgentSnapshot[] {
  const steps: WorkflowAgentSnapshot[] = [];
  for (const event of starts) foldStep(steps, { type: "agentStart", ...event }, new Date(0).toISOString());
  return steps;
}

/** What a turn was asked, as the rule its prompt meets names it. */
const asked = (prompt = "") => ["Start the checker", "new messages", "Sum up", "Continue the task", "Check calc.js"].find((text) => prompt.includes(text)) ?? prompt;

/** Each saved step's label, what it was asked, where it sits in its send, and what its send's first
 *  call was asked, ordered by its session (the label) and its send and turn, not by call index,
 *  which follows timing. */
const numbers = (starts: Start[]) => {
  const steps = saved(starts);
  return steps
    .map((step) => ({
      label: step.label,
      asked: asked(step.prompt),
      at: step.inSend && { send: step.inSend.send, turn: step.inSend.turn },
      first: step.inSend && asked(steps.find((one) => one.callIndex === step.inSend!.first)?.prompt),
    }))
    .sort((a, b) => a.label.localeCompare(b.label) || (a.at?.send ?? 0) - (b.at?.send ?? 0) || (a.at?.turn ?? 0) - (b.at?.turn ?? 0));
};

/** The turns of the session with this label: what each was asked, its numbers, and what its send's
 *  first call was asked, by send and turn. */
const numbersOf = (starts: Start[], label: string) => numbers(starts).filter((step) => step.label === label).map((step) => [step.asked, step.at, step.first]);

/** A whole run on its own stores: its result, its rows and each call's start. */
async function wholeRun(runId: string) {
  const s = stores();
  const starts: Start[] = [];
  const whole = await runOnEndpoint(RULES, SCRIPT, { runId, onAgentStart: (event) => void starts.push(event) }, { queue: s.first.queue, children: s.first.children }, s.place);
  assert.equal(whole.run.result, "Summed up.", whole.run.logs.join("\n"));
  return { whole, starts, s };
}

describe("the turns of a send", () => {
  it("numbers each turn by its send and its turn within the send, and a second send starts a new count", { timeout: 60_000 }, async () => {
    const { starts } = await wholeRun("run-send-turns");
    assert.deepEqual(numbersOf(starts, "lead"), LEAD, JSON.stringify(numbers(starts)));
    assert.deepEqual(numbersOf(starts, "checker"), [CHECKER], "the helper's one turn is its first send's first turn");
  });

  it("a run replayed from its rows gives the same numbers", { timeout: 60_000 }, async () => {
    const runId = "run-send-turns-replay";
    const { whole, s } = await wholeRun(runId);
    const replayed: Start[] = [];
    const again = s.again();
    const run = await runOnEndpoint(RULES, SCRIPT, { ...journalResume(whole.journal, runId), onAgentStart: (event) => void replayed.push(event) }, { queue: again.queue, children: again.children }, s.place);
    assert.equal(run.run.result, "Summed up.", run.run.logs.join("\n"));
    assert.deepEqual(numbersOf(replayed, "lead"), LEAD, JSON.stringify(numbers(replayed)));
    // DESIGN "Children": a worker runs each child whose line has no end once, and the checker's has ended.
    assert.deepEqual(numbersOf(replayed, "checker"), [], "the replay starts no checker turn");
  });

  it("a run cut off after the send's first turn and resumed gives the same numbers", { timeout: 90_000 }, async () => {
    const runId = "run-send-turns-resume";
    const s = stores();
    const cut = new AbortController();
    const rows: JournalEntry[] = [];
    const onAgentJournal = (row: JournalEntry) => {
      rows.push(row);
      if (row.call?.label === "lead") cut.abort(new Error("the worker died here"));
    };
    const cutStarts: Start[] = [];
    await runOnEndpoint(RULES, SCRIPT, { runId, signal: cut.signal, onAgentJournal, onAgentStart: (event) => void cutStarts.push(event) }, { queue: s.first.queue, children: s.first.children }, s.place).then(
      () => assert.fail("the cut run ends"),
      () => undefined,
    );
    assert.ok(rows.some((row) => row.call?.label === "lead"), "the cut run journaled the lead's first turn");
    const resumedStarts: Start[] = [];
    const again = s.again();
    const resumed = await runOnEndpoint(RULES, SCRIPT, { ...journalResume(rows, runId), onAgentStart: (event) => void resumedStarts.push(event) }, { queue: again.queue, children: again.children }, s.place);
    assert.equal(resumed.run.result, "Summed up.", resumed.run.logs.join("\n"));
    assert.deepEqual(numbersOf(resumedStarts, "lead"), LEAD, JSON.stringify(numbers(resumedStarts)));
    // The checker's turn starts in the cut run, on the resume, or in both when the cut stopped it
    // before it ended. Each run starts it at most once, and each start has the uncut run's numbers.
    const cutChecker = numbersOf(cutStarts, "checker");
    const resumedChecker = numbersOf(resumedStarts, "checker");
    assert.ok(cutChecker.length <= 1 && resumedChecker.length <= 1, JSON.stringify({ cutChecker, resumedChecker }));
    assert.ok(cutChecker.length + resumedChecker.length >= 1, "the checker's turn starts in the cut run or on the resume");
    for (const helper of [...cutChecker, ...resumedChecker]) assert.deepEqual(helper, CHECKER, "the helper's turn keeps its numbers across the cut and the resume");
  });
});
