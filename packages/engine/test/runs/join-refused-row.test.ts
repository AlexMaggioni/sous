// Each call from the session a person stepped into goes in the journal, refused or taken: the
// endpoint's own refusal of a tool the session does not list, a report the step refuses, and the
// report it takes, each with its reply and the turn the person stepped into, on that turn's row.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listQuestions } from "../../src/runs/inbox.js";
import { joinToken } from "../../src/runs/join-endpoint.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile, readState } from "../../src/runs/store.js";
import { waitUntil } from "../helpers/async.js";
import { call, inSession, sessionRunner, start, targetOf } from "../helpers/joined.js";
import { setup } from "./fixture.js";

const SCHEMA = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] };
const CHECKED = `export const meta = { name: 'one', description: 'One turn' }
return await agent('Build it.', { label: 'impl', until: 'turn', schema: ${JSON.stringify(SCHEMA)} })`;
const QUESTION = { status: "question", result: null, message: "Which API?" };

describe("a refused call from the joined session", () => {
  it("is in the journal with its refusal, beside the calls the step took", async () => {
    const { paths, projectDir } = setup({ one: CHECKED });
    const { runId, worker } = start(paths, projectDir, sessionRunner(QUESTION, { ok: false }));
    await waitUntil(() => listQuestions(paths, runId).length > 0, "the step never asked");
    const target = await targetOf(paths, runId);
    const token = joinToken();
    await inSession(paths, target, token, worker, async () => {
      const url = readHolder(holdFile(paths, runId, "s-impl"))?.url ?? "";
      assert.equal((await call(url, token, "say", { to: "other", message: "Hello." })).isError, true);
      assert.equal((await call(url, token, "report", { status: "done", result: { other: 1 } })).isError, true);
      assert.equal((await call(url, token, "report", { status: "done", result: { ok: true } })).isError, false);
    });
    const journal = readState(paths, runId)?.journal ?? [];
    const made = journal.flatMap((row) => [...(row.toolCalls ?? []), ...(row.joined ?? [])].map((one) => [row.index, one.tool, one.reply.accepted, "code" in one.reply ? one.reply.code : null, one.turn, one.session.label]));
    const at = target.callIndex;
    assert.deepEqual(made, [
      [at, "say", false, "outside_grant", at, "impl"],
      [at, "report", false, "bad_result", at, "impl"],
      [at, "report", true, null, at, "impl"],
    ]);
    assert.equal(journal.find((row) => row.index === at)?.recoveries?.refusedCalls, 2, "the row counts the two refused calls");
    assert.deepEqual(readState(paths, runId)?.result, { ok: true }, "the report the step took ended it");
  });
});
