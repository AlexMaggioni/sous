// Scenario 7 of the engine protocol: a call whose turn ended silent is never shown as done. sous
// show, sous step and the run record give it the status silent. A step that then fails with
// NO_REPORT shows its last call failed with that code. A call that reported keeps done.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { runPage, stepDetail } from "../../src/serve/runs.js";
import { fakeWorld, type FakeRule } from "../helpers/fake-world.js";

const PROMPT = "Fix add in calc.js.";
const LOOKED = "I looked at calc.js.";
const DONE = { tool: "report", args: { status: "done", result: "Fixed." } };
const of = (label: string, rule: FakeRule): FakeRule => ({ system: `Task label: ${label}\\b`, ...rule });

const RULES: FakeRule[] = [
  of("nohook", { match: "with your status", calls: [DONE], answer: "Fixed.", hooks: false }),
  of("nohook", { calls: [], answer: LOOKED, hooks: false }),
  of("never", { calls: [], answer: LOOKED, hooks: false }),
  of("zero", { calls: [], answer: LOOKED, hooks: false }),
];

/** Three steps that each catch their error: one that reports after the status question, one that
 *  never reports, and one with maxRepairs: 0. */
const caught = (model: string) => `export const meta = { name: 'silent', description: 'Agents that do not report', place: 'none' }
const out = {}
for (const [label, extra] of [['nohook', {}], ['never', {}], ['zero', { maxRepairs: 0 }]]) {
  try { out[label] = await agent(${JSON.stringify(PROMPT)}, { label, model: '${model}', ...extra }) }
  catch (error) { out[label] = error.code }
}
return out`;

const uncaught = (model: string) => `export const meta = { name: 'loud', description: 'An agent that does not report', place: 'none' }
return await agent(${JSON.stringify(PROMPT)}, { label: 'never', model: '${model}' })`;

/** A step that reports after the status question, then one that never reports and fails the run. */
const thenLoud = (model: string) => `export const meta = { name: 'then', description: 'A step that reports late, then one that does not report', place: 'none' }
await agent(${JSON.stringify(PROMPT)}, { label: 'nohook', model: '${model}' })
return await agent(${JSON.stringify(PROMPT)}, { label: 'never', model: '${model}' })`;

interface ShownStep {
  label: string;
  status: string;
}

for (const [program, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-fake"],
] as const) {
  describe(`the status of a silent call on the fake ${program}`, () => {
    it("sous show, sous step and the run record give a silent call silent and a NO_REPORT call error", async (t) => {
      const world = fakeWorld(t, { rules: RULES });
      world.workflow("silent", caught(model));

      const run = await world.sous("run", "silent", "--wait", "--json");
      assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
      assert.deepEqual((JSON.parse(run.stdout) as { result?: unknown }).result, { nohook: "Fixed.", never: "NO_REPORT", zero: "NO_REPORT" });
      const runId = listRecords(world.paths)[0]!.runId;

      const show = await world.sous("show", runId, "--json");
      assert.equal(show.code, 0, show.stderr);
      const steps = (JSON.parse(show.stdout) as { steps: ShownStep[] }).steps;
      assert.deepEqual(
        steps.map((step) => [step.label, step.status]),
        [
          ["nohook", "silent"],
          ["nohook", "done"],
          ["never", "silent"],
          ["never", "error"],
          ["zero", "error"],
        ],
      );

      const record = readState(world.paths, runId)!;
      assert.deepEqual(
        record.agents.map((agent) => [agent.label, agent.status, agent.errorCode ?? null]),
        [
          ["nohook", "silent", null],
          ["nohook", "done", null],
          ["never", "silent", null],
          ["never", "error", "NO_REPORT"],
          ["zero", "error", "NO_REPORT"],
        ],
      );

      const text = await world.sous("show", runId);
      assert.equal(text.code, 0, text.stderr);
      const lines = text.stdout.split("\n").filter((line) => / (nohook|never|zero)\b/.test(line));
      assert.deepEqual(lines.map((line) => line.trim().split(/\s+/).slice(0, 2)), [
        ["silent", "nohook"],
        ["done", "nohook"],
        ["silent", "never"],
        ["error", "never"],
        ["error", "zero"],
      ]);

      const last = await world.sous("step", runId, "never");
      assert.equal(last.code, 0, last.stderr);
      assert.match(last.stdout.split("\n")[0]!, /call 2 of 2: error \(/);
      assert.match(last.stdout, /\nfailure: .*no report/);
      const first = await world.sous("step", runId, "never", "--call", "1", "--json");
      assert.equal(first.code, 0, first.stderr);
      assert.equal((JSON.parse(first.stdout) as { status: string }).status, "silent");
      const asked = await world.sous("step", runId, "nohook", "--call", "1");
      assert.match(asked.stdout.split("\n")[0]!, /call 1 of 2: silent \(/);
      const answered = await world.sous("step", runId, "nohook", "--json");
      assert.equal((JSON.parse(answered.stdout) as { status: string }).status, "done");
      const zero = await world.sous("step", runId, "zero", "--json");
      assert.equal((JSON.parse(zero.stdout) as { status: string }).status, "error");

      // The event log, which sous folds while a run is live.
      const log = await world.sous("log", runId, "--json");
      assert.equal(log.code, 0, log.stderr);
      const ends = (JSON.parse(log.stdout) as { events: Array<{ kind: string; step?: string; status?: string }> }).events.filter((event) => event.kind === "step-end");
      assert.deepEqual(ends.map((event) => [event.step, event.status]), [
        ["nohook", "silent"],
        ["nohook", "done"],
        ["never", "silent"],
        ["never", "error"],
        ["zero", "error"],
      ]);

      // The page sous serve opens.
      assert.deepEqual(runPage(world.paths, runId).steps.map((step) => [step.name, step.status]), [
        ["nohook", "silent"],
        ["nohook", "done"],
        ["never", "silent"],
        ["never", "failed"],
        ["zero", "failed"],
      ]);
      assert.equal(stepDetail(world.paths, runId, "never", 1).status, "silent");
      assert.equal(stepDetail(world.paths, runId, "never").status, "failed");
    });

    it("a NO_REPORT the script does not catch fails the run, and its calls still show silent and error", async (t) => {
      const world = fakeWorld(t, { rules: RULES });
      world.workflow("loud", uncaught(model));

      const run = await world.sous("run", "loud", "--wait", "--json");
      assert.notEqual(run.code, 0, run.stdout);
      const runId = listRecords(world.paths)[0]!.runId;
      assert.equal(readState(world.paths, runId)?.status, "failed");

      const show = await world.sous("show", runId, "--json");
      const steps = (JSON.parse(show.stdout) as { steps: ShownStep[] }).steps;
      assert.deepEqual(steps.map((step) => step.status), ["silent", "error"]);
      assert.deepEqual(readState(world.paths, runId)?.agents.map((agent) => [agent.status, agent.errorCode ?? null]), [["silent", null], ["error", "NO_REPORT"]]);
      const last = await world.sous("step", runId, "never", "--json");
      const view = JSON.parse(last.stdout) as { status: string; failure?: string };
      assert.equal(view.status, "error");
      assert.match(view.failure ?? "", /no report/);
    });

    it("a resume with a note for a step whose silent call was followed by a done one says the step already finished", async (t) => {
      const world = fakeWorld(t, { rules: RULES });
      world.workflow("then", thenLoud(model));

      const run = await world.sous("run", "then", "--wait", "--json");
      assert.notEqual(run.code, 0, run.stdout);
      const runId = listRecords(world.paths)[0]!.runId;
      assert.deepEqual(readState(world.paths, runId)?.agents.map((agent) => [agent.label, agent.status]), [
        ["nohook", "silent"],
        ["nohook", "done"],
        ["never", "silent"],
        ["never", "error"],
      ]);

      const resumed = await world.sous("resume", runId, "--note", "Look again.", "--step", "nohook", "--json");
      assert.equal(resumed.code, 0, `${resumed.stdout}\n${resumed.stderr}`);
      const notes = (JSON.parse(resumed.stdout) as { notes?: string[] }).notes ?? [];
      assert.ok(notes.some((note) => /"nohook" already finished/.test(note)), JSON.stringify(notes));
      await world.sous("wait", runId, "--json");
    });
  });
}
