// A resume replays the turn that a joined session's done report ended. Its program got nothing, so
// the replayed record holds no prompt either, as it did before the resume.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listQuestions } from "../../src/runs/inbox.js";
import { joinToken } from "../../src/runs/join-endpoint.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile, readState } from "../../src/runs/store.js";
import { runWorker } from "../../src/runs/worker.js";
import { WORDS } from "../../src/protocol/words.js";
import type { InnerRunner } from "../../src/steps/steps.js";
import { waitUntil } from "../helpers/async.js";
import { call, inSession, REF, start, targetOf } from "../helpers/joined.js";
import { reporting } from "../helpers/runners.js";
import { quiet, setup } from "./fixture.js";

const SCRIPT = `export const meta = { name: 'one', description: 'A step that asks, then one that fails once' }
const built = await agent('Build it.', { label: 'impl' })
await agent('Test it.', { label: 'test', until: 'turn' })
return built`;

/** impl's first turn opens the session and asks. test fails until `fails` is false. */
function runner() {
  const prompts: string[] = [];
  const control = { fails: true };
  const inner: InnerRunner = reporting({
    async run(prompt, request) {
      prompts.push(prompt);
      if (prompt.startsWith("Test it.")) {
        if (control.fails) throw new Error("the tests broke");
        return "tested";
      }
      request.onSessionOpen?.({ ...REF, delivered: false });
      request.onSessionOpen?.(REF);
      return { status: "question", result: null, message: "Which API?" };
    },
  });
  return { inner, prompts, control };
}

const implTurns = (state: ReturnType<typeof readState>) => (state?.agents ?? []).filter((agent) => agent.label === "impl");

describe("a resume after a turn a joined session's done report ended", () => {
  it("replays that turn with no prompt, since its program got nothing", async () => {
    const { paths, projectDir } = setup({ one: SCRIPT });
    const { inner, prompts, control } = runner();
    const { runId, worker } = start(paths, projectDir, inner);
    await waitUntil(() => listQuestions(paths, runId).length > 0, "impl never asked");
    const target = await targetOf(paths, runId);
    const token = joinToken();
    await inSession(paths, target, token, worker, async () => {
      const url = readHolder(holdFile(paths, runId, "s-impl"))?.url ?? "";
      assert.deepEqual(await call(url, token, "report", { status: "done", result: "built by the person" }), { text: WORDS.reported, isError: false });
    });
    const before = readState(paths, runId);
    assert.equal(before?.status, "paused", "the test step's failure paused the run");
    assert.equal(implTurns(before)[1]?.prompt, undefined, "before the resume, the turn that sent nothing has no prompt");

    control.fails = false;
    await runWorker(runId, "resume", { paths, inner, pollMs: 20, log: quiet });
    const after = readState(paths, runId);
    assert.equal(after?.status, "completed");
    assert.equal(after?.result, "built by the person");
    assert.equal(prompts.filter((prompt) => prompt.includes("Build it.")).length, 1, "the resume ran impl's program no more");
    const turns = implTurns(after);
    assert.ok(turns.length >= 2, `impl has its turns: ${JSON.stringify(turns)}`);
    assert.equal(turns.at(-1)!.prompt, undefined, `the replayed turn that sent nothing has no prompt: ${JSON.stringify(turns)}`);
  });
});
