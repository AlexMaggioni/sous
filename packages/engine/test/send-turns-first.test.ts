// The numbers of a send stay the same when a run is replayed from its rows. Two agent() steps may
// share a label and start in an order that timing decides. Each is send 1 of its own session, and
// its send's first call is its own call index, which a replayed row keeps. So the page, which names
// a send by its first call, draws the same nodes for the run and its replay.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { foldStep, type WorkflowAgentSnapshot } from "../src/display.js";
import type { RunAgentStartPayload } from "../src/run-events.js";
import { by, childStores, done } from "./helpers/children.js";
import { fakePlace } from "./helpers/fake-steps.js";
import { journalResume } from "./helpers/journal-resume.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const MODEL = "claude/haiku";
const base = mkdtempSync(join(tmpdir(), "sous-send-first-"));
after(() => rmSync(base, { recursive: true, force: true }));

type Start = Omit<RunAgentStartPayload, "runId">;

/** Two branches at once, each a step and then a fix with the label 'fix'. Branch A's first step is
 *  slow, so Fix B starts before Fix A in a run nobody cut off. */
const SCRIPT = scriptOf(`const [a, b] = await Promise.all([
  (async () => { await agent('Scan A.', { label: 'scan', model: '${MODEL}' }); return agent('Fix A.', { label: 'fix', model: '${MODEL}' }) })(),
  (async () => { await agent('Wait B.', { label: 'wait', model: '${MODEL}' }); return agent('Fix B.', { label: 'fix', model: '${MODEL}' }) })(),
])
return a + ' ' + b`);

const RULES = [
  by("wait", { calls: [done("Waited.")], answer: "Waited." }),
  by("scan", { delayMs: 1500, calls: [done("Scanned.")], answer: "Scanned." }),
  by("fix", { match: "Fix A", calls: [done("A fixed.")], answer: "A fixed." }),
  by("fix", { match: "Fix B", calls: [done("B fixed.")], answer: "B fixed." }),
];

/** The steps a run saves from its starts, as the run's manager folds them. */
function saved(starts: Start[]): WorkflowAgentSnapshot[] {
  const steps: WorkflowAgentSnapshot[] = [];
  for (const event of starts) foldStep(steps, { type: "agentStart", ...event }, new Date(0).toISOString());
  return steps;
}

/** Each saved step's prompt and inSend, by prompt. */
const byPrompt = (starts: Start[]) =>
  saved(starts)
    .map((step) => [step.prompt, step.inSend] as const)
    .sort(([a], [b]) => String(a).localeCompare(String(b)));

it("a run replayed from its rows gives each step the same inSend, its first call included, and each fix is send 1 of its own", { timeout: 120_000 }, async () => {
  const stores = childStores(base, 1);
  const place = fakePlace();
  const starts: Start[] = [];
  const whole = await runOnEndpoint(RULES, SCRIPT, { runId: "run-send-first", onAgentStart: (event) => void starts.push(event) }, { queue: stores.queue, children: stores.children }, place);
  assert.equal(whole.run.result, "A fixed. B fixed.", whole.run.logs.join("\n"));
  const uncut = saved(starts);
  const shown = JSON.stringify(uncut.map((step) => [step.callIndex, step.prompt, step.inSend]));
  for (const prompt of ["Fix A.", "Fix B."]) {
    const fix = uncut.find((step) => step.prompt?.startsWith(prompt));
    assert.deepEqual(fix?.inSend, { send: 1, turn: 1, first: fix?.callIndex }, `${prompt} is send 1 of its own session: ${shown}`);
  }

  const again = childStores(base, 1);
  const replayed: Start[] = [];
  const run = await runOnEndpoint(RULES, SCRIPT, { ...journalResume(whole.journal, "run-send-first"), onAgentStart: (event) => void replayed.push(event) }, { queue: again.queue, children: again.children }, place);
  assert.equal(run.run.result, "A fixed. B fixed.", run.run.logs.join("\n"));
  assert.deepEqual(byPrompt(replayed), byPrompt(starts), "the replay gives each step the numbers of the run nobody cut off");
});
