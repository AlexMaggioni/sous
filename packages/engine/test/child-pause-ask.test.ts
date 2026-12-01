// A run that pauses while a child asks the person ends no child and keeps the child's question
// (DESIGN "Children"; runs/inbox.ts): a stop leaves the question, so the paused run still asks and
// an answer given meanwhile counts on resume. Only a child that really ends has its question
// withdrawn.
//
// The steps run on the fake programs with the run's endpoint open, with the run's queue and child
// lines on files of their own.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import type { CheckpointCallContext } from "../src/checkpoint-call.js";
import { WorkflowError, WorkflowErrorCode } from "../src/errors.js";
import type { WorkflowAgentAttemptControl } from "../src/workflow.js";
import { by, childStores, start, working } from "./helpers/children.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const MODEL = "claude/haiku";
const base = mkdtempSync(join(tmpdir(), "sous-child-pause-ask-"));
after(() => rmSync(base, { recursive: true, force: true }));

it("a run that pauses while a child asks the person keeps the child's question, for a resume", { timeout: 45_000 }, async () => {
  const s = childStores(base, 1);
  const rules = [
    by("asker", { status: [{ status: "question", message: "Which file?" }, { status: "done", result: "Used calc.js." }] }),
    by("lead", { match: "Start asker", calls: [start("asker", "Fix the file."), working], run: "for i in $(seq 1 300); do [ -f never-there ] && break; sleep 0.1; done", answer: "Working." }),
  ];
  const script = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
return await lead.send('Start asker.')`);
  const attempts: WorkflowAgentAttemptControl[] = [];
  // The cancel a host sends for the lead's step once the child asks: the run pauses.
  const cancel = () =>
    attempts.find((attempt) => attempt.label === "lead")?.controller.abort(new WorkflowError("agent call cancelled by host", WorkflowErrorCode.AGENT_CANCELLED, { recoverable: true }));
  const contexts: CheckpointCallContext[] = [];
  const confirm = (_prompt: string, _options: unknown, context?: CheckpointCallContext) => {
    contexts.push(context!);
    setTimeout(cancel, 300);
    return new Promise<unknown>(() => {});
  };
  const outcome = await runOnEndpoint(rules, script, { confirm, onAgentAttempt: (attempt) => void attempts.push(attempt) }, { queue: s.queue, children: s.children }).then(
    () => undefined,
    (error: unknown) => error,
  );
  assert.ok(outcome instanceof WorkflowError && outcome.code === WorkflowErrorCode.PAUSE_REQUESTED, `the run pauses: ${String(outcome)}`);
  assert.deepEqual(s.ends(), [], "a paused run ends no child");
  assert.equal(contexts.length, 1, "the child asked the person");
  assert.equal(contexts[0]!.purpose?.step, "asker");
  assert.ok(contexts[0]!.purpose?.withdrawn, "the child's question carries the signal that withdraws it");
  assert.equal(contexts[0]!.purpose?.withdrawn?.aborted, false, "a paused run keeps the child's question");
});
