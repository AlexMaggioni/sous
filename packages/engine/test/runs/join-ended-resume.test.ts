// After a resume, the worker reads from the journal that a step already ended. A report from the
// session of that step changes nothing, as on the worker that ran the step, and the next send in
// the session records nothing of it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WORDS } from "../../src/protocol/words.js";
import { listQuestions, writeAnswer } from "../../src/runs/inbox.js";
import { leaveSession, takeSession } from "../../src/runs/join.js";
import { joinToken } from "../../src/runs/join-endpoint.js";
import { createRun } from "../../src/runs/launch.js";
import { updateRecord } from "../../src/runs/records.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile, readState } from "../../src/runs/store.js";
import { runWorker } from "../../src/runs/worker.js";
import type { InnerRunner } from "../../src/steps/steps.js";
import { PERSON } from "../../src/testing.js";
import { waitUntil } from "../helpers/async.js";
import { call, JOINER, sessionRunner, targetOf } from "../helpers/joined.js";
import { quiet, setup } from "./fixture.js";

const PAUSES = `export const meta = { name: 'one', description: 'Two sends in one session', timeout: '300ms' }
const impl = session({ label: 'impl' })
const first = await impl.send('Build it.', { until: 'turn' })
await ask('Go on?')
const second = await impl.send('Test it.', { until: 'turn' })
return { first, second }`;

describe("a report from the joined session of a step that ended before a resume", () => {
  it("changes nothing, and the next send in the session records none of it", async () => {
    const { paths, projectDir } = setup({ one: PAUSES });
    const record = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} });
    const inner = sessionRunner("built", "tested");
    let turns = 0;
    const counted: InnerRunner = { run: (prompt, request) => ((turns += 1), inner.run(prompt, request)) };
    const paused = await runWorker(record.runId, "start", { paths, inner: counted, pollMs: 20, log: quiet });
    assert.equal(paused?.status, "paused", "the run paused while it asked");

    updateRecord(paths, record.runId, { timeout: undefined });
    const worker = runWorker(record.runId, "resume", { paths, inner: counted, pollMs: 20, log: quiet, handleSignals: true });
    await waitUntil(() => listQuestions(paths, record.runId).length > 0, "the resumed run never asked again");
    const target = await targetOf(paths, record.runId);
    const token = joinToken();
    await takeSession(paths, target, PERSON, { pid: JOINER, pollMs: 10, token });
    let reply: unknown;
    try {
      const url = readHolder(holdFile(paths, record.runId, "s-impl"))?.url ?? "";
      reply = await call(url, token, "report", { status: "done", result: "stale" });
    } finally {
      // The person leaves and answers, also when the call fails, so the worker ends.
      leaveSession(paths, target, PERSON, { pid: JOINER });
      writeAnswer(paths, listQuestions(paths, record.runId)[0]!, "yes");
      await worker;
    }
    assert.deepEqual(reply, { text: WORDS.noStepReport, isError: false });
    assert.deepEqual(readState(paths, record.runId)?.result, { first: "built", second: "tested" });
    assert.equal(turns, 2, "the second send ran on its program");
    const rows = readState(paths, record.runId)?.journal ?? [];
    const made = rows.flatMap((row) => [...(row.toolCalls ?? []), ...((row as { joined?: typeof row.toolCalls }).joined ?? [])]);
    assert.deepEqual(made, [], "no row records the report made after the step ended");
  });
});
