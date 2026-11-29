// maxTurns counts the turns sous sends. A turn that a person's done report ends, once they leave
// the session they stepped into, sends nothing, so it does not count: the step ends on the report
// also when the turns sent so far are the step's maxTurns. A report that leaves work, so the turn
// would run the program, still meets the limit.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WORDS } from "../../src/protocol/words.js";
import { listQuestions } from "../../src/runs/inbox.js";
import { joinToken } from "../../src/runs/join-endpoint.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile, readState } from "../../src/runs/store.js";
import type { InnerRunner } from "../../src/steps/steps.js";
import { waitUntil } from "../helpers/async.js";
import { call, inSession, sessionRunner, start, targetOf } from "../helpers/joined.js";
import { setup } from "./fixture.js";

const QUESTION = { status: "question", result: null, message: "Which API?" };
const workflow = (options: string) => `export const meta = { name: 'one', description: 'One step with a cap on its turns' }
return await agent('Build it.', { label: 'impl', ${options} })`;

/** The runner, counting the turns its program ran. */
function counted(inner: InnerRunner) {
  const ran = { turns: 0 };
  const runner: InnerRunner = { run: (prompt, request) => ((ran.turns += 1), inner.run(prompt, request)) };
  return { runner, ran };
}

/** Run the workflow, step into impl's session once `ready` holds, make `report`, and leave. */
async function stepIn(options: string, inner: InnerRunner, report: unknown, ready?: (paths: Parameters<typeof listQuestions>[0], runId: string) => boolean) {
  const { paths, projectDir } = setup({ one: workflow(options) });
  const { runner, ran } = counted(inner);
  const { runId, worker } = start(paths, projectDir, runner);
  if (ready) await waitUntil(() => ready(paths, runId), "the step never got there");
  const target = await targetOf(paths, runId);
  const token = joinToken();
  let reply: { text: string; isError: boolean } | undefined;
  await inSession(paths, target, token, worker, async () => {
    const url = readHolder(holdFile(paths, runId, "s-impl"))?.url ?? "";
    // A step that failed already has no session to call, and the assertions on its state show why.
    reply = await call(url, token, "report", report).catch((error: unknown) => ({ text: String(error), isError: true }));
  });
  return { state: readState(paths, runId), reply, turns: ran.turns };
}

const asked = (paths: Parameters<typeof listQuestions>[0], runId: string) => listQuestions(paths, runId).length > 0;

describe("a person's done report on a step at its maxTurns", () => {
  for (const max of [1, 2]) {
    it(`ends the step after its question, with maxTurns ${max}`, async () => {
      const inner = sessionRunner(QUESTION, { status: "done", result: "by the program", message: null });
      const { state, reply, turns } = await stepIn(`maxTurns: ${max}`, inner, { status: "done", result: "by the person" }, asked);
      assert.deepEqual([state?.status, state?.errorCode, state?.result], ["completed", undefined, "by the person"]);
      assert.deepEqual(reply, { text: WORDS.reported, isError: false });
      assert.equal(turns, 1, "the program ran only the turn that asked");
    });
  }

  for (const [name, options] of [
    ["a step that runs until done", "maxTurns: 1"],
    ["a one-turn step", "until: 'turn', maxTurns: 1"],
  ] as const) {
    it(`ends ${name} in the running turn the person stepped into`, async () => {
      const { state, reply, turns } = await stepIn(options, sessionRunner(undefined, "by the program"), { status: "done", result: "by the person" });
      assert.deepEqual([state?.status, state?.errorCode, state?.result], ["completed", undefined, "by the person"]);
      assert.deepEqual(reply, { text: WORDS.reported, isError: false });
      assert.equal(turns, 1, "the program ran only the turn the person stepped into");
    });
  }
});

describe("a person's working report on a step at its maxTurns", () => {
  it("fails the step with STEP_LIMIT, since the next turn would run the program", async () => {
    const { state, reply, turns } = await stepIn("maxTurns: 1", sessionRunner(undefined, "by the program"), { status: "working", result: "half" });
    assert.deepEqual([state?.status, state?.errorCode], ["failed", "STEP_LIMIT"]);
    assert.deepEqual(reply, { text: WORDS.reported, isError: false });
    assert.equal(turns, 1, "the program did not run past the limit");
  });
});
