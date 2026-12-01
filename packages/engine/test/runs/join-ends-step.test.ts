// A done report from the session a person stepped into ends the step once they leave, as the
// step's own report would, and sous sends no continuation. A step that runs beside it goes on. A
// report made after the step ended changes nothing, and the next turn in that session runs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WORDS } from "../../src/protocol/words.js";
import { listQuestions, writeAnswer } from "../../src/runs/inbox.js";
import { joinTarget, leaveSession, takeSession } from "../../src/runs/join.js";
import { joinToken } from "../../src/runs/join-endpoint.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile, readState } from "../../src/runs/store.js";
import type { InnerRunner } from "../../src/steps/steps.js";
import { PERSON } from "../../src/testing.js";
import { deferred, waitUntil } from "../helpers/async.js";
import { call, inSession, JOINER, REF, sessionRunner, start, targetOf } from "../helpers/joined.js";
import { reporting } from "../helpers/runners.js";
import { setup } from "./fixture.js";

const SIDE_BY_SIDE = `export const meta = { name: 'one', description: 'Two steps at once' }
const [impl, other] = await Promise.all([agent('Build it.', { label: 'impl' }), agent('Test it.', { label: 'other', until: 'turn' })])
return { impl, other }`;
const TWO_SENDS = `export const meta = { name: 'one', description: 'Two sends in one session' }
const impl = session({ label: 'impl' })
const first = await impl.send('Build it.', { until: 'turn' })
await ask('Go on?')
const second = await impl.send('Test it.', { until: 'turn' })
return { first, second }`;

/** impl asks a question on its first turn and says done on any later one. other runs in a session
 *  of its own until `other` settles. `turns` has the label of each turn a program ran. */
function sideBySide(other: Promise<string>) {
  const turns: string[] = [];
  const inner: InnerRunner = reporting({
    async run(_prompt, request) {
      turns.push(request.label ?? "");
      if (request.label === "other") {
        request.onSessionOpen?.({ ...REF, sessionId: "s-other" });
        return await other;
      }
      if (turns.filter((label) => label === "impl").length > 1) return { status: "done", result: "built by the agent", message: null };
      request.onSessionOpen?.({ ...REF, delivered: false });
      request.onSessionOpen?.(REF);
      return { status: "question", result: null, message: "Which API?" };
    },
  });
  return { inner, turns };
}

describe("a done report from the joined session", () => {
  it("ends the step when the person leaves, with no continuation, while a step beside it goes on", async () => {
    const { paths, projectDir } = setup({ one: SIDE_BY_SIDE });
    const other = deferred<string>();
    const { inner, turns } = sideBySide(other.promise);
    const { runId, worker } = start(paths, projectDir, inner);
    await waitUntil(() => listQuestions(paths, runId).length > 0, "impl never asked");
    const target = await targetOf(paths, runId);
    const token = joinToken();
    await inSession(paths, target, token, worker, async () => {
      try {
        await waitUntil(() => turns.includes("other"), "the step beside impl never ran");
        const url = readHolder(holdFile(paths, runId, "s-impl"))?.url ?? "";
        assert.deepEqual(await call(url, token, "report", { status: "done", result: "built by the person" }), { text: WORDS.reported, isError: false });
      } finally {
        other.resolve("tested");
      }
    });
    assert.deepEqual(readState(paths, runId)?.result, { impl: "built by the person", other: "tested" });
    assert.equal(turns.filter((label) => label === "impl").length, 1, "no continuation went to impl's program");
  });
});

describe("a report from the joined session after its step ended", () => {
  it("changes nothing, and the next turn in the session runs on its program", async () => {
    const { paths, projectDir } = setup({ one: TWO_SENDS });
    let turns = 0;
    const inner = sessionRunner("built", "tested");
    const counted: InnerRunner = { run: (prompt, request) => ((turns += 1), inner.run(prompt, request)) };
    const { runId, worker } = start(paths, projectDir, counted);
    await waitUntil(() => listQuestions(paths, runId).length > 0, "the workflow never asked between its sends");
    const target = await targetOf(paths, runId);
    assert.equal(joinTarget(paths, runId, "impl").running, false, "the first send ended");
    const token = joinToken();
    await takeSession(paths, target, PERSON, { pid: JOINER, pollMs: 10, token });
    let reply: unknown;
    try {
      const url = readHolder(holdFile(paths, runId, "s-impl"))?.url ?? "";
      reply = await call(url, token, "report", { status: "done", result: "stale" });
    } finally {
      // The person leaves and answers, also when the call fails, so the worker ends.
      leaveSession(paths, target, PERSON, { pid: JOINER });
      writeAnswer(paths, listQuestions(paths, runId)[0]!, "yes");
      await worker;
    }
    assert.deepEqual(reply, { text: WORDS.noStepReport, isError: false });
    assert.deepEqual(readState(paths, runId)?.result, { first: "built", second: "tested" });
    assert.equal(turns, 2, "the second send ran on its program");
    const rows = readState(paths, runId)?.journal ?? [];
    assert.deepEqual(
      rows.flatMap((row) => [...(row.toolCalls ?? []), ...(row.joined ?? [])]),
      [],
      "no row records the report made after the step ended",
    );
  });
});
