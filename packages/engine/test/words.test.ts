// What an agent reads (design 5.1 and 5.2), as whole strings: the system lines, the note of an
// entry in each of its shapes, and the prompts that make a turn go on. The parts on files come with
// the ticket that adds them.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTINUE, CONTINUE_TASK, capReason, entryNote, notYet, systemLines } from "../src/words.js";

const LINES = [
  "You work in a sous workflow run. The run moves through steps, and you do the work of one step at a time.",
  "Each step's task comes as a message. Before the task, sous says which step it is, what the step received, the files to read, the files to save and the step's exits.",
  "The MCP server sous gives you these tools:",
  "- mcp__sous__handoff(message, to): leave the step once its work is done and its files are saved. The text of your turn is not passed on. The message is all the next step gets, with the files you saved. Call it once, then end your turn.",
  "- mcp__sous__ask(question): ask the person who started the run, then end your turn. The answer comes as your next message. Ask only what you cannot decide yourself.",
  "- mcp__sous__start(name, prompt) and mcp__sous__tell(helper, message): start a helper for a side task and write to one you started, in a step whose message says you may. A helper's result and its questions come to you as messages. To wait for them, end your turn without a handoff.",
  "Only you call these tools. A subagent of yours never does.",
  "The notes file of the run is /work/app/.sous/notes.md. Write your decisions and assumptions there, in one or two lines each, and read what the others wrote.",
];

test("the system lines are the design's", () => {
  assert.equal(systemLines("/work/app"), LINES.join("\n"));
});

test("a hands-off run says nobody answers in place of the ask line", () => {
  const lines = [...LINES];
  lines[4] = "Nobody answers questions in this run. Decide yourself and write what you assumed in the notes file.";
  assert.equal(systemLines("/work/app", { handsOff: true }), lines.join("\n"));
});

test("a Codex session in a git repository gets the lines on escalated commands", () => {
  assert.equal(
    systemLines("/work/app", { codexGit: { linked: true, branch: "sous/r1" } }),
    [
      ...LINES,
      "Codex's sandbox lets you write the folder you work in but not its git data, which lies outside the worktree. Ask for escalated permissions on the first try of each git command that writes, such as git add, commit, branch, tag, stash or rebase. Codex's reviewer judges each such request. The folder you work in is on the branch sous/r1.",
      "A sous command from your shell needs escalated permissions too, since it calls the sous server on this machine.",
    ].join("\n"),
  );
  assert.match(systemLines("/work/app", { codexGit: { linked: false } }), /which Codex keeps read-only\. .* The folder you work in has a detached HEAD, on no branch\.\n/);
});

test("the first entry of a new session gets the context, and nothing received", () => {
  assert.equal(
    entryNote({ context: "The repository is a cache library.", workflow: "ticket", step: "plan", n: 1, exits: [{ name: "implement", to: "implement" }] }),
    [
      "The context of this run:",
      "",
      "The repository is a cache library.",
      "",
      "---",
      "",
      "You are in the step plan of the workflow ticket. This is entry 1.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It goes to the step implement.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("the example of the design, in a session that has the context", () => {
  assert.equal(
    entryNote({
      workflow: "ticket",
      step: "implement",
      n: 2,
      cap: 3,
      received: { kind: "handoff", step: "decide", message: "The cache test fails when the key is empty. Fix it and add a test for the empty key." },
      exits: [{ name: "review", to: "review" }],
    }),
    [
      "You are in the step implement of the workflow ticket. This is entry 2 of at most 3.",
      "",
      "The step decide handed off to this step with this message:",
      "",
      "The cache test fails when the key is empty. Fix it and add a test for the empty key.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It goes to the step review.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("the last step's exit ends the run", () => {
  assert.equal(
    entryNote({ workflow: "ticket", step: "review", n: 1, received: { kind: "handoff", step: "implement", message: "Done." }, exits: [{ name: "done", to: "done" }] }),
    [
      "You are in the step review of the workflow ticket. This is entry 1.",
      "",
      "The step implement handed off to this step with this message:",
      "",
      "Done.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("several exits are listed, each with its when", () => {
  assert.equal(
    entryNote({
      workflow: "ticket",
      step: "review",
      n: 1,
      exits: [
        { name: "fix", to: "implement", when: "The change has a problem." },
        { name: "done", to: "done" },
      ],
    }),
    [
      "You are in the step review of the workflow ticket. This is entry 1.",
      "",
      "When the work of this step is done, call the tool handoff with your message and one of these exits in `to`:",
      "- fix: The change has a problem.",
      "- done",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("the prompts that make a turn go on, and the reason of a cap", () => {
  assert.equal(CONTINUE, "Continue, or call handoff when this step's work is done.");
  assert.equal(CONTINUE_TASK, "Continue the task.");
  assert.equal(capReason("implement", 3), "The step implement was entered 3 times, its cap.");
  assert.equal(notYet("approval"), "sous cannot run an approval step yet.");
  assert.equal(notYet("workflow"), "sous cannot run a workflow step yet.");
});

test("the reason of a cap of 1 says once, and of a larger cap the number of times", () => {
  assert.equal(capReason("work", 1), "The step work was entered once, its cap.");
  assert.equal(capReason("work", 3), "The step work was entered 3 times, its cap.");
});

test("an entry after an approval gets the exit the person chose, and their note when they wrote one", () => {
  const exits = [{ name: "done", to: "done" }];
  assert.equal(
    entryNote({ workflow: "ticket", step: "implement", n: 1, received: { kind: "approval", step: "approve-plan", exit: "approve" }, exits }),
    [
      "You are in the step implement of the workflow ticket. This is entry 1.",
      "",
      "The person chose the exit approve at the approval step approve-plan.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.equal(
    entryNote({ workflow: "ticket", step: "plan", n: 2, received: { kind: "approval", step: "approve-plan", exit: "rework", note: "Split step 3 in two." }, exits }),
    [
      "You are in the step plan of the workflow ticket. This is entry 2.",
      "",
      "The person chose the exit rework at the approval step approve-plan. Their note:",
      "",
      "Split step 3 in two.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("an entry after a script step gets its code and the last 4000 characters of its output", () => {
  const exits = [{ name: "done", to: "done" }];
  const output = `${"x".repeat(1000)}${"y".repeat(3990)}0123456789`;
  assert.equal(
    entryNote({ workflow: "ticket", step: "fix", n: 1, received: { kind: "script", step: "last-tests", code: 3, output }, exits }),
    [
      "You are in the step fix of the workflow ticket. This is entry 1.",
      "",
      "The script step last-tests exited with code 3. Its output:",
      "",
      `${"y".repeat(3990)}0123456789`,
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.match(entryNote({ workflow: "ticket", step: "fix", n: 1, received: { kind: "script", step: "last-tests", code: 0, output: "" }, exits }), /Its output:\n\n\(none\)\n\n/);
});

test("the handoff scripts follow the exits on the next line, one or several", () => {
  const exits = [{ name: "review", to: "review" }];
  assert.equal(
    entryNote({ workflow: "ticket", step: "implement", n: 1, exits, handoff: [".sous/scripts/tests.sh"] }),
    [
      "You are in the step implement of the workflow ticket. This is entry 1.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It goes to the step review.",
      "When you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.match(
    entryNote({ workflow: "ticket", step: "implement", n: 1, exits, handoff: [".sous/scripts/a.sh", ".sous/scripts/b.sh"] }),
    /It goes to the step review\.\nWhen you call handoff, sous first runs \.sous\/scripts\/a\.sh, then \.sous\/scripts\/b\.sh\. If one fails, you get its output and go on in this turn\.\n\nThe task/,
  );
  assert.match(
    entryNote({ workflow: "ticket", step: "implement", n: 1, exits, handoff: ["lint.sh", "pnpm test", "types.sh --strict"] }),
    /It goes to the step review\.\nWhen you call handoff, sous first runs lint\.sh, then pnpm test, then types\.sh --strict\. If one fails, you get its output and go on in this turn\.\n\nThe task/,
  );
});
