// The note a member reads with a message from its helper, section 5.4 of
// docs/features/dynamic-workflows/DESIGN.md. sous derives it when the turn starts, from the message
// and the helper's record: how the helper ended and its run, the branch of a helper in a worktree,
// the command that answers a question, a message of the member's that the helper never read, and
// one count line of the member's helpers that still work. The prompt stays the helper's own text,
// the note still ends with "The message below is from <name>.", and an earlier message keeps its
// header.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, helpersBy, recordOf, release, runOf, sousAs, start, startCall, startedHelper, turnOn, turnsOf, waitFor, workflowText, world } from "./helpers/world.js";

test("each ending a helper sends comes with a note that names the helper, its run, and the member's helpers that still work", async (t) => {
  const proposal = (name: string) => `The proposal is in proposals/${name}.md.`;
  const w = world(t, [
    {
      system: "You are agent,",
      match: "^Ask for three proposals\\.$",
      calls: ["p-opus", "p-sonnet", "p-codex"].map((name) => startCall({ name, prompt: "Write a proposal." })),
      answer: "Started three.",
    },
    { system: "You are agent,", match: "^The proposal is in proposals/(opus|sonnet)\\.md\\.$", calls: [], answer: "Waiting for the others." },
    { system: "You are agent,", match: "^The proposal is in proposals/codex\\.md\\.$", calls: [handoff("All three proposals are in.")], answer: "Done." },
    ...["opus", "sonnet", "codex"].map((name) => ({ system: `You are p-${name},`, hold: name, calls: [handoff(proposal(name))], answer: "Done." })),
  ]);
  const id = await start(w, "Ask for three proposals.");
  const ids = await helpersBy(w, id, 3);

  // The helpers end one at a time, sonnet, opus, then codex, each once the agent read the one before.
  release(w, "sonnet");
  const sonnet = await turnOn(w, proposal("sonnet"));
  release(w, "opus");
  const opus = await turnOn(w, proposal("opus"));
  release(w, "codex");
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "All three proposals are in.");
  const codex = await turnOn(w, proposal("codex"));

  // Claude Code gets the note as a text of its own, with a blank line after it, and the helper's result alone as the prompt.
  assert.deepEqual(sonnet.texts, [
    `The helper p-sonnet, run ${ids["p-sonnet"]}, is done. 2 of your 3 helpers still work: p-opus, p-codex. The message below is from p-sonnet.\n\n`,
    proposal("sonnet"),
  ]);
  assert.deepEqual(opus.texts, [`The helper p-opus, run ${ids["p-opus"]}, is done. 1 of your 3 helpers still works: p-codex. The message below is from p-opus.\n\n`, proposal("opus")]);
  assert.deepEqual(codex.texts, [`The helper p-codex, run ${ids["p-codex"]}, is done. No helper of yours still works. The message below is from p-codex.\n\n`, proposal("codex")]);
  assert.deepEqual(
    readMessages(runOf(w, id))
      .filter((m) => m.from.startsWith("p-"))
      .map((m) => [m.from, m.text]),
    [
      ["p-sonnet", proposal("sonnet")],
      ["p-opus", proposal("opus")],
      ["p-codex", proposal("codex")],
    ],
    "the messages keep the helpers' own words, and nothing of the note is stored",
  );
});

test("a failed helper's note says it failed, and a helper in a worktree of its own names its branch and folder", async (t) => {
  const w = world(t, [
    {
      system: "You are agent,",
      match: "^Survey the parsers\\.$",
      calls: [startCall({ name: "p-tree", prompt: "Survey the new parser.", place: "worktree" }), startCall({ name: "p-bad", prompt: "Survey the old parser." })],
      answer: "Started two.",
    },
    { system: "You are agent,", match: "^The helper p-bad failed: ", calls: [], answer: "Waiting for p-tree." },
    { system: "You are agent,", match: "^The new parser is fine\\.$", calls: [handoff("Surveyed.")], answer: "Done." },
    { system: "You are p-tree,", hold: "tree", calls: [handoff("The new parser is fine.")], answer: "Done." },
    { system: "You are p-bad,", fail: "The model is overloaded." },
  ]);
  const id = await start(w, "Survey the parsers.");
  const ids = await helpersBy(w, id, 2);
  await w.until("p-bad to fail", () => recordOf(w, ids["p-bad"]!).status === "failed");
  const failure = `The helper p-bad failed: ${recordOf(w, ids["p-bad"]!).reason}`;
  const failed = await turnOn(w, failure);
  release(w, "tree");
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const done = await turnOn(w, "The new parser is fine.");

  assert.deepEqual(failed.texts, [`The helper p-bad, run ${ids["p-bad"]}, failed. 1 of your 2 helpers still works: p-tree. The message below is from p-bad.\n\n`, failure]);
  const tree = recordOf(w, ids["p-tree"]!);
  assert.equal(tree.branch, `sous/${tree.id}`, "p-tree works on a branch of its own");
  assert.deepEqual(done.texts, [
    `The helper p-tree, run ${tree.id}, is done. It worked on the branch ${tree.branch} in ${tree.folder}. No helper of yours still works. The message below is from p-tree.\n\n`,
    "The new parser is fine.",
  ]);
});

test("a helper's question comes with the command that answers it, and the count says the helper waits for the answer", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Which database\\?$", calls: [], answer: "Thinking it over." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Which database?", "person")], answer: "Asked." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  const asked = await turnOn(w, "Which database?");
  assert.deepEqual(asked.texts, [
    `The helper migrator, run ${helper.id}, asks the question below and waits for your answer. Answer with: sous tell ${helper.id} "<answer>". If only the person can answer, ask them with handoff, then pass the answer on. Your one helper still works: migrator. migrator waits for your answer. The message below is from migrator.\n\n`,
    "Which database?",
  ]);
});

test("in a hands-off run, the question note of a helper with two members names the member that asks, and says to decide", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Fix the build\\.$", calls: [startCall({ name: "fix-loop" })], answer: "Started the fix loop." },
    { system: "You are agent,", match: "^Which test is flaky\\?$", calls: [], answer: "Thinking it over." },
    { system: "You are fixer,", match: "^Fix the flaky test\\.$", calls: [handoff("Which test is flaky?", "person")], answer: "Asked." },
  ]);
  w.workflow("fix-loop", workflowText(["start: fixer", "team:", "  fixer:", "    to: [checker]", "  checker:", "    to: [done]"], "Fix the flaky test."));
  const id = await start(w, "--hands-off", "Fix the build.");
  const helper = await startedHelper(w, id);
  const asked = await turnOn(w, "Which test is flaky?");
  assert.deepEqual(asked.texts, [
    `The helper fix-loop, run ${helper.id}, asks the question below and waits for your answer. Answer with: sous tell ${helper.id} fixer "<answer>". Nobody else answers in this run, so decide, write what you assumed in the notes, and answer. Your one helper still works: fix-loop. fix-loop waits for your answer. The message below is from fix-loop.\n\n`,
    "Which test is flaky?",
  ]);
});

test("messages from two helpers in one turn each get their sentences, the earlier one before its header, and the count comes once at the end", async (t) => {
  const w = world(t);
  w.rules([
    // The agent's first turn waits in a command until the test lets it go, so both results wait for its next turn.
    {
      system: "You are agent,",
      match: "^Split the work\\.$",
      calls: [startCall({ name: "a", prompt: "Part A." }), startCall({ name: "b", prompt: "Part B." })],
      run: waitFor(w, "go-agent"),
      answer: "Started two.",
    },
    { system: "You are agent,", match: "^B's result\\.$", calls: [handoff("Both parts are done.")], answer: "Done." },
    { system: "You are a,", match: "^Part A\\.$", calls: [handoff("A's result.")], answer: "Done." },
    { system: "You are b,", match: "^Part B\\.$", hold: "go-b", calls: [handoff("B's result.")], answer: "Done." },
  ]);
  const id = await start(w, "Split the work.");
  const ids = await helpersBy(w, id, 2);
  const sent = (from: string) => readMessages(runOf(w, id)).some((m) => m.from === from);
  await w.until("a's result to reach the agent's thread", () => sent("a"));
  release(w, "go-b");
  await w.until("b's result to reach the agent's thread", () => sent("b"));
  release(w, "go-agent");
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Both parts are done.");

  const turns = turnsOf(w.turns(), "agent");
  assert.equal(turns.length, 2, "the brief's turn, then one turn with both results");
  assert.deepEqual(turns[1]!.texts, [
    `The helper a, run ${ids.a}, is done.\n\nAn earlier message to you, from a:\n\nA's result.\n\n---\n\nThe helper b, run ${ids.b}, is done. No helper of yours still works. The message below is from b.\n\n`,
    "B's result.",
  ]);
});

test("a helper stopped with a message of the member's unread names the message, and one resumed before the turn works again", async (t) => {
  // More than 200 characters, so the note quotes its first 200.
  const long = `Use Postgres 17, not MySQL. ${"Keep the audit tables as they are, and move the rest in batches of a thousand rows. ".repeat(3)}`;
  assert.ok(long.length > 200);
  const stopped = "The helper migrator was stopped before it sent a result.";
  for (const resumeFirst of [false, true]) {
    const w = world(t);
    w.rules([
      {
        system: "You are agent,",
        match: "^Migrate the database\\.$",
        calls: [startCall({ name: "migrator", prompt: "Move the tables." })],
        run: waitFor(w, "go-agent"),
        answer: "Started a migrator.",
      },
      { system: "You are agent,", match: `^${stopped}$`, calls: [handoff("Stopped the migration.")], answer: "Done." },
      { system: "You are migrator,", hold: "never-made", answer: "Moving." },
    ]);
    const id = await start(w, "Migrate the database.");
    const helper = await startedHelper(w, id);
    await w.until("the migrator to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
    await w.until("the agent's first turn", () => readMembers(runOf(w, id)).agent?.running === true);

    const stop = await w.sous("stop", helper.id);
    assert.equal(stop.code, 0, stop.stdout + stop.stderr);
    const told = await sousAs(w, "agent", id, "tell", helper.id, long);
    assert.equal(told.code, 0, told.stdout + told.stderr);
    if (resumeFirst) {
      const resumed = await w.sous("resume", helper.id);
      assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
    }
    release(w, "go-agent");
    const turn = await turnOn(w, stopped);

    const said = resumeFirst
      ? `The helper migrator, run ${helper.id}, works again. Your one helper still works: migrator.`
      : `The helper migrator, run ${helper.id}, is stopped. sous resume ${helper.id} lets it go on. It ended before it read your message: "${long.slice(0, 200)}" No helper of yours still works.`;
    assert.deepEqual(turn.texts, [`${said} The message below is from migrator.\n\n`, stopped], resumeFirst ? "resumed first" : "left stopped");
    w.close();
  }
});
