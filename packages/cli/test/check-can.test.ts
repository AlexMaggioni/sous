import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { testHome } from "@sous-run/engine/testing";
import { sous } from "./sous.js";

// sous check on the can option of session(), fork() and agent() (scenario 13 of the engine
// protocol). A can written out in the script is checked as the run checks it: a key can does not
// take, a label where say and stop take handles, a bad start or run. A can the script makes at run
// time is left to the run.

const meta = (name: string) => `export const meta = { name: '${name}', description: 'a grant' }`;

const FLY = `${meta("fly")}
const lead = session({ label: 'lead', can: { fly: true } })
return await lead.send('Plan.')`;

const LABELS = `${meta("labels")}
const lead = session({ label: 'lead' })
const reviewer = session({ label: 'reviewer', can: { say: ['lead'] } })
await lead.send('Plan.')
const branch = lead.fork({ label: 'branch', can: { start: { fly: 1 } } })
await branch.send('Try again.')
return await agent('Count.', { label: 'count', can: { run: 'fix' } })`;

const WRITTEN = `${meta("written")}
const lead = session({ label: 'lead', can: { start: { max: 2, model: 'claude/haiku', children: true }, run: ['fix'] } })
const reviewer = session({ label: 'reviewer', can: { say: [lead], stop: [lead], start: true, run: false } })
await lead.send('Plan.')
return await reviewer.send('Review.')`;

const AT_RUN_TIME = `${meta("atRunTime")}
const grant = JSON.parse('{"fly": true}')
const lead = session({ label: 'lead', can: grant })
return await agent('Count.', { label: 'count', can: { ...grant } })`;

/** The problems `sous check --json` prints. */
const problemsOf = (out: string) => (JSON.parse(out) as { problems: string[] }).problems;

describe("sous check on can", () => {
  const { paths, projectDir } = testHome({ fly: FLY, labels: LABELS, written: WRITTEN, atRunTime: AT_RUN_TIME });
  const check = (name: string) => sous(paths, ["check", name, "--json", "--project", projectDir]);

  it("sous check refuses can: { fly: true }", async () => {
    const run = await check("fly");
    assert.equal(run.code, 1, run.out);
    assert.deepEqual(problemsOf(run.out), ['session "lead" (line 2): fly is not a can key. can takes start, say, stop and run.']);
  });

  it("refuses a label in can.say, a bad can.start limit and a bad can.run, on session(), fork() and agent()", async () => {
    const run = await check("labels");
    assert.equal(run.code, 1, run.out);
    assert.deepEqual(problemsOf(run.out), [
      'session "reviewer" (line 3): can.say takes session handles, not labels. Pass the handle session() gave for "lead".',
      'fork "branch" (line 5): fly is not a can.start limit. can.start takes max, model and children.',
      'agent "count" (line 7): can.run takes false, or a list of saved workflow names.',
    ]);
  });

  it("sous check accepts can written out with start, say, stop and run", async () => {
    const run = await check("written");
    assert.equal(run.code, 0, run.out);
    assert.deepEqual(problemsOf(run.out), []);
  });

  it("a can made at run time is left to the run", async () => {
    const run = await check("atRunTime");
    assert.equal(run.code, 0, run.out);
    assert.deepEqual(problemsOf(run.out), []);
  });
});
