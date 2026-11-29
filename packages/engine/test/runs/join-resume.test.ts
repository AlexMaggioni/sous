// A run resumed while its step waits for the person: no turn of the step ran on this worker, so
// the worker does not know the step's schema or whether it asks. A report from the session the
// person steps into is refused until the step is known, and the refusal goes in the journal, on the
// row of the turn the person stepped into. The step goes on with its next turn once the person leaves.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listQuestions } from "../../src/runs/inbox.js";
import { joinToken } from "../../src/runs/join-endpoint.js";
import { createRun } from "../../src/runs/launch.js";
import { updateRecord } from "../../src/runs/records.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile, readState } from "../../src/runs/store.js";
import { runWorker } from "../../src/runs/worker.js";
import { PERSON } from "../../src/testing.js";
import { call, inSession, sessionRunner, targetOf } from "../helpers/joined.js";
import { quiet, setup } from "./fixture.js";

const SCHEMA = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] };
const PAUSES = `export const meta = { name: 'one', description: 'One turn', timeout: '300ms' }
return await agent('Build it.', { label: 'impl', until: 'turn', schema: ${JSON.stringify(SCHEMA)} })`;
const QUESTION = { status: "question", result: null, message: "Which API?" };

describe("a report from the joined session after a resume", () => {
  it("is refused until a turn of the step runs on the worker, and the refusal is in the journal", async () => {
    const { paths, projectDir } = setup({ one: PAUSES });
    const record = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} });
    const inner = sessionRunner(QUESTION, { ok: true });
    const paused = await runWorker(record.runId, "start", { paths, inner, pollMs: 20, log: quiet });
    assert.equal(paused?.status, "paused", "the run paused while its step waited");
    assert.equal(listQuestions(paths, record.runId).length, 1);

    updateRecord(paths, record.runId, { timeout: undefined });
    const worker = runWorker(record.runId, "resume", { paths, inner, pollMs: 20, log: quiet, handleSignals: true });
    const target = await targetOf(paths, record.runId);
    const token = joinToken();
    let reply: { text: string; isError: boolean } | undefined;
    await inSession(paths, target, token, worker, async () => {
      const url = readHolder(holdFile(paths, record.runId, "s-impl"))?.url ?? "";
      reply = await call(url, token, "report", { status: "done", result: { ok: true } });
    });
    assert.equal(reply?.isError, true, `the report was taken: ${reply?.text}`);
    const journal = readState(paths, record.runId)?.journal ?? [];
    const made = journal.flatMap((row) => [...(row.toolCalls ?? []), ...(row.joined ?? [])].map((one) => [row.index, one.tool, one.reply.accepted, "code" in one.reply ? one.reply.code : null, one.turn]));
    assert.deepEqual(made, [[target.callIndex, "report", false, "no_step", target.callIndex]], "the row of the turn stepped into has the refused report");
    assert.deepEqual(readState(paths, record.runId)?.result, { ok: true }, "the step's next turn ran and ended it");
  });
});
