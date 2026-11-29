import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HomePaths } from "@sous-run/engine";
import { PERSON, createRun, plantState, testHome, updateRecord, type PersistedRunState } from "@sous-run/engine/testing";
import type { LiveEvent } from "@sous-run/view";
import { LiveFeed } from "../src/serve/live.js";
import { runPage, stepDetail } from "../src/serve/runs.js";
import { waitFor } from "./sous.js";

// What sous serve gives the page of the protocol's records: the child runs a run's steps started,
// the link back from a child, each step's recovery counts and each step call's sous calls.

const ONE = `export const meta = { name: 'one', description: 'one step', place: 'none' }
return await agent('go', { label: 'impl' })`;

type Row = NonNullable<PersistedRunState["journal"]>[number];
type Made = NonNullable<Row["toolCalls"]>[number];

const at = new Date().toISOString();
const lead = (scope: string) => ({ scope, key: "lead", label: "lead" });

/** A run's saved state with these steps and rows, as the worker leaves it once the run ended. */
function plant(paths: HomePaths, runId: string, more: Partial<PersistedRunState> = {}): void {
  plantState(paths, { runId, workflowName: "one", script: ONE, status: "completed", result: "ok", phases: [], agents: [], logs: [], startedAt: at, updatedAt: at, completedAt: at, ...more });
}

const step = (id: number, label: string, callIndex: number, scope?: string) => ({ id, label, prompt: `do ${label}`, status: "done" as const, callIndex, ...(scope ? { scope } : {}), startedAt: at, endedAt: at });
const row = (index: number, more: Partial<Row> = {}): Row => ({ index, hash: `h${index}`, result: "ok", kind: "agent", ...more });
const made = (scope: string, turn: number, tool: string, accepted: boolean, more: Partial<Made> = {}): Made => ({
  tool,
  args: tool === "report" ? { status: "done", result: "ok" } : { to: "fix", text: "Look again." },
  session: { scope, key: "impl", label: "impl" },
  turn,
  reply: accepted ? { accepted: true, text: "Recorded." } : { accepted: false, code: "outside_grant", text: "You may reach: impl." },
  ...more,
});

/** A parent run, and a child run a step of its lead session started. */
function family(): { paths: HomePaths; parent: string; child: string } {
  const { paths, projectDir } = testHome({ one: ONE });
  const parent = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} }).runId;
  const child = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {}, startedByRun: parent, startedBySession: lead(parent) }).runId;
  plant(paths, parent);
  plant(paths, child);
  return { paths, parent, child };
}

describe("sous serve's protocol records", () => {
  it("lists a child run a step started, with its workflow, its status in words and the session that started it", () => {
    const { paths, parent, child } = family();
    assert.deepEqual(runPage(paths, parent).childRuns, [{ id: child, workflow: "one", status: "done", statusText: "Done", startedBy: "lead" }]);
  });

  it("a child run's page names the run and the session that started it", () => {
    const { paths, parent, child } = family();
    assert.deepEqual(runPage(paths, child).startedBy, { run: parent, session: "lead" });
    assert.equal(runPage(paths, parent).startedBy, undefined);
  });

  it("gives each step its row's recoveries, nested runs included, and a step with none no field", () => {
    const { paths, projectDir } = testHome({ one: ONE });
    const run = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} }).runId;
    const nested = `${run}--n1`;
    updateRecord(paths, run, { nested: { [nested]: { parent: run, workflow: "one", label: "sub" } } });
    plant(paths, run, {
      agents: [step(0, "impl", 0, run), step(1, "check", 1), step(0, "fix", 0, nested)],
      journal: [row(0, { recoveries: { refusedStops: 1, statusQuestions: 0, refusedCalls: 2 } }), row(1)],
      nestedJournal: [row(0, { scope: nested, recoveries: { refusedStops: 0, statusQuestions: 1, refusedCalls: 0 } })],
    });
    assert.deepEqual(
      runPage(paths, run).steps.map((one) => [one.name, one.recoveries]),
      [
        ["impl", { refusedStops: 1, statusQuestions: 0, refusedCalls: 2 }],
        ["check", undefined],
        ["sub: fix", { refusedStops: 0, statusQuestions: 1, refusedCalls: 0 }],
      ],
    );
    assert.ok(!("recoveries" in runPage(paths, run).steps[1]!), "a step with no recovery has no recoveries field");
  });

  it("gives a step's panel each sous call of its row in order, its joined calls marked, and a refused call with its code", () => {
    const { paths, projectDir } = testHome({ one: ONE });
    const run = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} }).runId;
    const refused = made(run, 0, "say", false, { subagent: "task-1" });
    const report = made(run, 0, "report", true);
    const stepped = made(run, 0, "report", true);
    const waiting = made(run, 1, "report", false, { session: { scope: run, key: "check", label: "check" } });
    plant(paths, run, {
      status: "running",
      agents: [step(0, "impl", 0, run), { ...step(1, "check", 1, run), status: "running" }],
      journal: [row(0, { toolCalls: [refused, report], joined: [stepped] }), row(1, { toolCalls: [made(run, 1, "report", true)] }), row(2)],
      joining: [waiting],
    });
    const argsOf = (one: Made) => one.args;
    assert.deepEqual(stepDetail(paths, run, "impl").sousCalls, [
      { tool: "say", args: argsOf(refused), turn: 0, accepted: false, code: "outside_grant", text: "You may reach: impl.", subagent: "task-1" },
      { tool: "report", args: argsOf(report), turn: 0, accepted: true, text: "Recorded." },
      { tool: "report", args: argsOf(stepped), turn: 0, accepted: true, text: "Recorded.", joined: true },
    ]);
    assert.deepEqual(stepDetail(paths, run, "check").sousCalls, [
      { tool: "report", args: argsOf(made(run, 1, "report", true)), turn: 1, accepted: true, text: "Recorded." },
      { tool: "report", args: argsOf(waiting), turn: 1, accepted: false, code: "outside_grant", text: "You may reach: impl.", joined: true },
    ]);
  });

  it("a run saved before the protocol gives no counts and no calls", () => {
    const { paths, projectDir } = testHome({ one: ONE });
    const run = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} }).runId;
    plant(paths, run, { agents: [{ id: 0, label: "impl", prompt: "do impl", status: "done" }], journal: [row(0)] });
    const page = runPage(paths, run);
    assert.deepEqual(page.steps.map((one) => "recoveries" in one), [false]);
    assert.ok(!("sousCalls" in stepDetail(paths, run, "impl")), "a call with no sous call has no sousCalls field");
  });

  it("a child run's change reads its parent's page again", async (t) => {
    const { paths, parent, child } = family();
    const feed = new LiveFeed(paths, { workflows: () => "", catalog: () => "" }, { pollMs: 20 });
    t.after(() => feed.close());
    const events: LiveEvent[] = [];
    feed.add({ send: (event) => events.push(event), ping: () => {} });
    plant(paths, child, { status: "running", completedAt: undefined, updatedAt: new Date(Date.now() + 1000).toISOString() });
    const changed = () => events.find((event): event is Extract<LiveEvent, { type: "changed" }> => event.type === "changed" && event.runs.includes(child));
    await waitFor(() => changed() !== undefined, "a change that names the child run");
    assert.ok(changed()!.runs.includes(parent), `the change names the parent too: ${JSON.stringify(changed())}`);
  });
});
