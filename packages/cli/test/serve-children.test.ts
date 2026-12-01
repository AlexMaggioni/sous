// What sous serve gives the run page of a lead and its helpers (scenario 11 of ACCEPTANCE.md): each
// helper's step names the session that started it, the engine's turn of that session, and the key
// of that turn's call among the page's steps, so the page shows the helper under it. The lead's own
// steps name no parent. The run is real, on the fake programs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { runPage } from "../src/serve/runs.js";
import { fakeWorld } from "./helpers/fake-world.js";

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
const working = { tool: "report", args: { status: "working" } };
const start = (name: string, prompt: string) => ({ tool: "start", args: { name, prompt } });
/** A rule for the turns of the session or helper with this label. */
const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });

/** The lead starts both helpers and waits; its turn after their messages reports done. Each helper reports done. */
const RULES = [
  by("lead", { match: "^Start one helper", calls: [start("fix-add", "Fix add in calc.js."), start("fix-subtract", "Fix subtract in calc.js."), working], answer: "Working." }),
  by("lead", { match: "new messages", calls: [done("Both fixed.")], answer: "Both fixed." }),
  by("fix-add", { calls: [done("Add fixed.")], answer: "Add fixed." }),
  by("fix-subtract", { calls: [done("Subtract fixed.")], answer: "Subtract fixed." }),
];

const HELPERS = `export const meta = { name: 'helpers', description: 'A lead and its helpers', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 2, model: 'haiku' } } })
return await lead.send("Start one helper named fix-add and one named fix-subtract.")`;

describe("sous serve's steps of a lead and its helpers", () => {
  it("gives each helper's step its parent session, turn and call, and the lead's steps none", async (t) => {
    const world = fakeWorld(t, { rules: RULES });
    world.workflow("helpers", HELPERS);
    const run = await world.sous("run", "helpers", "--wait", "--json");
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    const runId = listRecords(world.paths)[0]!.runId;
    const { steps } = runPage(world.paths, runId);
    const shown = JSON.stringify(steps);
    assert.deepEqual(
      steps.map((step) => step.label).sort(),
      ["fix-add", "fix-subtract", "lead", "lead"],
      shown,
    );
    // The lead's first call is the turn that started both helpers: its row of the journal.
    const turn = (readState(world.paths, runId)?.journal ?? []).filter((row) => row.call?.label === "lead").sort((a, b) => a.index - b.index)[0]?.index;
    assert.equal(typeof turn, "number", "the lead has a row");
    const leadCall = steps.find((step) => step.label === "lead" && step.call === 1)!;
    for (const step of steps) {
      const parent = step.label === "lead" ? undefined : { session: "lead", turn, key: leadCall.key };
      assert.deepEqual(step.parent, parent, `the parent of ${step.label}: ${shown}`);
    }
  });
});
