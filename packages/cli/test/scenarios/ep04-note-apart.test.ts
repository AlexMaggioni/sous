// Engine-protocol scenario 4, a plain step with a note. A step with a plain prompt fails once, so
// the run pauses, and `sous resume --note "Keep it short."` runs it again. The note goes to the
// program as a text of its own before the prompt, and the prompt stays as the script wrote it,
// where before the note was added to the prompt's text. The run records both: the prompt in the
// call's agent entry, the note in its journal row.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { fakeWorld, type FakeWorld } from "../helpers/fake-world.js";
import { sentCalls } from "../helpers/sent.js";

const PROMPT = "Add the two numbers in calc.js.";
const NOTE = "Keep it short.";
const REPORT = "Report on the task you were given.";

const workflow = (model: string) => `export const meta = { name: 'plain', description: 'A plain step' }
return await agent(${JSON.stringify(PROMPT)}, { label: 'adder', model: '${model}' })`;

/** Poll the run until its worker has ended with the run paused, or 30 seconds pass. The worker
 *  clears its pid last. */
async function paused(world: FakeWorld, runId: string): Promise<void> {
  const ended = () => listRecords(world.paths).find((record) => record.runId === runId)?.pid === undefined;
  for (let i = 0; i < 600; i++) {
    if (readState(world.paths, runId)?.status === "paused" && ended()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting for the run to pause on the failed step: it is ${readState(world.paths, runId)?.status}`);
}

for (const [program, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-fake"],
] as const) {
  describe(`a plain step resumed with a note on the fake ${program}`, () => {
    it("gets the prompt as written and the note apart", async (t) => {
      const world = fakeWorld(t, {
        config: { retries: 0 },
        rules: [
          { match: PROMPT.replaceAll(".", "\\."), times: 1, fail: "broken" },
          { match: `^${REPORT}`, answer: "Added." },
          { answer: "Done." },
        ],
      });
      world.workflow("plain", workflow(model));
      const started = await world.sous("run", "plain", "--json");
      assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
      const runId = (JSON.parse(started.stdout) as { runId: string }).runId;
      await paused(world, runId);
      const failed = world.log().filter((line) => line.prompt !== undefined);
      assert.deepEqual(failed.map((line) => [line.prompt, line.rule]), [[PROMPT, 0]], "the step failed once on the fake, with no note");
      const before = failed.length;

      const resumed = await world.sous("resume", runId, "--note", NOTE, "--wait", "--json");

      assert.equal(resumed.code, 0, `${resumed.stdout}\n${resumed.stderr}`);
      assert.equal(readState(world.paths, runId)?.status, "completed");
      const calls = sentCalls(world.paths, runId);
      assert.equal(calls.length, 1, JSON.stringify(calls));
      assert.deepEqual(calls[0], { index: calls[0]!.index, label: "adder", prompt: PROMPT, note: NOTE });

      // The program got the note as a text of its own, then the prompt as written.
      const [work] = world.log().filter((line) => line.prompt !== undefined).slice(before);
      assert.deepEqual(work!.texts, [NOTE, PROMPT]);
    });
  });
}
