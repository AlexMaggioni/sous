// The `can` option of session() and agent() (DESIGN "Grants", scenario 13 of ACCEPTANCE.md). It
// decides the tools a step's session lists and what its say reaches. A key can does not take, or a
// label where can.say takes handles, fails the script before any step runs. --set never changes a
// grant, and can stays out of the call's hash, so a resume with another can replays the old turns.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowError, WorkflowErrorCode } from "../src/errors.js";
import { reachLine, WORDS } from "../src/protocol/words.js";
import type { ResumeRow } from "../src/resume-rows.js";
import type { StepRequest } from "../src/steps/agent-run.js";
import { runWorkflow, type JournalEntry } from "../src/workflow.js";
import { systemOf, type FakeLine } from "./helpers/fake-steps.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";
import { runnerFrom } from "./helpers/runners.js";

const MODEL = "claude/haiku";
const SAY = "mcp__sous__say";
const START = "mcp__sous__start";

/** The calls a fake's turn made, as its log line holds them. */
const callsOf = (line: object | undefined) => (line as { calls?: Array<{ tool: string; reply: { text?: string; isError?: boolean } }> } | undefined)?.calls ?? [];

/** A value made in the script's realm, as plain data. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

/** The fake's turn whose prompt is `prompt`. */
const turnOf = (lines: FakeLine[], prompt: string) => lines.find((line) => line.prompt.includes(prompt));

/** A runner that answers "ok" and counts its calls, with each call's request. */
function counting() {
  const requests: StepRequest[] = [];
  return { requests, agent: runnerFrom((_prompt, request) => (requests.push(request), "ok")) };
}

/** Runs the script and checks it fails with SCRIPT_VALIDATION_ERROR and a message `check` accepts, with no step run. */
async function refuses(body: string, check: (message: string) => void, stepOverrides?: Record<string, Record<string, unknown>>) {
  const { requests, agent } = counting();
  await assert.rejects(runWorkflow(scriptOf(body), { agent, persistLogs: false, ...(stepOverrides ? { stepOverrides } : {}) }), (error: unknown) => {
    assert.ok(error instanceof WorkflowError, String(error));
    assert.equal(error.code, WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, error.message);
    check(error.message);
    return true;
  });
  assert.equal(requests.length, 0, "no step ran");
}

describe("can on session() and agent()", () => {
  it("session() and agent() take can, and the step's turn carries the grant", async () => {
    const script = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}' })
const reviewer = session({ label: 'reviewer', model: '${MODEL}', can: { say: [lead] } })
await lead.send('Plan the fix of add.')
await reviewer.send('Review the plan.')
return await agent('Count the files.', { label: 'count', model: '${MODEL}', can: { start: { max: 2 } } })`);
    const rules = [
      { match: "Plan the fix", answer: "Planned." },
      { match: "Review the plan", calls: [{ tool: "say", args: { to: ["tester"], text: "Run the tests." } }], answer: "Reviewed." },
      { match: "Count the files", answer: "Three." },
    ];
    const { run, lines } = await runOnEndpoint(rules, script);
    assert.equal(run.result, "Three.", run.logs.join("\n"));

    const lead = systemOf(turnOf(lines, "Plan the fix")) ?? "";
    assert.ok(!lead.includes(SAY) && !lead.includes(START), `the lead has no can, so it lists report alone:\n${lead}`);
    const reviewer = systemOf(turnOf(lines, "Review the plan")) ?? "";
    assert.ok(reviewer.includes(SAY), `can.say lists say:\n${reviewer}`);
    assert.ok(!reviewer.includes(START), `no can.start, so no start:\n${reviewer}`);
    const count = systemOf(turnOf(lines, "Count the files")) ?? "";
    assert.ok(count.includes(START), `agent()'s can.start lists start:\n${count}`);

    const [say] = callsOf(turnOf(lines, "Review the plan"));
    assert.equal(say?.reply.isError, true, "a say to a session out of reach is refused");
    assert.ok(say?.reply.text?.startsWith(WORDS.refusals.outside_grant), `the reply gives outside_grant: ${say?.reply.text}`);
    assert.ok(say?.reply.text?.endsWith(` ${reachLine(["lead"])}`), `the reply ends with the reviewer's reach: ${say?.reply.text}`);
  });

  it("a fork starts with the default grant unless it passes can", async () => {
    const script = scriptOf(`const lead = session({ label: 'lead', model: '${MODEL}', can: { start: true } })
await lead.send('Plan the fix of add.')
const branch = lead.fork({ label: 'branch' })
await branch.send('Try another plan.')
const other = lead.fork({ label: 'other', can: { say: [lead] } })
await other.send('Try a third plan.')
return 'forked'`);
    const rules = [{ match: "plan", answer: "Planned." }];
    const { run, lines } = await runOnEndpoint(rules, script);
    assert.equal(run.result, "forked", run.logs.join("\n"));

    const lead = systemOf(turnOf(lines, "Plan the fix")) ?? "";
    assert.ok(lead.includes(START), `the lead's can.start lists start:\n${lead}`);
    const branch = systemOf(turnOf(lines, "Try another plan")) ?? "";
    assert.ok(!branch.includes(SAY) && !branch.includes(START), `a fork with no can has the default grant, not its parent's:\n${branch}`);
    const other = systemOf(turnOf(lines, "Try a third plan")) ?? "";
    assert.ok(other.includes(SAY) && !other.includes(START), `a fork's own can is its grant:\n${other}`);
  });

  it("can with an unknown key fails the script with SCRIPT_VALIDATION_ERROR", async () => {
    const unknown = (message: string) => assert.match(message, /fly is not a can key\. can takes start, say, stop and run\./);
    await refuses("const s = session({ label: 'lead', can: { fly: true } })\nreturn await s.send('Plan.')", unknown);
    await refuses("return await agent('Count.', { label: 'count', can: { fly: true } })", unknown);
    await refuses("return await agent('Count.', { label: 'count', can: { start: { fly: 1 } } })", (message) => assert.match(message, /fly is not a can\.start limit/));
    await refuses("return await agent('Count.', { label: 'count', can: { run: 'fix' } })", (message) => assert.match(message, /can\.run takes false, or a list of saved workflow names\./));
    await refuses("return await agent('Count.', { label: 'count', can: true })", (message) => assert.match(message, /can takes an object with start, say, stop and run\./));
  });

  it("can.say takes handles; a label is refused", async () => {
    await refuses("const lead = session({ label: 'lead' })\nconst r = session({ label: 'reviewer', can: { say: ['lead'] } })\nreturn await r.send('Review.')", (message) =>
      assert.match(message, /can\.say takes session handles, not labels\. Pass the handle session\(\) gave for "lead"\./),
    );
    await refuses("return await agent('Count.', { label: 'count', can: { stop: [{ label: 'lead' }] } })", (message) => assert.match(message, /can\.stop takes a list of session handles\./));
  });

  it("--set never changes a grant", async () => {
    await refuses("return await agent('Count.', { label: 'count' })", (message) => assert.equal(message, "--set count.can: --set never changes a grant. Change can in the workflow."), { count: { can: { start: true } } });
    await refuses("return await agent('Count.', { label: 'count', can: { start: true } })", (message) => assert.equal(message, "--set count.can: --set never changes a grant. Change can in the workflow."), { count: { can: {} } });
  });

  it("--set on a session's label changes only its model, so never its grant", async () => {
    await refuses("const s = session({ label: 'lead' })\nreturn await s.send('Plan.')", (message) => assert.match(message, /^--set lead\.can: a turn of session "lead" may change only its model\./), { lead: { can: { start: true } } });
  });

  it("a changed can on resume replays the old turns", async () => {
    const body = (can: string) => `const lead = session({ label: 'lead', can: ${can} })
const first = await lead.send('Plan.')
const second = await agent('Count.', { label: 'count', can: ${can} })
return [first, second]`;
    const first = counting();
    const journal: JournalEntry[] = [];
    const run = await runWorkflow(scriptOf(body("{ start: true }")), { agent: first.agent, persistLogs: false, runId: "first-run", onAgentJournal: (entry) => journal.push(entry) });
    assert.deepEqual(plain(run.result), ["ok", "ok"], run.logs.join("\n"));
    assert.equal(journal.length, 2);

    const again = counting();
    const replayed: JournalEntry[] = [];
    const rows: ResumeRow[] = journal.map((entry) => ({ index: entry.index, kind: "agent", hash: entry.hash, outcome: "result", sourceRunId: "first-run", entry }));
    const resume = { rows: new Map([["copied-run", { rows, key: "hash" as const }]]) };
    const resumed = await runWorkflow(scriptOf(body("{ start: { max: 1 }, run: false }")), { agent: again.agent, persistLogs: false, runId: "copied-run", resume, onAgentJournal: (entry) => replayed.push(entry) });
    assert.deepEqual(plain(resumed.result), ["ok", "ok"], resumed.logs.join("\n"));
    assert.equal(again.requests.length, 0, "the resume replays both turns and runs no step");
    assert.deepEqual(
      replayed.map((entry) => entry.hash),
      journal.map((entry) => entry.hash),
      "another can hashes the same",
    );
  });
});
