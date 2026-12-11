// The step machine with agent steps, on the fakes with a real worker process (design 5.2, 6.3, 6.4
// and 6.10): a run of two steps on two programs, what an entry's folder holds, the usage an entry
// sums, the variables of a turn, and the world's check of the fakes' rules.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { entryDir, readEntry } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/runs.js";
import { agent, exit, plan } from "./helpers/plan.js";
import { handoff, repliesOf, world, type FakeRule, type World } from "./helpers/world.js";

/** Waits until the run is no longer running, and gives its status. */
async function ended(w: World, id: string): Promise<string> {
  try {
    await w.until(`run ${id} to end`, () => w.record(id).status !== "running");
  } catch (error) {
    const log = existsSync(w.run(id).workerLog) ? readFileSync(w.run(id).workerLog, "utf8") : "";
    throw new Error(`${(error as Error).message} The worker's log:\n${log}\nThe record: ${JSON.stringify(w.record(id))}`);
  }
  return w.record(id).status;
}

test("two steps, Claude then Codex, run to done, and the second step's note holds the first's message", async (t) => {
  const w = world(t, [
    { match: "Write the draft", program: "claude", calls: [handoff("The draft is in draft.md.")] },
    { match: "Review the draft", program: "codex", calls: [handoff("The draft reads well.")] },
  ]);
  const p = plan("draft-review", [agent("draft", "Write the draft.", { exits: [exit("review")] }), agent("review", "Review the draft.", { harness: "codex" })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });

  assert.equal(await ended(w, id), "done");
  const record = w.record(id);
  assert.equal(record.result, "The draft reads well.");
  assert.equal(record.place, "worktree");

  const turns = w.turns();
  assert.deepEqual(
    turns.map((line) => line.program),
    ["claude", "codex"],
  );
  assert.match(turns[1]!.prompt!, /The draft is in draft\.md\./);
  for (const line of turns) {
    assert.deepEqual(repliesOf(line.calls).map(([accepted]) => accepted), [true]);
    assert.equal(line.calls![0]!.args.to, undefined);
  }
  const kinds = readEvents(w.run(id)).map((event) => event.kind);
  assert.deepEqual(kinds, ["entered", "handoff", "entered", "handoff", "status"]);
});

test("an entry's folder holds input.md, transcript.jsonl and message.md", async (t) => {
  const w = world(t, [{ match: "Write the draft", calls: [handoff("The draft is in draft.md.")] }]);
  const { id } = startRun(w.home, plan("one", [agent("draft", "Write the draft.")]), { project: w.projectDir });
  assert.equal(await ended(w, id), "done");

  const dir = entryDir(w.run(id), "draft.1");
  assert.equal(dir, join(w.run(id).dir, "steps", "draft", "1"));
  assert.match(readFileSync(join(dir, "input.md"), "utf8"), /Write the draft\.$/);
  assert.equal(readFileSync(join(dir, "message.md"), "utf8"), "The draft is in draft.md.");
  const transcript = readFileSync(join(dir, "transcript.jsonl"), "utf8").trim().split("\n");
  assert.ok(transcript.length > 0);
  assert.equal((JSON.parse(transcript[0]!) as { turn: number }).turn, 1);
  const file = readEntry(w.run(id), "draft.1")!;
  assert.equal(file.turns, 1);
  assert.equal(file.exit, "done");
  assert.equal(file.to, "done");
  assert.ok(file.endedAt);
});

test("each turn's usage lands in the entry's entry.json as one sum", async (t) => {
  // Each turn of the fakes that answers spends 120 input tokens and 30 output tokens.
  const w = world(t, [
    { match: "^Continue, or call handoff", program: "codex", calls: [handoff("Done.")] },
    { match: "Do the work", program: "codex", calls: [] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("work", "Do the work.", { harness: "codex" })]), { project: w.projectDir });
  assert.equal(await ended(w, id), "done");

  const file = readEntry(w.run(id), "work.1")!;
  assert.equal(file.turns, 2);
  assert.deepEqual(file.usage, { input: 240, output: 60, cacheRead: 0, cacheWrite: 0, total: 300 });
});

test("a turn's environment has SOUS_RUN_ID and SOUS_ENTRY", async (t) => {
  const w = world(t, [{ match: "Do the work", calls: [handoff("Done.")], run: `printf '%s|%s' "$SOUS_RUN_ID" "$SOUS_ENTRY" > .sous/env.txt` }]);
  const { id } = startRun(w.home, plan("one", [agent("work", "Do the work.")]), { project: w.projectDir });
  assert.equal(await ended(w, id), "done");
  assert.equal(readFileSync(join(w.record(id).folder, ".sous", "env.txt"), "utf8"), `${id}|work.1`);
});

test("every fake rule lists its calls, and the world refuses a rule without them", (t) => {
  const missing = { match: "anything" } as unknown as FakeRule;
  assert.throws(() => world(t, [missing]), /has no calls/);
  const w = world(t, []);
  assert.throws(() => w.rules([missing]), /has no calls/);
  assert.ok(!existsSync(join(w.dir, "fake.log")));
});
