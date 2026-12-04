// The user stories of step 1, "the loop", in docs/features/teams/DESIGN.md: 1 to 4 and 16. Each runs
// the real sous2 command against the fake programs and checks what a person would see.

import assert from "node:assert/strict";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { readMessages, runPaths } from "../src/store.js";
import { handoff, world, type World } from "./helpers/world.js";

const CONTINUE = "Continue, or hand off when you are done.";

/** The run's messages as [seq, from, to, text] rows. */
function thread(w: World, id: string): Array<[number, string, string, string]> {
  return readMessages(runPaths(homePaths(w.home), id)).map((m) => [m.seq, m.from, m.to, m.text]);
}

/** Starts a run with --wait --json and gives what it printed. */
async function runToEnd(w: World, ...args: string[]): Promise<{ id: string; status: string; result?: string; reason?: string }> {
  const ran = await w.sous2("run", "--wait", "--json", ...args);
  assert.equal(ran.code, 0, `sous2 run failed.\nstdout:\n${ran.stdout}\nstderr:\n${ran.stderr}`);
  return JSON.parse(ran.stdout) as { id: string; status: string; result?: string };
}

test("story 1: a prompt alone runs one session to its handoff to done, and the prompt reaches the program as typed", async (t) => {
  const prompt = `Fix the flaky date test in "src/date.ts": it fails after 23:00 when $TZ is set.`;
  const w = world(t, [{ match: "flaky date test", calls: [handoff("Fixed: the test now pins the clock.")], answer: "Handed off." }]);

  const started = await w.sous2("run", prompt);
  assert.equal(started.code, 0, started.stderr);
  const id = started.stdout.trim();
  assert.match(id, /^\S+$/, "sous2 run prints the run's id alone");

  const waited = await w.sous2("wait", id);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.stdout.trim(), "Fixed: the test now pins the clock.");

  const turns = w.turns();
  assert.equal(turns.length, 1);
  assert.equal(turns[0]!.prompt, prompt, "the prompt is the brief, exactly as typed");
  assert.equal(turns[0]!.texts, undefined, "the first turn has no note");
  assert.notEqual(turns[0]!.calls?.[0]?.reply?.isError, true, "the handoff was accepted");

  // A new worktree, on a branch of the run's own, that stays when the run ends.
  const folder = join(w.home, "worktrees", id);
  assert.ok(existsSync(folder));
  assert.equal(realpathSync(turns[0]!.cwd!), realpathSync(folder));
  assert.equal(w.git(folder, "branch", "--show-current"), `sous2/${id}`);

  assert.deepEqual(thread(w, id), [
    [1, "person", "agent", prompt],
    [2, "agent", "done", "Fixed: the test now pins the clock."],
  ]);
  const status = JSON.parse((await w.sous2("status", id, "--json")).stdout) as { status: string; result: string };
  assert.equal(status.status, "done");
  assert.equal(status.result, "Fixed: the test now pins the clock.");
});

test("story 2: a team from two names passes the work down the chain and ends", async (t) => {
  const w = world(t, [
    { system: "You write code that passes the tests", calls: [handoff("Implemented the fix in src/date.ts.")], answer: "Passed it on." },
    { system: "You review changes", calls: [handoff("Approved: the fix is right.")], answer: "Done." },
  ]);
  w.agent("implementer", "---\nname: implementer\nmodel: inherit\n---\nYou write code that passes the tests.\n");
  w.agent("reviewer", "---\nname: reviewer\n---\nYou review changes and send back blockers.\n");

  const run = await runToEnd(w, "--team", "implementer,reviewer", "Fix the date bug");
  assert.equal(run.status, "done");
  assert.equal(run.result, "Approved: the fix is right.");

  const [implementer, reviewer] = w.turns();
  assert.equal(w.turns().length, 2);
  assert.equal(implementer!.prompt, "Fix the date bug");
  assert.match(implementer!.system ?? "", /You write code that passes the tests/);
  assert.match(reviewer!.system ?? "", /You review changes and send back blockers/);
  assert.notEqual(reviewer!.sessionId, implementer!.sessionId);
  // The reviewer's prompt is the implementer's message, and its note holds the brief and the sender.
  assert.equal(reviewer!.texts?.at(-1), "Implemented the fix in src/date.ts.");
  assert.match(reviewer!.prompt!, /Fix the date bug/);
  assert.match(reviewer!.prompt!, /implementer/);

  assert.deepEqual(thread(w, run.id), [
    [1, "person", "implementer", "Fix the date bug"],
    [2, "implementer", "reviewer", "Implemented the fix in src/date.ts."],
    [3, "reviewer", "done", "Approved: the fix is right."],
  ]);
});

test("story 3: the reviewer hands back, the implementer answers in its session, and a fresh reviewer finishes in a new one", async (t) => {
  const w = world(t, [
    { system: "You implement", match: "^Fix the parser bug\\.", calls: [handoff("First try: the parser skips blank lines.")], answer: "ok" },
    { system: "You review", match: "First try", calls: [handoff("Add a test for empty input.", "implementer")], answer: "ok" },
    { system: "You implement", match: "Add a test for empty input", calls: [handoff("Added the test for empty input.")], answer: "ok" },
    { system: "You review", match: "Added the test", calls: [handoff("Approved.", "done")], answer: "ok" },
  ]);
  w.agent("implementer", "You implement what the brief asks.\n");
  w.agent("reviewer", "You review the change.\n");
  w.workflow(
    "review-loop",
    [
      "---",
      "name: review-loop",
      "inputs:",
      "  bug: { type: string, required: true }",
      "start: implementer",
      "team:",
      "  implementer:",
      "    to: [reviewer]",
      "  reviewer:",
      "    fresh: true",
      "    to:",
      "      implementer: {}",
      "      done: {}",
      "---",
      "Fix {{bug}}. Keep the change small.",
      "",
    ].join("\n"),
  );

  const run = await runToEnd(w, "review-loop", "--bug", "the parser bug");
  assert.equal(run.result, "Approved.");

  const turns = w.turns();
  assert.equal(turns.length, 4);
  const [first, review1, second, review2] = turns;
  assert.equal(first!.prompt, "Fix the parser bug. Keep the change small.", "the brief with its input filled in");
  // The implementer answers in the same session, and is not given the brief again.
  assert.equal(second!.sessionId, first!.sessionId);
  assert.equal(second!.texts?.at(-1), "Add a test for empty input.");
  assert.doesNotMatch(second!.prompt!, /Keep the change small/);
  // The fresh reviewer starts a new session for each handoff, and each new session gets the brief.
  assert.notEqual(review2!.sessionId, review1!.sessionId);
  assert.equal(review2!.texts?.at(-1), "Added the test for empty input.");
  assert.match(review2!.prompt!, /Fix the parser bug\. Keep the change small\./);

  assert.deepEqual(
    thread(w, run.id).map(([seq, from, to]) => [seq, from, to]),
    [
      [1, "person", "implementer"],
      [2, "implementer", "reviewer"],
      [3, "reviewer", "implementer"],
      [4, "implementer", "reviewer"],
      [5, "reviewer", "done"],
    ],
  );
});

test("story 4: a route's command fails, the agent gets its output in the same turn, fixes it, and the handoff goes through", async (t) => {
  const check = "test -f fixed.txt && echo 'checks passed: 12 tests' || { echo 'fixed.txt is missing'; exit 1; }";
  const w = world(t, [
    {
      system: "You implement",
      calls: [handoff("Ready for review."), { tool: "Write", args: { file_path: "fixed.txt", content: "fixed\n" } }, handoff("Ready for review, with fixed.txt.")],
      answer: "ok",
    },
    { system: "You review", calls: [handoff("Approved.")], answer: "ok" },
  ]);
  w.agent("implementer", "You implement what the brief asks.\n");
  w.agent("reviewer", "You review the change.\n");
  w.workflow(
    "gated",
    ["---", "start: implementer", "team:", "  implementer:", "    to:", `      reviewer: { run: "${check.replaceAll('"', '\\"')}" }`, "  reviewer:", "    to: [done]", "---", "Write fixed.txt.", ""].join("\n"),
  );

  const run = await runToEnd(w, "gated");
  assert.equal(run.result, "Approved.");

  const turns = w.turns();
  assert.equal(turns.length, 2, "one implementer turn, one reviewer turn");
  const [implementer, reviewer] = turns;
  const calls = implementer!.calls!;
  assert.equal(calls[0]!.reply?.isError, true, "the first handoff is refused while the command fails");
  assert.match(calls[0]!.reply?.text ?? "", /fixed\.txt is missing/);
  assert.notEqual(calls[2]!.reply?.isError, true, "the second handoff goes through");

  // The reviewer's prompt is the message with the command's output below it.
  const prompt = reviewer!.texts?.at(-1) ?? "";
  assert.ok(prompt.startsWith("Ready for review, with fixed.txt."), prompt);
  assert.ok(prompt.indexOf("checks passed: 12 tests") > prompt.indexOf("Ready for review, with fixed.txt."), prompt);

  const messages = readMessages(runPaths(homePaths(w.home), run.id));
  assert.deepEqual(
    messages.map((m) => [m.from, m.to, m.text]),
    [
      ["person", "implementer", "Write fixed.txt."],
      ["implementer", "reviewer", "Ready for review, with fixed.txt."],
      ["reviewer", "done", "Approved."],
    ],
  );
  assert.equal(messages[1]!.command?.code, 0);
  assert.match(messages[1]!.command?.output ?? "", /checks passed: 12 tests/);

  // The short thread shows the failed command and the one that passed, one line each.
  const status = await w.sous2("status", run.id);
  assert.equal(status.code, 0, status.stderr);
  assert.match(status.stdout, /^ {3}implementer -> reviewer: the command `.*` failed with exit code 1$/m);
  assert.match(status.stdout, /^#2 implementer -> reviewer \(the command passed\): Ready for review, with fixed\.txt\.$/m);
});

test("story 16: a turn that ends without a handoff is continued in the same session, and nothing is passed on until the handoff", async (t) => {
  const w = world(t, [
    { match: "^Write the summary\\.$", calls: [], answer: "I am still reading the code." },
    { match: "^Continue, or hand off when you are done\\.$", calls: [handoff("The summary is in SUMMARY.md.")], answer: "ok" },
  ]);

  const run = await runToEnd(w, "Write the summary.");
  assert.equal(run.result, "The summary is in SUMMARY.md.");

  const turns = w.turns();
  assert.equal(turns.length, 2);
  assert.equal(turns[1]!.prompt, CONTINUE);
  assert.equal(turns[1]!.sessionId, turns[0]!.sessionId, "the same session");
  // The text of the silent turn reached nobody.
  assert.deepEqual(thread(w, run.id), [
    [1, "person", "agent", "Write the summary."],
    [2, "agent", "done", "The summary is in SUMMARY.md."],
  ]);
});
