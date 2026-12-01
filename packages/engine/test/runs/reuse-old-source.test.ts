import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { createRun } from "../../src/runs/launch.js";
import { loadRecord } from "../../src/runs/records.js";
import { readState } from "../../src/runs/store.js";
import { runWorker } from "../../src/runs/worker.js";
import type { AgentRunner } from "../../src/steps/agent-runner.js";
import { boom, quiet, setup } from "./fixture.js";
import { PERSON } from "../../src/testing.js";
import { reporting } from "../helpers/runners.js";

// A reuse run that pauses, then resumes. Its source's steps after the pause wait in the seed, and
// replay on the resume.

const three = (b: string) => `export const meta = { name: 'three', description: 'three steps' }
const a = await agent('A', { label: 'a' })
const b = await agent('${b}', { label: 'b' })
const c = await agent('C', { label: 'c' })
return [a, b, c]`;

/** A journal row as its index, its status and its result. A step runs until done, so its row holds
 *  the status object its turn gave. */
const rowText = (row: { index: number; result?: unknown }) => {
  const { status, result } = row.result as { status: string; result: unknown };
  return `${row.index}:${status}:${String(result)}`;
};

async function pauseThenResume(): Promise<{ first: string[]; journal: string[]; second: string[] }> {
  const { paths, projectDir } = setup({ three: three("B") }, { retries: 0 });
  let failB2 = true;
  const prompts: string[] = [];
  const runner = {
    async run(prompt: string) {
      prompts.push(prompt);
      if (prompt === "B2" && failB2) throw boom();
      return `${prompt} done`;
    },
  } as unknown as AgentRunner;
  const source = createRun(paths, { who: PERSON, workflow: "three", projectDir, inputs: {} });
  await runWorker(source.runId, "start", { paths, inner: reporting(runner), pollMs: 20, log: quiet });
  assert.equal(readState(paths, source.runId)?.status, "completed");

  writeFileSync(join(projectDir, ".sous", "workflows", "three.js"), three("B2"));
  const reuse = createRun(paths, { who: PERSON, workflow: "three", projectDir, inputs: {}, reuseFrom: loadRecord(paths, source.runId)! });
  let mark = prompts.length;
  await runWorker(reuse.runId, "start", { paths, inner: reporting(runner), pollMs: 20, log: quiet });
  assert.equal(readState(paths, reuse.runId)?.status, "paused");
  const first = prompts.slice(mark);
  const journal = (readState(paths, reuse.runId)?.journal ?? []).map(rowText).sort();

  failB2 = false;
  mark = prompts.length;
  await runWorker(reuse.runId, "resume", { paths, inner: reporting(runner), pollMs: 20, log: quiet });
  assert.equal(readState(paths, reuse.runId)?.status, "completed");
  return { first, journal, second: prompts.slice(mark) };
}

it("a paused reuse of a source with call rows replays the source's later step on resume", async () => {
  const { first, journal, second } = await pauseThenResume();
  assert.deepEqual(first, ["B2"]);
  assert.deepEqual(journal, ["0:done:A done"], "C waits in the seed");
  assert.deepEqual(second, ["B2"]);
});
