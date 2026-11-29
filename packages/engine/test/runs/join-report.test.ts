// A report from the session a person stepped into is checked as a driven step's is: a done result
// that does not fit the step's schema comes back as the tool's error with bad_result, and a
// question from a step with questions off with ask_off. The join endpoint hands each report it
// accepts to the callback the worker passes in, with the call as the turn's journal row records it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openEndpoint } from "../../src/protocol/endpoint.js";
import { WORDS } from "../../src/protocol/words.js";
import { joinServer, joinToken, type JoinedReport } from "../../src/runs/join-endpoint.js";
import { readActivity } from "../../src/runs/records.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile } from "../../src/runs/store.js";
import type { ActivityEntry, ActivityStep } from "../../src/steps/activity.js";
import type { StepRequest } from "../../src/steps/agent-run.js";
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

  it("hands each report it takes to the worker's callback, with the call as the turn's row records it, and no refused one", async () => {
    const endpoint = await openEndpoint();
    try {
      const reports: JoinedReport[] = [];
      const activity: Array<[ActivityStep, ActivityEntry]> = [];
      const server = joinServer("run-1", endpoint, { held: () => ({ pid: JOINER, by: "join", at: new Date().toISOString() }), pollMs: 10 }, {
        onActivity: (step, entry) => activity.push([step, entry]),
        onReport: (report) => reports.push(report),
      });
      // The step's turn ran in session s-impl with its schema and questions off, so a report from
      // the person's program there is checked against them.
      const steps = server.track({ run: async (_prompt: string, request: StepRequest) => (request.onSessionOpen?.(REF), { ok: true }) });
      await steps.run("Build it.", { label: "impl", schema: SCHEMA, ask: false } as unknown as StepRequest);
      const token = joinToken();
      const session = { scope: "run-1", key: "impl", label: "impl" };
      server.open({ sessionId: "s-impl", pid: JOINER, token, session, turn: 2 });
      const url = server.urlOf("s-impl", JOINER)!;
      assert.equal((await call(url, token, "report", MISFIT)).isError, true);
      assert.equal((await call(url, token, "report", QUESTION)).isError, true);
      assert.deepEqual(reports, [], "a refused report reaches no one");
      await call(url, token, "report", FITS, { "claudecode/toolUseId": "toolu_joined" });
      assert.deepEqual(reports, [
        {
          sessionId: "s-impl",
          report: FITS,
          call: { tool: "report", args: FITS, session, turn: 2, id: "toolu_joined", reply: { accepted: true, text: WORDS.reported } },
        },
      ]);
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
