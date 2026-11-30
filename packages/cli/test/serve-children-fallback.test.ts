// When no step of the parent session has the index of the turn a helper's line names, as when that
// turn ran again under another index, sous serve keys the helper's turns to the parent's latest call
// that started before the helper's first turn. Each turn of the helper keys the same call, also one
// that came after a later call of the parent. The run is real, on the fake programs; then its child
// lines name turns no step has.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { runPage } from "../src/serve/runs.js";
import { fakeWorld } from "./helpers/fake-world.js";

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
const working = { tool: "report", args: { status: "working" } };
const start = (name: string, prompt: string) => ({ tool: "start", args: { name, prompt } });
/** A rule for the turns of the session or helper with this label. */
const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });

/** The lead starts fix-add and fix-subtract, and fix-add starts check-add. fix-add reads check-add's result in a second turn. */
const RULES = [
  by("lead", { match: "^Start one helper", calls: [start("fix-add", "Fix add."), start("fix-subtract", "Fix subtract."), working], answer: "Working." }),
  by("lead", { match: "new messages", calls: [done("Both fixed.")], answer: "Both fixed." }),
  by("fix-add", { match: "^Fix add", calls: [start("check-add", "Check add."), working], answer: "Working." }),
  by("fix-add", { match: "new messages", calls: [done("Add fixed.")], answer: "Add fixed." }),
  by("check-add", { calls: [done("Checked.")], answer: "Checked." }),
  by("fix-subtract", { calls: [done("Subtract fixed.")], answer: "Subtract fixed." }),
];

const HELPERS = `export const meta = { name: 'helpers', description: 'A lead and its helpers', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 3, model: 'haiku', children: true } } })
return await lead.send("Start one helper named fix-add and one named fix-subtract.")`;

const MOVED = 1000;

describe("sous serve's parent call of a helper whose line names a turn no step has", () => {
  it("keys every turn of the helper to its parent's latest call before the helper's first turn", async (t) => {
    const world = fakeWorld(t, { rules: RULES });
    world.workflow("helpers", HELPERS);
    const run = await world.sous("run", "helpers", "--wait", "--json");
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    const runId = listRecords(world.paths)[0]!.runId;
    const file = join(world.paths.records, `${runId}.children.jsonl`);
    const entries = readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { kind: string; line?: { turn: number } });
    assert.ok(entries.some((entry) => entry.kind === "line"), "the run wrote its helpers' lines");
    const moved = entries.map((entry) => (entry.kind === "line" ? { ...entry, line: { ...entry.line!, turn: entry.line!.turn + MOVED } } : entry));
    writeFileSync(file, moved.map((entry) => `${JSON.stringify(entry)}\n`).join(""));

    const { steps } = runPage(world.paths, runId);
    const shown = JSON.stringify(steps.map((step) => [step.key, step.label, step.call, step.parent]));
    const keyOf = (label: string, call: number) => steps.find((step) => step.label === label && step.call === call)?.key;
    // The shape the test needs: fix-add's second turn starts after the lead's second call.
    const at = (label: string, call: number) => steps.findIndex((step) => step.label === label && step.call === call);
    assert.ok(at("lead", 2) >= 0 && at("fix-add", 2) > at("lead", 2), shown);
    const want: Record<string, string | undefined> = { "fix-add": keyOf("lead", 1), "fix-subtract": keyOf("lead", 1), "check-add": keyOf("fix-add", 1) };
    for (const step of steps) {
      if (step.label === "lead") assert.equal(step.parent, undefined, shown);
      else assert.equal(step.parent?.key, want[step.label], `the call that started ${step.label} call ${step.call}: ${shown}`);
    }
  });
});
