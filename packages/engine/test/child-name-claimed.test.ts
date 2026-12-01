// The name the run gives an unlabeled agent() step is the step's in the run. When a child of the
// run already has it, the step fails before its first turn, as a step whose label a child has
// fails, and the two never share a name.
//
// The steps run on the fake programs with the run's endpoint open, with the run's queue and child
// lines on files of their own.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { WorkflowErrorCode } from "../src/errors.js";
import { by, callsOf, childStores, codeOf, done, rowsOf, start } from "./helpers/children.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const MODEL = "claude/haiku";
const base = mkdtempSync(join(tmpdir(), "sous-child-name-claimed-"));
after(() => rmSync(base, { recursive: true, force: true }));

it("an unlabeled agent() step whose run name a child already has fails before its turn, as a repeated label does", { timeout: 45_000 }, async () => {
  const s = childStores(base, 1);
  // The run's calls: the lead's turn is the first, the helper's the second, so the unlabeled step
  // after them is the run's third call, which the run names "agent 3".
  const rules = [
    by("lead", { match: "Start the helper", calls: [start("agent 3", "Help."), done("Started.")], answer: "Started." }),
    by("agent 3", { match: "Help", calls: [done("Helped.")], answer: "Helped." }),
    { match: "Look around", calls: [done("Looked.")], answer: "Looked." },
  ];
  const script = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
await lead.send('Start the helper.')
try { return await agent('Look around.', { model: '${MODEL}' }) } catch (error) { return 'caught: ' + error.code + ': ' + error.message }`);
  const { run, journal } = await runOnEndpoint(rules, script, {}, { queue: s.queue, children: s.children });
  assert.equal(codeOf(callsOf(rowsOf(journal, "lead")[0], "start")[0]), undefined, "the lead started the helper agent 3");
  assert.match(String(run.result), /^caught: .*"agent 3".*helper agent/, run.logs.join("\n"));
  assert.ok(String(run.result).startsWith(`caught: ${WorkflowErrorCode.SCRIPT_VALIDATION_ERROR}: `), "the step fails as a repeated label does");
  assert.equal(rowsOf(journal, "agent 3").length, 1, "only the helper's turn has the name");
});
