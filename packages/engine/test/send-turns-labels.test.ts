// The sends of steps that share a label. The page draws a send's turns as one node, found by the
// step's scope and the call index of the send's first turn. Two agent() steps may have one label,
// and each is send 1 of its own session, so their first calls tell them apart, and a later turn of
// one never lands on the other's node.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { foldStep, type WorkflowAgentSnapshot } from "../src/display.js";
import type { RunAgentStartPayload } from "../src/run-events.js";
import { by, childStores, done, start, working } from "./helpers/children.js";
import { fakePlace } from "./helpers/fake-steps.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const MODEL = "claude/haiku";
const base = mkdtempSync(join(tmpdir(), "sous-send-labels-"));
after(() => rmSync(base, { recursive: true, force: true }));
let files = 0;

type Start = Omit<RunAgentStartPayload, "runId">;

/** The steps a run saves from its starts, as the run's manager folds them. */
function saved(starts: Start[]): WorkflowAgentSnapshot[] {
  const steps: WorkflowAgentSnapshot[] = [];
  for (const event of starts) foldStep(steps, { type: "agentStart", ...event }, new Date(0).toISOString());
  return steps;
}

/** A run of the script on the fakes, with its starts. */
async function run(runId: string, script: string, rules: Parameters<typeof runOnEndpoint>[0], expected: string) {
  const stores = childStores(base, ++files);
  const starts: Start[] = [];
  const done = await runOnEndpoint(rules, scriptOf(script), { runId, onAgentStart: (event) => void starts.push(event) }, { queue: stores.queue, children: stores.children }, fakePlace());
  assert.equal(done.run.result, expected, done.run.logs.join("\n"));
  return saved(starts).filter((step) => step.label === "review");
}

it("two agent() steps with one label, run at once, are each send 1 with its own first call, and the later turn names its own send's first call", { timeout: 90_000 }, async () => {
  const steps = await run(
    "run-same-label",
    `const [a, b] = await Promise.all([
  agent('Review A.', { label: 'review', model: '${MODEL}', can: { start: true } }),
  agent('Review B.', { label: 'review', model: '${MODEL}' }),
])
return a + ' ' + b`,
    [
      by("checker", { calls: [done("Checked.")], answer: "Checked." }),
      by("review", { match: "Review A", calls: [start("checker", "Check A."), working], answer: "Working." }),
      by("review", { match: "Review B", calls: [done("B ok.")], answer: "B ok." }),
      by("review", { match: "new messages|Continue the task", calls: [done("A ok.")], answer: "A ok." }),
    ],
    "A ok. B ok.",
  );
  const shown = JSON.stringify(steps.map((step) => [step.callIndex, step.prompt?.slice(0, 20), step.inSend]));
  assert.equal(steps.length, 3, shown);
  const a = steps.find((step) => step.prompt?.startsWith("Review A."));
  const b = steps.find((step) => step.prompt?.startsWith("Review B."));
  const later = steps.find((step) => step !== a && step !== b);
  assert.deepEqual(a?.inSend, { send: 1, turn: 1, first: a?.callIndex }, `A is send 1 of its own session, first at its own call: ${shown}`);
  assert.deepEqual(b?.inSend, { send: 1, turn: 1, first: b?.callIndex }, `B is send 1 of its own session, first at its own call: ${shown}`);
  assert.notEqual(a?.inSend?.first, b?.inSend?.first, `each step is a send of its own: ${shown}`);
  assert.deepEqual(later?.inSend, { send: 1, turn: 2, first: a?.callIndex }, `A's later turn is in A's send: ${shown}`);
});

it("two agent() steps with one label, one after the other, are each send 1 with its own first call", { timeout: 60_000 }, async () => {
  const steps = await run(
    "run-same-label-seq",
    `const a = await agent('Review A.', { label: 'review', model: '${MODEL}' })
const b = await agent('Review B.', { label: 'review', model: '${MODEL}' })
return a + ' ' + b`,
    [
      by("review", { match: "Review A", calls: [done("A ok.")], answer: "A ok." }),
      by("review", { match: "Review B", calls: [done("B ok.")], answer: "B ok." }),
    ],
    "A ok. B ok.",
  );
  const numbers = steps.map((step) => [step.prompt, step.inSend]);
  const [a, b] = steps;
  assert.notEqual(a?.callIndex, b?.callIndex);
  assert.deepEqual(numbers, [
    ["Review A.", { send: 1, turn: 1, first: a?.callIndex }],
    ["Review B.", { send: 1, turn: 1, first: b?.callIndex }],
  ]);
});
