// The step machine with agent steps, on the fakes with a real worker process (design 5.2, 6.3, 6.4,
// 6.9 and 6.10): a run of two steps on two programs, what an entry's folder holds, the usage an
// entry sums, the variables of a turn, a step prompt that drops the note, a step kind the engine
// does not build yet, the refusal of start and tell, the .sous/.gitignore of the run's folder, and
// the world's check of the fakes' rules.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { entryDir, readEntry } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/dispatch.js";
import type { PlanStep } from "../src/plan.js";
import { agent, exit, plan } from "./helpers/plan.js";
import { git, handoff, promptOf, repliesOf, world, type FakeRule } from "./helpers/world.js";

const CONTINUE = "Continue, or call handoff when this step's work is done.";

test("two steps, Claude then Codex, run to done, and the second step's note holds the first's message", async (t) => {
  const w = world(t, [
    { match: "Write the draft", program: "claude", calls: [handoff("The draft is in draft.md.")] },
    { match: "Review the draft", program: "codex", calls: [handoff("The draft reads well.")] },
  ]);
  const p = plan("draft-review", [agent("draft", "Write the draft.", { exits: [exit("review")] }), agent("review", "Review the draft.", { harness: "codex" })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });

  assert.equal(await w.settled(id), "done");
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
  assert.equal(await w.settled(id), "done");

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
  assert.equal(await w.settled(id), "done");

  const file = readEntry(w.run(id), "work.1")!;
  assert.equal(file.turns, 2);
  assert.deepEqual(file.usage, { input: 240, output: 60, cacheRead: 0, cacheWrite: 0, total: 300 });
});

test("a turn's environment has SOUS_RUN_ID and SOUS_ENTRY", async (t) => {
  const w = world(t, [{ match: "Do the work", calls: [handoff("Done.")], run: `printf '%s|%s' "$SOUS_RUN_ID" "$SOUS_ENTRY" > .sous/env.txt` }]);
  const { id } = startRun(w.home, plan("one", [agent("work", "Do the work.")]), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.equal(readFileSync(join(w.record(id).folder, ".sous", "env.txt"), "utf8"), `${id}|work.1`);
});

test("a Codex step whose prompt is a slash command that drops the note gets the note as a turn of its own, then runs the command", async (t) => {
  const w = world(t, [
    { match: "^You are in the step tidy of the workflow one\\.", program: "codex", calls: [] },
    { match: "^Continue, or call handoff", program: "codex", calls: [handoff("Compacted.")] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("tidy", "/compact", { harness: "codex" })]), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const log = w.log();
  const noted = log.findIndex((line) => line.prompt?.startsWith("You are in the step tidy of the workflow one."));
  const compact = log.findIndex((line) => line.compact === true);
  const after = log.findIndex((line) => line.prompt === CONTINUE);
  assert.ok(noted >= 0, "the note reached the session as a turn of its own");
  assert.ok(!log[noted]!.prompt!.includes("/compact"));
  assert.ok(compact > noted && after > compact, "the command ran after the note, and the step went on after it");
  assert.deepEqual(w.turns().map(promptOf).slice(1), [CONTINUE]);
});

test("a turn that fails in a branch of a parallel step, at any depth, fails the run with its reason", async (t) => {
  const w = world(t, [
    { match: "Write the draft", calls: [handoff("The draft is in draft.md.")] },
    { match: "Do a\\.$", calls: [], fail: "The model is overloaded." },
  ]);
  // The parallel step is the first step of a nested workflow, so its branch's failure fails the run from two frames down.
  const fan: PlanStep = { kind: "parallel", id: "fan", exits: [exit("done")], inputs: [], branches: [{ id: "a", plan: plan("a", [agent("a", "Do a.")]) }] };
  const nested: PlanStep = { kind: "workflow", id: "nested", exits: [exit("done")], inputs: [], plan: plan("inner", [fan]) };
  const { id } = startRun(w.home, plan("two", [agent("draft", "Write the draft.", { exits: [exit("nested")] }), nested]), { project: w.projectDir });
  assert.equal(await w.settled(id), "failed");
  const reason = "nested.1/fan.1/a/a.1: API Error: 500 The model is overloaded. (failed)";
  assert.equal(w.record(id).reason, reason);
  const statuses = readEvents(w.run(id)).flatMap((event) => (event.kind === "status" ? [[event.status, event.reason]] : []));
  assert.deepEqual(statuses, [["failed", reason]]);

  const first = startRun(w.home, plan("first", [fan]), { project: w.projectDir }).id;
  assert.equal(await w.settled(first), "failed");
  assert.equal(w.record(first).reason, "fan.1/a/a.1: API Error: 500 The model is overloaded. (failed)");
  assert.deepEqual(w.turns().map(promptOf), ["Write the draft.", "Do a.", "Do a."]);
});

test("start and tell are refused, since the steps allow no helpers yet, and the turn goes on", async (t) => {
  const w = world(t, [
    {
      match: "Write the draft",
      calls: [{ tool: "start", args: { name: "scout", prompt: "Look around." } }, { tool: "tell", args: { helper: "scout", message: "Hurry." } }, handoff("I wrote it myself.")],
    },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("draft", "Write the draft.")]), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  const refusal = "This step does not allow helpers. Do the side task yourself.";
  assert.deepEqual(repliesOf(w.turns()[0]!.calls).slice(0, 2), [
    [false, refusal],
    [false, refusal],
  ]);
  assert.equal(repliesOf(w.turns()[0]!.calls)[2]![0], true);
  assert.equal(w.record(id).result, "I wrote it myself.");
});

test("the run's folder gets a .sous/.gitignore that keeps the notes, the saved files and itself out of git, unless the project has one", async (t) => {
  const w = world(t, [{ match: "Write the draft", calls: [handoff("Done.")] }]);
  // The world keeps .sous/ out of git for every test. This test needs the run's own file to do it.
  writeFileSync(join(w.projectDir, ".git", "info", "exclude"), ".claude/\n.codex/\n");
  const { id } = startRun(w.home, plan("one", [agent("draft", "Write the draft.")]), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  const folder = w.record(id).folder;
  assert.equal(readFileSync(join(folder, ".sous", ".gitignore"), "utf8"), "notes.md\nout/\n.gitignore\n");
  assert.ok(existsSync(join(folder, ".sous", "notes.md")));
  mkdirSync(join(folder, ".sous", "out"), { recursive: true });
  writeFileSync(join(folder, ".sous", "out", "report.md"), "A report.\n");
  assert.equal(git(folder, "status", "--porcelain", "--untracked-files=all"), "", "git sees nothing in .sous");

  mkdirSync(join(w.projectDir, ".sous"));
  writeFileSync(join(w.projectDir, ".sous", ".gitignore"), "notes.md\n");
  git(w.projectDir, "add", ".sous/.gitignore");
  git(w.projectDir, "commit", "--quiet", "-m", "Ignore the notes");
  const own = startRun(w.home, plan("one", [agent("draft", "Write the draft.")]), { project: w.projectDir }).id;
  assert.equal(await w.settled(own), "done");
  assert.equal(readFileSync(join(w.record(own).folder, ".sous", ".gitignore"), "utf8"), "notes.md\n");
});

test("every fake rule lists its calls, and the world refuses a rule without them", (t) => {
  const missing = { match: "anything" } as unknown as FakeRule;
  assert.throws(() => world(t, [missing]), /has no calls/);
  const w = world(t, []);
  assert.throws(() => w.rules([missing]), /has no calls/);
  assert.ok(!existsSync(join(w.dir, "fake.log")));
});
