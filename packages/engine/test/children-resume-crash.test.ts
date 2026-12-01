// A child's question when the worker dies while it waits (DESIGN "Resume and replay"). A dead
// worker writes nothing more: the run keeps the rows it had and the question it saved when it
// asked, and the next worker settles them as the manager does for a dead run (settleDeadSteps).
// The question then keeps its index, so the answer given meanwhile, keyed by the run, the call
// index and the hash as the inbox keys it, counts once the child relaunches. children-resume.test.ts
// has the same question when the host pauses the run.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import type { CheckpointCallContext } from "../src/checkpoint-call.js";
import { settleDeadSteps } from "../src/continuation-candidates.js";
import { continueRows } from "../src/run-rows.js";
import type { JournalEntry } from "../src/workflow.js";
import type { WorkflowCallRecord } from "../src/workflow-result.js";
import { by, childStores, done, from, linesOf, start, working } from "./helpers/children.js";
import { fakePlace } from "./helpers/fake-steps.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const base = mkdtempSync(join(tmpdir(), "sous-children-crash-"));
after(() => rmSync(base, { recursive: true, force: true }));

const SCRIPT = scriptOf(`const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: true } })
return await lead.send('Start asker.')`);

/** The bytes of a file now, so a test can put them back as a dead process left them. */
const kept = (file: string) => {
  const bytes = existsSync(file) ? readFileSync(file) : undefined;
  return () => (bytes === undefined ? rmSync(file, { force: true }) : writeFileSync(file, bytes));
};

it("an answer given while a dead worker's child waited on it counts after the resume", { timeout: 60_000 }, async () => {
  const runId = "run-children-crash-ask";
  const first = childStores(base, 1);
  const place = fakePlace();
  const cut = new AbortController();
  const rows: JournalEntry[] = [];
  const calls: WorkflowCallRecord[] = [];
  const asked: CheckpointCallContext[] = [];
  // What the worker had saved when it died: its rows, the question, and its queue and child lines.
  let left: { journal: JournalEntry[]; calls: WorkflowCallRecord[]; files: (() => void)[] } | undefined;
  const confirm = (_prompt: string, _options: unknown, context?: CheckpointCallContext) => {
    asked.push(context!);
    left ??= { journal: [...rows], calls: [...calls], files: [kept(join(base, "messages-1.jsonl")), kept(first.file)] };
    setTimeout(() => cut.abort(new Error("the worker died here")), 50);
    return new Promise<unknown>(() => {});
  };
  await runOnEndpoint(
    [
      by("asker", { status: [{ status: "question", message: "Which file?" }, { status: "done", result: "Used calc.js." }] }),
      by("lead", { match: "Start asker", calls: [start("asker", "Fix the file."), working], run: "for i in $(seq 1 300); do [ -f never-there ] && break; sleep 0.1; done", answer: "Working." }),
    ],
    SCRIPT,
    {
      runId,
      confirm,
      signal: cut.signal,
      onAgentJournal: (row) => void rows.push(row),
      onCallRecord: (record) => void calls.push(record),
    },
    { queue: first.queue, children: first.children },
    place,
  ).catch(() => undefined);
  assert.equal(asked.length, 1, "asker asked the person");
  const question = asked[0]!;
  assert.ok(left);
  for (const put of left.files) put();
  assert.equal(left.calls.some((row) => row.scope === question.scope && row.index === question.callIndex), false, "the question had no call row when the worker died");

  // The next worker settles what the dead one left, as the manager does before it resumes the run.
  const saved = { runId, journal: left.journal, calls: left.calls, asking: [{ scope: question.scope, callIndex: question.callIndex, hash: question.hash, ...(question.path ? { path: question.path } : {}) }] };
  const settled = settleDeadSteps(saved as never, new Date().toISOString());
  assert.equal(settled.asking, undefined, "the saved question goes once it has a row");

  const again = childStores(base, 1);
  const reasked: CheckpointCallContext[] = [];
  const answer = async (_prompt: string, _options: unknown, context?: CheckpointCallContext) => {
    reasked.push(context!);
    place.gate("answered");
    return context?.scope === question.scope && context.callIndex === question.callIndex && context.hash === question.hash ? "Use calc.js." : "Asked again.";
  };
  const resumed = await runOnEndpoint(
    [
      by("asker", { match: "Continue the task", calls: [done("Used calc.js.")], answer: "Used calc.js." }),
      by("asker", { status: [{ status: "question", message: "Which file?" }] }),
      by("lead", { match: "Start asker", calls: [start("asker", "Fix the file."), working], run: "for i in $(seq 1 150); do [ -f ../answered ] && break; sleep 0.1; done", answer: "Working." }),
      by("lead", { match: "new messages|Continue the task", calls: [done("Fixed.")], answer: "Fixed." }),
    ],
    SCRIPT,
    { runId, resume: { rows: continueRows(runId, { journal: left.journal, calls: settled.calls ?? left.calls }).resume }, confirm: answer },
    { queue: again.queue, children: again.children },
    place,
  );
  assert.deepEqual(
    reasked.map((context) => [context.scope, context.callIndex, context.hash]),
    [[question.scope, question.callIndex, question.hash]],
    "the relaunched child asked the same question once, under the index it had",
  );
  assert.equal(resumed.run.result, "Fixed.", resumed.run.logs.join("\n"));
  assert.equal(from(again.stored(), "asker", "done").length, 1, "the child went on with the answer and reported done");
  assert.deepEqual(
    linesOf(resumed.lines, "asker").map((line) => line.prompt),
    ["Continue the task."],
    "the child's question turn replays from its row, and its next turn goes on after the answer",
  );
});
