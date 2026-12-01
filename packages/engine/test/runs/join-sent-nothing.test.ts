// The turn that a done report from the joined session ends sends its program nothing, so the run's
// record of that turn holds no prompt. The turns before it keep theirs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listQuestions } from "../../src/runs/inbox.js";
import { joinToken } from "../../src/runs/join-endpoint.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile, readState } from "../../src/runs/store.js";
import { WORDS } from "../../src/protocol/words.js";
import type { InnerRunner } from "../../src/steps/steps.js";
import { waitUntil } from "../helpers/async.js";
import { call, inSession, REF, start, targetOf } from "../helpers/joined.js";
import { reporting } from "../helpers/runners.js";
import { setup } from "./fixture.js";

const ASKS = `export const meta = { name: 'one', description: 'One step that asks' }
return await agent('Build it.', { label: 'impl' })`;

/** A runner whose first turn opens the session and asks, and whose later turns say done.
 *  `prompts` has the prompt of each turn a program ran. */
function asker() {
  const prompts: string[] = [];
  const inner: InnerRunner = reporting({
    async run(prompt, request) {
      prompts.push(prompt);
      if (prompts.length > 1) return { status: "done", result: "built by the agent", message: null };
      request.onSessionOpen?.({ ...REF, delivered: false });
      request.onSessionOpen?.(REF);
      return { status: "question", result: null, message: "Which API?" };
    },
  });
  return { inner, prompts };
}

describe("the turn a joined session's done report ended", () => {
  it("records no prompt, since its program got nothing, and the first turn keeps its prompt", async () => {
    const { paths, projectDir } = setup({ one: ASKS });
    const { inner, prompts } = asker();
    const { runId, worker } = start(paths, projectDir, inner);
    await waitUntil(() => listQuestions(paths, runId).length > 0, "impl never asked");
    const target = await targetOf(paths, runId);
    const token = joinToken();
    await inSession(paths, target, token, worker, async () => {
      const url = readHolder(holdFile(paths, runId, "s-impl"))?.url ?? "";
      assert.deepEqual(await call(url, token, "report", { status: "done", result: "built by the person" }), { text: WORDS.reported, isError: false });
    });
    const state = readState(paths, runId);
    assert.equal(state?.result, "built by the person");
    assert.equal(prompts.length, 1, "no continuation went to impl's program");
    const turns = (state?.agents ?? []).filter((agent) => agent.label === "impl");
    assert.equal(turns.length, 2, `impl has its asking turn and the turn the report ended: ${JSON.stringify(turns)}`);
    assert.match(turns[0]!.prompt ?? "", /Build it\./, "the asking turn keeps the prompt its program got");
    assert.equal(turns[1]!.prompt, undefined, "the turn that sent nothing records no prompt");
    assert.equal(turns[1]!.status, "done");
  });
});
