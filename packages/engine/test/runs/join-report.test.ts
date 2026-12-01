// A report from the session a person stepped into is checked as a driven step's is: a done result
// that does not fit the step's schema comes back as the tool's error with bad_result, and a
// question from a step with questions off with ask_off. The join endpoint hands each call, refused
// or taken, to the callback the worker passes in, and writes each to the run's journal under the
// turn the person stepped into, where the step's next turn reads them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openEndpoint } from "../../src/protocol/endpoint.js";
import type { RecordedCall } from "../../src/protocol/calls.js";
import { WORDS } from "../../src/protocol/words.js";
import { joinServer, joinToken } from "../../src/runs/join-endpoint.js";
import { readActivity } from "../../src/runs/records.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile } from "../../src/runs/store.js";
import type { ActivityEntry, ActivityStep } from "../../src/steps/activity.js";
import type { StepRequest } from "../../src/steps/agent-run.js";
import type { JoinedCall } from "../../src/steps/joined.js";
import { call, inSession, JOINER, REF, sessionRunner, start, targetOf } from "../helpers/joined.js";
import { setup } from "./fixture.js";

const SCHEMA = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] };
const CHECKED = `export const meta = { name: 'one', description: 'One turn' }
return await agent('Build it.', { label: 'impl', until: 'turn', ask: false, schema: ${JSON.stringify(SCHEMA)} })`;
const MISFIT = { status: "done", result: { other: 1 } };
const QUESTION = { status: "question", message: "Which API?" };
const FITS = { status: "done", result: { ok: true } };

describe("a report from the joined session", () => {
  it("is refused as the step's own would be: a result that does not fit its schema, and a question with questions off", async () => {
    const { paths, projectDir } = setup({ one: CHECKED });
    const { runId, worker } = start(paths, projectDir, sessionRunner(undefined, { ok: true }));
    const target = await targetOf(paths, runId);
    const token = joinToken();
    await inSession(paths, target, token, worker, async () => {
      const url = readHolder(holdFile(paths, runId, "s-impl"))?.url ?? "";
      const misfit = await call(url, token, "report", MISFIT);
      assert.equal(misfit.isError, true, `a result that does not fit was taken: ${misfit.text}`);
      assert.ok(misfit.text.startsWith(WORDS.refusals.bad_result), misfit.text);
      assert.ok(misfit.text.includes(JSON.stringify(SCHEMA)), `the reply gives the schema again: ${misfit.text}`);
      assert.deepEqual(await call(url, token, "report", QUESTION), { text: WORDS.refusals.ask_off, isError: true });
      assert.deepEqual(await call(url, token, "report", FITS), { text: WORDS.reported, isError: false });
      const lines = readActivity(paths, runId).filter((line) => line.tool === "mcp__sous__report" && line.callIndex === target.callIndex);
      assert.deepEqual(
        lines.map((line) => [line.kind, line.kind === "tool" ? JSON.parse(line.text) : line.text]),
        [
          ["tool", MISFIT],
          ["tool-result", misfit.text],
          ["tool", QUESTION],
          ["tool-result", WORDS.refusals.ask_off],
          ["tool", FITS],
          ["tool-result", WORDS.reported],
        ],
        "each call and its reply, refused or taken, is on the turn the person stepped into",
      );
    });
  });

  it("hands each call to the worker's callback with its reply, refused or taken, and writes each to the journal under its turn", async () => {
    const endpoint = await openEndpoint();
    try {
      const calls: JoinedCall[] = [];
      const written: RecordedCall[] = [];
      const activity: Array<[ActivityStep, ActivityEntry]> = [];
      const journal = { row: () => undefined, joined: () => [], join: (made: RecordedCall) => void written.push(made) };
      const server = joinServer("run-1", endpoint, { held: () => ({ pid: JOINER, by: "join", at: new Date().toISOString() }), pollMs: 10 }, {
        onActivity: (step, entry) => activity.push([step, entry]),
        onCall: (made) => calls.push(made),
        journal: () => journal,
      });
      // The step's turn ran in session s-impl with its schema and questions off, so a report from
      // the person's program there is checked against them. The person stepped into that turn, so
      // the step goes on.
      const steps = server.track({ run: async (_prompt: string, request: StepRequest) => (request.onSessionOpen?.(REF), { status: "working", result: null, message: "The person stepped in." }) });
      await steps.run("Build it.", { label: "impl", schema: SCHEMA, ask: false } as unknown as StepRequest);
      const token = joinToken();
      const session = { scope: "run-1", key: "impl", label: "impl" };
      server.open({ sessionId: "s-impl", pid: JOINER, token, session, turn: 2 });
      const url = server.urlOf("s-impl", JOINER)!;
      const misfit = await call(url, token, "report", MISFIT);
      assert.equal(misfit.isError, true);
      assert.equal((await call(url, token, "report", QUESTION)).isError, true);
      await call(url, token, "report", FITS, { "claudecode/toolUseId": "toolu_joined" });
      const made = (args: unknown, reply: unknown) => ({ tool: "report", args, session, turn: 2, reply });
      assert.deepEqual(calls, [
        { sessionId: "s-impl", call: made(MISFIT, { accepted: false, code: "bad_result", text: misfit.text }) },
        { sessionId: "s-impl", call: made(QUESTION, { accepted: false, code: "ask_off", text: WORDS.refusals.ask_off }) },
        { sessionId: "s-impl", call: { ...made(FITS, { accepted: true, text: WORDS.reported }), id: "toolu_joined" }, taken: FITS },
      ]);
      assert.deepEqual(written, calls.map((one) => one.call), "the journal has each call, refused or taken, under the turn stepped into");
      assert.deepEqual(
        activity.map(([step, entry]) => [step.scope, step.callIndex, step.label, entry.kind]),
        [
          ["run-1", 2, "impl", "tool"],
          ["run-1", 2, "impl", "tool-result"],
          ["run-1", 2, "impl", "tool"],
          ["run-1", 2, "impl", "tool-result"],
          ["run-1", 2, "impl", "tool"],
          ["run-1", 2, "impl", "tool-result"],
        ],
      );
    } finally {
      await endpoint.close();
    }
  });
});
