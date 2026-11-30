// The turns of one send, as the run saves them and sous serve gives them (scenario 11 of
// ACCEPTANCE.md): the lead's first send starts a helper, reports working, and reports done on the
// turn the helper's message wakes. Each saved step and each step of the run page names its send of
// the session, its turn within that send, and the call of the send's first turn, so the page draws
// the send as one node. The lead's second send starts a new count. The run is real, on the fake
// programs.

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

const RULES = [
  by("lead", { match: "^Start the checker", calls: [start("checker", "Check calc.js."), working], answer: "Working." }),
  by("lead", { match: "new messages", calls: [done("The checker is done.")], answer: "The checker is done." }),
  by("lead", { match: "^Sum up", calls: [done("Summed up.")], answer: "Summed up." }),
  by("checker", { calls: [done("Checked.")], answer: "Checked." }),
];

const SENDS = `export const meta = { name: 'sends', description: 'A lead with two sends', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 1, model: 'haiku' } } })
await lead.send("Start the checker.")
return await lead.send("Sum up.")`;

/** The numbers the lead's three turns and the checker's one turn carry, in call order, with the
 *  send's first call named by what that call was asked. */
const EXPECTED = {
  lead: [
    { send: 1, turn: 1, first: "Start the checker." },
    { send: 1, turn: 2, first: "Start the checker." },
    { send: 2, turn: 1, first: "Sum up." },
  ],
  checker: [{ send: 1, turn: 1, first: "Check calc.js." }],
};

/** What a call was asked, by the text of the script or the start that asked it. */
const asked = (prompt: string | undefined) => ["Start the checker.", "Sum up.", "Check calc.js."].find((text) => prompt?.startsWith(text)) ?? prompt;

describe("the turns of a send in the saved run and on sous serve", () => {
  it("saves each turn's send and turn within it, and the route gives them", async (t) => {
    const world = fakeWorld(t, { rules: RULES });
    world.workflow("sends", SENDS);
    const run = await world.sous("run", "sends", "--wait", "--json");
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    const runId = listRecords(world.paths)[0]!.runId;

    const saved = [...(readState(world.paths, runId)?.agents ?? [])].sort((a, b) => (a.callIndex ?? 0) - (b.callIndex ?? 0));
    /** A step's numbers, with its send's first call named by what it was asked. */
    const named = (inSend: { send: number; turn: number; first: number } | undefined) =>
      inSend && { send: inSend.send, turn: inSend.turn, first: asked(saved.find((step) => step.callIndex === inSend.first)?.prompt) };
    for (const [label, numbers] of Object.entries(EXPECTED)) {
      assert.deepEqual(
        saved.filter((step) => step.label === label).map((step) => named(step.inSend)),
        numbers,
        `the saved steps of ${label}: ${JSON.stringify(saved.map((step) => [step.label, step.callIndex, step.inSend]))}`,
      );
    }

    const { steps } = runPage(world.paths, runId);
    for (const [label, numbers] of Object.entries(EXPECTED)) {
      assert.deepEqual(
        steps.filter((step) => step.label === label).sort((a, b) => a.call - b.call).map((step) => named(step.inSend)),
        numbers,
        `the page's steps of ${label}: ${JSON.stringify(steps.map((step) => [step.label, step.call, step.inSend]))}`,
      );
    }
  });
});
