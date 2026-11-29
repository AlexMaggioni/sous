// What sous serve gives a step's panel of the messages its turn read: each delivery its journal row
// lists, in order, with its sender, the person or another agent's session by its label and the
// subagent that made the say, and whom each say call named. The granted say runs on the fake
// programs (scenario 14 of ACCEPTANCE.md). The person's message and a subagent's say come from a
// planted row. A child's message cannot be written before stage 5, so the view's tests cover it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords, type HomePaths } from "@sous-run/engine";
import { PERSON, createRun, plantState, readState, testHome, type PersistedRunState } from "@sous-run/engine/testing";
import { stepDetail } from "../src/serve/runs.js";
import { fakeWorld, type FakeRule } from "./helpers/fake-world.js";

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });

const RULES: FakeRule[] = [
  { match: "^Read the code", calls: [done("Read.")], answer: "Read." },
  { match: "^Plan the fix", calls: [{ tool: "say", args: { to: ["reviewer"], text: "The fix needs a test." } }, done("Planned.")], answer: "Planned." },
  { match: "^Review the plan", calls: [{ tool: "say", args: { to: ["lead"], text: "Looks good." } }, done("Reviewed.")], answer: "Reviewed." },
];

/** Reviewer first, then lead, whose can.say names reviewer, then reviewer's next turn. */
const PAIR = `export const meta = { name: 'pair', description: 'A granted say', place: 'none' }
const reviewer = session({ label: 'reviewer', model: 'claude/haiku' })
const lead = session({ label: 'lead', model: 'claude/haiku', can: { say: [reviewer] } })
await reviewer.send('Read the code of add.')
await lead.send('Plan the fix of add.')
return await reviewer.send('Review the plan.')`;

const ONE = `export const meta = { name: 'one', description: 'one step', place: 'none' }
return await agent('go', { label: 'impl' })`;

type Row = NonNullable<PersistedRunState["journal"]>[number];
const at = new Date().toISOString();

/** A run's saved state with these steps and rows, as the worker leaves it once the run ended. */
function plant(paths: HomePaths, runId: string, more: Partial<PersistedRunState> = {}): void {
  plantState(paths, { runId, workflowName: "one", script: ONE, status: "completed", result: "ok", phases: [], agents: [], logs: [], startedAt: at, updatedAt: at, completedAt: at, ...more });
}

describe("sous serve's deliveries", () => {
  it("gives a step's panel each delivery of its row with its sender's label", async (t) => {
    const world = fakeWorld(t, { rules: RULES });
    world.workflow("pair", PAIR);
    const run = await world.sous("run", "pair", "--wait", "--json");
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    const runId = listRecords(world.paths)[0]!.runId;
    const journal = readState(world.paths, runId)!.journal!;
    const said = journal.find((row) => row.call?.label === "lead")?.toolCalls?.find((call) => call.tool === "say");
    const id = said?.message?.id;
    assert.ok(id, `the lead's say names its message: ${JSON.stringify(said)}`);

    assert.equal(stepDetail(world.paths, runId, "reviewer", 1).deliveries, undefined);
    assert.deepEqual(stepDetail(world.paths, runId, "reviewer", 2).deliveries, [{ id, from: { kind: "agent", session: "lead" }, text: "The fix needs a test." }]);
    const lead = stepDetail(world.paths, runId, "lead").sousCalls?.find((call) => call.tool === "say");
    assert.deepEqual([lead?.accepted, lead?.to], [true, ["reviewer"]]);
    const back = stepDetail(world.paths, runId, "reviewer", 2).sousCalls?.find((call) => call.tool === "say");
    assert.deepEqual([back?.accepted, back?.code, back?.to], [false, "outside_grant", ["lead"]]);
  });

  it("gives the person's message and a subagent's say with their senders, and a say's recipients each once", () => {
    const { paths, projectDir } = testHome({ one: ONE });
    const runId = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} }).runId;
    const lead = { scope: runId, key: "lead", label: "lead" };
    const say = (to: unknown) => ({ tool: "say", args: { to, text: "Hi." }, session: lead, turn: 0, reply: { accepted: true as const, text: "Sent." } });
    const row: Row = {
      index: 0,
      hash: "h0",
      result: "ok",
      kind: "agent",
      deliveries: [
        { id: "m-1", from: { kind: "person" }, text: "Use the v2 API.", order: 2 },
        { id: "m-2", from: { kind: "agent", session: lead, subagent: "task-7" }, text: "The tests are in test/parser.", order: 0 },
      ],
      toolCalls: [say(["reviewer", "tester", "reviewer"]), say("all")],
    };
    plant(paths, runId, { agents: [{ id: 0, label: "impl", prompt: "go", status: "done", callIndex: 0, scope: runId, startedAt: at, endedAt: at }], journal: [row] });
    const detail = stepDetail(paths, runId, "impl");
    assert.deepEqual(detail.deliveries, [
      { id: "m-1", from: { kind: "person" }, text: "Use the v2 API." },
      { id: "m-2", from: { kind: "agent", session: "lead", subagent: "task-7" }, text: "The tests are in test/parser." },
    ]);
    assert.deepEqual(
      detail.sousCalls?.map((call) => call.to),
      [["reviewer", "tester"], "all"],
    );
  });
});
