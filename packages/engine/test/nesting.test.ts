// Workflow steps and their child frames, on the fakes with a real worker process (design 7.1, 7.3,
// 8.1, 5.2 part 3 and 17.3): a workflow step runs its nested workflow as a child frame and the step
// after it gets the last step's message and artifacts, two levels deep too, the child's first step
// gets what the workflow step received and its inputs, a question, an approval and a cap inside a
// child are the run's and take the entry's path, a child that ends at an approval with no note
// leaves no message (decision 115), each workflow's agent steps get its own context (decision 114),
// a join opens an entry inside a child and the overseer's session, a kill and a stop inside a child
// go on in the same session after a resume, each entry of a workflow step is a new child frame with
// sessions and caps of its own, and the views show the child frame under the workflow step's entry.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { approveRun, resumeRun, stopRun, tellRun } from "../src/control.js";
import { readEntry, readMessage } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import { joinOf } from "../src/join.js";
import { alive } from "../src/lock.js";
import type { Output } from "../src/plan.js";
import { startRun } from "../src/dispatch.js";
import { shownStatus } from "../src/runs.js";
import { readState } from "../src/store.js";
import { runRows, runView } from "../src/views.js";
import { agent, approval, exit, plan, script, workflow } from "./helpers/plan.js";
import { ask, handoff, promptOf, release, repliesOf, save, withEnv, world, type FakeLine, type FakeRule, type World } from "./helpers/world.js";

// A file URL, so a path with a space stays one word of NODE_OPTIONS.
const KILLER = new URL("./helpers/kill-after-save.mjs", import.meta.url).href;

/** The variables that make the worker kill itself after the first save of state.json that matches `match`. */
const killAt = (match: string): Record<string, string> => ({ NODE_OPTIONS: `--import ${KILLER}`, SOUS_TEST_KILL_MATCH: match });

/** The avatar the plan helper gives every agent step. */
const SAGE = { shape: "circle", color: "sage" } as const;

const SUMMARY: Output = { file: "summary.md", description: "What changed, how it was tested, and what the reviewer should look at first." };
const SUMMARY_PROMPT = 'Write the summary of what this run changed for the ticket "T-7", from the git log of this branch.';

/** The design's wrap-up workflow (3.1): a script step that runs the last tests, then the summary. The script prints its entry and what it read. */
const WRAP_UP = plan("wrap-up", [
  script("last-tests", { run: 'printf "%s " "$SOUS_ENTRY"; cat' }, { exits: [exit("summary")] }),
  agent("summary", SUMMARY_PROMPT, { outputs: [SUMMARY] }),
]);

/** A ticket that implements, runs wrap-up as a step, and reports. */
const TICKET = plan("ticket", [
  agent("implement", "Implement the ticket.", { exits: [exit("wrap-up")] }),
  workflow("wrap-up", WRAP_UP, { exits: [exit("report")] }),
  agent("report", "Report the summary."),
]);

const IMPLEMENT: FakeRule = { match: "Implement the ticket\\.$", calls: [handoff("Implemented.")] };
const SUMMARIZE: FakeRule = { match: "git log of this branch\\.$", calls: [save("wrap-up.1/summary.1", "summary.md", "Added the parser.\n"), handoff("Summary written.")] };
const REPORT: FakeRule = { match: "Report the summary\\.$", calls: [handoff("Reported.")] };

/** The reply to the handoff of the last step of the child frame that runs the workflow `name`. */
const lastOf = (name: string) => `Handed off. This was the last step of the workflow ${name}, so it ends with your message as its result. End your turn now.`;

/** The note of a turn, without the blank line the Claude adapter ends it with. */
const noteOf = (line: FakeLine) => line.texts![0]!.replace(/\n\n$/, "");

/** The turns whose step prompt is `prompt`. */
const turnsOf = (w: World, prompt: string): FakeLine[] => w.turns().filter((line) => promptOf(line) === prompt);

/** The turn whose step prompt is `prompt`. */
const turnOf = (w: World, prompt: string): FakeLine => {
  const found = turnsOf(w, prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  return found[0]!;
};

/** The entered events of a run, as [frame, entry, from, exit]. */
const entered = (w: World, id: string) => readEvents(w.run(id)).flatMap((event) => (event.kind === "entered" ? [[event.frame, event.entry, event.from, event.exit]] : []));

/** The handoff events of a run, as [frame, entry, exit, to, message, artifacts]. */
const handoffs = (w: World, id: string) =>
  readEvents(w.run(id)).flatMap((event) => (event.kind === "handoff" ? [[event.frame, event.entry, event.exit, event.to, event.message, event.artifacts]] : []));

test("a workflow step runs its nested workflow of two steps as a child frame, and the step after it gets the last step's message and artifact", async (t) => {
  const w = world(t, [IMPLEMENT, SUMMARIZE, REPORT]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Reported.");

  const run = w.run(id).dir;
  const folder = w.record(id).folder;
  const summary = turnOf(w, SUMMARY_PROMPT);
  assert.equal(
    noteOf(summary),
    [
      "You are in the step summary of the workflow wrap-up. This is entry 1.",
      "",
      "The script step last-tests exited with code 0. Its output:",
      "",
      "wrap-up.1/last-tests.1 Implemented.",
      "",
      `Before you hand off, save these files in ${folder}/.sous/out/${id}/wrap-up.1_summary.1:`,
      `- summary.md: ${SUMMARY.description}`,
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the workflow wrap-up, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.deepEqual(repliesOf(summary.calls).at(-1), [true, lastOf("wrap-up")]);
  assert.equal(
    noteOf(turnOf(w, "Report the summary.")),
    [
      "You are in the step report of the workflow ticket. This is entry 1.",
      "",
      "The workflow step wrap-up ended. Its last step said:",
      "",
      "Summary written.",
      "",
      "Files you can read:",
      `- wrap-up/summary.md: ${run}/steps/wrap-up/1/steps/summary/1/out/summary.md`,
      `  ${SUMMARY.description}`,
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.equal(readFileSync(`${run}/steps/wrap-up/1/steps/summary/1/out/summary.md`, "utf8"), "Added the parser.\n");

  assert.deepEqual(entered(w, id), [
    ["", "implement.1", undefined, undefined],
    ["", "wrap-up.1", "implement.1", "wrap-up"],
    ["wrap-up.1", "wrap-up.1/last-tests.1", undefined, undefined],
    ["wrap-up.1", "wrap-up.1/summary.1", "wrap-up.1/last-tests.1", "summary"],
    ["", "report.1", "wrap-up.1", "report"],
  ]);
  assert.deepEqual(handoffs(w, id), [
    ["", "implement.1", "wrap-up", "wrap-up", "Implemented.", []],
    ["wrap-up.1", "wrap-up.1/summary.1", "done", "done", "Summary written.", ["summary.md"]],
    ["", "wrap-up.1", "report", "report", "Summary written.", ["summary.md"]],
    ["", "report.1", "done", "done", "Reported.", []],
  ]);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "script" ? [[event.frame, event.entry, event.phase, event.code]] : [])),
    [["wrap-up.1", "wrap-up.1/last-tests.1", "step", 0]],
  );
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "status" ? [[event.frame, event.status]] : [])),
    [["", "done"]],
    "a child frame writes no status event",
  );

  const file = readEntry(w.run(id), "wrap-up.1")!;
  assert.deepEqual([file.kind, file.from, file.exit, file.to, file.endedWith, typeof file.endedAt], ["workflow", "implement.1", "report", "report", ["wrap-up.1/summary.1"], "string"]);
  assert.equal(readMessage(w.run(id), "wrap-up.1"), "Summary written.");
  assert.deepEqual(readState(w.run(id)).frames["wrap-up.1"]!.ended, { message: "Summary written.", entry: "wrap-up.1/summary.1" });
});

test("a workflow step inside a nested workflow runs two levels deep, and the step after the outer one reads the deepest step's file", async (t) => {
  const w = world(t, [
    { match: "Go deep\\.$", calls: [save("a.1/b.1/deep.1", "deep.md", "Deep.\n"), handoff("Deep done.")] },
    { match: "Read it\\.$", calls: [handoff("Read.")] },
  ]);
  const inner = plan("inner", [agent("deep", "Go deep.", { outputs: [{ file: "deep.md", description: "The deep file." }] })]);
  const p = plan("outer", [workflow("a", plan("mid", [workflow("b", inner)]), { exits: [exit("last")] }), agent("last", "Read it.")]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Read.");

  const run = w.run(id).dir;
  const folder = w.record(id).folder;
  assert.equal(
    noteOf(turnOf(w, "Go deep.")),
    [
      "You are in the step deep of the workflow inner. This is entry 1.",
      "",
      `Before you hand off, save these files in ${folder}/.sous/out/${id}/a.1_b.1_deep.1:`,
      "- deep.md: The deep file.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the workflow inner, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.equal(
    noteOf(turnOf(w, "Read it.")),
    [
      "You are in the step last of the workflow outer. This is entry 1.",
      "",
      "The workflow step a ended. Its last step said:",
      "",
      "Deep done.",
      "",
      "Files you can read:",
      `- a/deep.md: ${run}/steps/a/1/steps/b/1/steps/deep/1/out/deep.md`,
      "  The deep file.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.deepEqual(entered(w, id), [
    ["", "a.1", undefined, undefined],
    ["a.1", "a.1/b.1", undefined, undefined],
    ["a.1/b.1", "a.1/b.1/deep.1", undefined, undefined],
    ["", "last.1", "a.1", "last"],
  ]);
  assert.deepEqual(handoffs(w, id), [
    ["a.1/b.1", "a.1/b.1/deep.1", "done", "done", "Deep done.", ["deep.md"]],
    ["a.1", "a.1/b.1", "done", "done", "Deep done.", ["deep.md"]],
    ["", "a.1", "last", "last", "Deep done.", ["deep.md"]],
    ["", "last.1", "done", "done", "Read.", []],
  ]);
  assert.deepEqual(readEntry(w.run(id), "a.1")!.endedWith, ["a.1/b.1"]);
  assert.deepEqual(readEntry(w.run(id), "a.1/b.1")!.endedWith, ["a.1/b.1/deep.1"]);
});

test("the first step of a nested workflow gets the message the workflow step received, the sending step's files and the workflow step's inputs", async (t) => {
  const w = world(t, [
    { match: "Write the plan\\.$", calls: [save("plan.1", "plan.md", "1. Build.\n"), handoff("Planned.")] },
    { match: "Build it\\.$", calls: [save("build.1", "notes.md", "Built it.\n"), handoff("Built.")] },
    { match: "Look at the build\\.$", calls: [handoff("Looked.")] },
  ]);
  const p = plan("build", [
    agent("plan", "Write the plan.", { exits: [exit("build")], outputs: [{ file: "plan.md", description: "The plan, as numbered steps." }] }),
    agent("build", "Build it.", { exits: [exit("check")], outputs: [{ file: "notes.md", description: "What the build did." }] }),
    workflow("check", plan("checks", [agent("look", "Look at the build.")]), { inputs: ["plan/plan.md"] }),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Looked.");

  const run = w.run(id).dir;
  assert.equal(
    noteOf(turnOf(w, "Look at the build.")),
    [
      "You are in the step look of the workflow checks. This is entry 1.",
      "",
      "The step build handed off to this step with this message:",
      "",
      "Built.",
      "",
      "Files you can read:",
      `- build/notes.md: ${run}/steps/build/1/out/notes.md`,
      "  What the build did.",
      `- plan/plan.md: ${run}/steps/plan/1/out/plan.md`,
      "  The plan, as numbered steps.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the workflow checks, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("a question inside a nested workflow makes the run wait, the views name the entry by its path, and tell answers it by its path or its step", async (t) => {
  const w = world(t, [
    IMPLEMENT,
    { match: "^The person answered:\n\nT-7\\.$", calls: [ask("Which branch is it on?")] },
    { match: "^The person answered:\n\nsous/t-7\\.$", calls: [save("wrap-up.1/summary.1", "summary.md", "Added the parser.\n"), handoff("Summary written.")] },
    { match: "git log of this branch\\.$", calls: [ask("Which ticket is it?")] },
    REPORT,
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");

  const view = runView(w.home, id);
  const asked = view.events.find((event) => event.kind === "question")!;
  assert.deepEqual([asked.frame, asked.kind === "question" && asked.entry], ["wrap-up.1", "wrap-up.1/summary.1"]);
  assert.deepEqual(view.waits, [{ kind: "question", entry: "wrap-up.1/summary.1", text: "Which ticket is it?", since: asked.at, avatar: SAGE }]);
  assert.deepEqual(view.at, []);
  assert.equal(view.can.tell, true);
  assert.deepEqual(runRows(w.home).find((row) => row.id === id)!.waits, view.waits);

  assert.equal(tellRun(w.home, id, { entry: "wrap-up.1/summary.1", text: "T-7." }), "Sent to wrap-up.1/summary.1.");
  assert.equal(await w.settled(id), "waiting");
  assert.deepEqual(runView(w.home, id).waits.map((wait) => [wait.kind, wait.entry, wait.text]), [["question", "wrap-up.1/summary.1", "Which branch is it on?"]]);
  assert.equal(tellRun(w.home, id, { entry: "wrap-up.1/summary", text: "sous/t-7." }), "Sent to wrap-up.1/summary.1.");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Reported.");

  const events = readEvents(w.run(id));
  assert.deepEqual(
    events.flatMap((event) => (event.kind === "question" ? [[event.frame, event.entry, event.text, event.to]] : event.kind === "answer" ? [[event.frame, event.entry, event.text, event.by]] : [])),
    [
      ["wrap-up.1", "wrap-up.1/summary.1", "Which ticket is it?", "person"],
      ["wrap-up.1", "wrap-up.1/summary.1", "T-7.", "person"],
      ["wrap-up.1", "wrap-up.1/summary.1", "Which branch is it on?", "person"],
      ["wrap-up.1", "wrap-up.1/summary.1", "sous/t-7.", "person"],
    ],
  );
  const sessions = w.turns().filter((line) => line.prompt!.includes("git log of this branch") || line.prompt!.startsWith("The person answered"));
  assert.equal(sessions.length, 3);
  assert.equal(new Set(sessions.map((line) => line.sessionId)).size, 1, "the answers reach the summary's session");
});

test("an approval inside a nested workflow waits with its path, approve takes the path or the step, and the next step gets the last message", async (t) => {
  const w = world(t, [
    { match: "Draft the notes\\.$", calls: [handoff("The notes are drafted.")] },
    { match: "Publish the notes\\.$", calls: [handoff("Published.")] },
  ]);
  const shipping = plan("shipping", [
    agent("draft", "Draft the notes.", { exits: [exit("approve")] }),
    approval("approve", "Ship the release?", [exit("ship", "done"), exit("redo", "draft")]),
  ]);
  const p = plan("release", [workflow("notes", shipping, { exits: [exit("publish")] }), agent("publish", "Publish the notes.")]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");

  const first = runView(w.home, id);
  assert.deepEqual(
    first.waits.map((wait) => [wait.kind, wait.entry, wait.text, wait.kind === "approval" && wait.exits]),
    [
      [
        "approval",
        "notes.1/approve.1",
        "Ship the release?",
        [
          { name: "ship", to: "done", taken: 0 },
          { name: "redo", to: "draft", taken: 0 },
        ],
      ],
    ],
  );
  assert.equal(first.can.approve, true);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "approval" ? [[event.frame, event.entry, event.exits]] : [])),
    [["notes.1", "notes.1/approve.1", ["ship", "redo"]]],
  );

  assert.equal(approveRun(w.home, id, { entry: "notes.1/approve.1", exit: "redo", note: "Shorter." }), "Chose the exit redo at notes.1/approve.1.");
  assert.equal(await w.settled(id), "waiting");
  const second = runView(w.home, id);
  assert.deepEqual(
    second.waits.map((wait) => [wait.entry, wait.kind === "approval" && wait.exits?.map((one) => [one.name, one.taken])]),
    [
      [
        "notes.1/approve.2",
        [
          ["ship", 0],
          ["redo", 1],
        ],
      ],
    ],
  );
  assert.equal(approveRun(w.home, id, { entry: "notes.1/approve", exit: "ship", note: "Ship it." }), "Chose the exit ship at notes.1/approve.2.");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Published.");

  assert.match(turnOf(w, "Publish the notes.").prompt!, /The workflow step notes ended\. Its last step said:\n\nShip it\.\n/);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "approved" ? [[event.frame, event.entry, event.exit, event.note]] : [])),
    [
      ["notes.1", "notes.1/approve.1", "redo", "Shorter."],
      ["notes.1", "notes.1/approve.2", "ship", "Ship it."],
    ],
  );
  assert.deepEqual(entered(w, id), [
    ["", "notes.1", undefined, undefined],
    ["notes.1", "notes.1/draft.1", undefined, undefined],
    ["notes.1", "notes.1/approve.1", "notes.1/draft.1", "approve"],
    ["notes.1", "notes.1/draft.2", "notes.1/approve.1", "redo"],
    ["notes.1", "notes.1/approve.2", "notes.1/draft.2", "approve"],
    ["", "publish.1", "notes.1", "publish"],
  ]);
});

test("a nested workflow that ends at an approval taken with no note: the step after the workflow step reads that its last step left no message (decision 115)", async (t) => {
  const w = world(t, [
    { match: "Draft the notes\\.$", calls: [handoff("The notes are drafted.")] },
    { match: "Publish the notes\\.$", calls: [handoff("Published.")] },
  ]);
  const shipping = plan("shipping", [agent("draft", "Draft the notes.", { exits: [exit("approve")] }), approval("approve", "Ship the release?", [exit("ship", "done")])]);
  const p = plan("release", [workflow("notes", shipping, { exits: [exit("publish")] }), agent("publish", "Publish the notes.")]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");
  assert.equal(approveRun(w.home, id, { entry: "notes.1/approve", exit: "ship" }), "Chose the exit ship at notes.1/approve.1.");
  assert.equal(await w.settled(id), "done");

  assert.equal(
    noteOf(turnOf(w, "Publish the notes.")),
    [
      "You are in the step publish of the workflow release. This is entry 1.",
      "",
      "The workflow step notes ended. Its last step left no message.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("a nested workflow's agent steps get that workflow's context, and the outer workflow's steps get the outer one's, before and after the child (decision 114)", async (t) => {
  const w = world(t, [
    { match: "Prepare the release\\.$", calls: [handoff("Prepared.")] },
    { match: "Draft the notes\\.$", calls: [handoff("Drafted.")] },
    { match: "Publish the notes\\.$", calls: [handoff("Published.")] },
  ]);
  const shipping = plan("shipping", [agent("draft", "Draft the notes.")], "Write the notes for users, not for developers.");
  const p = plan(
    "release",
    [agent("prepare", "Prepare the release.", { exits: [exit("notes")] }), workflow("notes", shipping, { exits: [exit("publish")] }), agent("publish", "Publish the notes.")],
    "Ship version 2 of the app.",
  );
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const outer = ["The context of this run:", "", "Ship version 2 of the app.", "", "---", ""];
  assert.equal(
    noteOf(turnOf(w, "Prepare the release.")),
    [
      ...outer,
      "You are in the step prepare of the workflow release. This is entry 1.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It goes to the step notes.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.equal(
    noteOf(turnOf(w, "Draft the notes.")),
    [
      "The context of this run:",
      "",
      "Write the notes for users, not for developers.",
      "",
      "---",
      "",
      "You are in the step draft of the workflow shipping. This is entry 1.",
      "",
      "The step prepare handed off to this step with this message:",
      "",
      "Prepared.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the workflow shipping, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.equal(
    noteOf(turnOf(w, "Publish the notes.")),
    [
      ...outer,
      "You are in the step publish of the workflow release. This is entry 1.",
      "",
      "The workflow step notes ended. Its last step said:",
      "",
      "Drafted.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("a cap inside a nested workflow blocks the run at the entry's path, and a resume allows one more entry in the child", async (t) => {
  const w = world(t, [
    { match: "Write it\\.$", calls: [handoff("A draft.")] },
    { match: "Review it\\.$", times: 1, calls: [handoff("Again.", "again")] },
    { match: "Review it\\.$", calls: [handoff("Good.", "ship")] },
    { match: "Publish it\\.$", calls: [handoff("Published.")] },
  ]);
  const loop = plan("loop", [
    agent("write", "Write it.", { exits: [exit("review")], maxEntries: 1 }),
    agent("review", "Review it.", { exits: [exit("again", "write"), exit("ship", "done")] }),
  ]);
  const { id } = startRun(w.home, plan("outer", [workflow("draft", loop, { exits: [exit("publish")] }), agent("publish", "Publish it.")]), { project: w.projectDir });
  assert.equal(await w.settled(id), "blocked");
  assert.equal(w.record(id).reason, "The step write was entered once, its cap.");
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "blocked" ? [[event.frame, event.entry, event.reason]] : [])),
    [["draft.1", "draft.1/review.1", "The step write was entered once, its cap."]],
  );
  assert.equal(runView(w.home, id).frame.steps[0]!.entries[0]!.state, "blocked");

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Published.");
  const writes = turnsOf(w, "Write it.");
  assert.equal(writes.length, 2);
  assert.match(writes[1]!.prompt!, /You are in the step write of the workflow loop\. This is entry 2 of at most 2\./);
  assert.deepEqual(
    entered(w, id).map((one) => one[1]),
    ["draft.1", "draft.1/write.1", "draft.1/review.1", "draft.1/write.2", "draft.1/review.2", "publish.1"],
  );
});

test("a join opens an entry inside a nested workflow by its path or its step, and ~overseer opens the overseer's session with its settings", async (t) => {
  const w = world(t, [
    IMPLEMENT,
    // The overseer's handoff sends the answer before its turn ends. The summary's next turn waits
    // until the overseer's turn has ended, so the end of the run does not cut it.
    { match: "^The overseer answered", hold: "overseer-ended", calls: [save("wrap-up.1/summary.1", "summary.md", "Added the parser.\n"), handoff("Summary written.")] },
    { match: "asks this question", mark: "overseer-ended", calls: [handoff("T-7.")] },
    { match: "git log of this branch\\.$", calls: [ask("Which ticket is it?")] },
    REPORT,
  ]);
  const overseer = { harness: "claude" as const, model: "opus", avatar: SAGE };
  const { id } = startRun(w.home, TICKET, { project: w.projectDir, overseer });
  assert.equal(await w.settled(id), "done");

  const overseeing = w.turns().find((line) => line.prompt!.includes("asks this question"))!;
  assert.match(overseeing.prompt!, /The step summary asks this question, in its entry wrap-up\.1\/summary\.1:\n\nWhich ticket is it\?/);
  assert.equal(w.turns().find((line) => line.prompt!.startsWith("The overseer answered"))!.prompt, "The overseer answered:\n\nT-7.");

  const summarySession = readEntry(w.run(id), "wrap-up.1/summary.1")!.session!;
  assert.ok(summarySession);
  const joined = joinOf(w.home, id, "wrap-up.1/summary.1");
  assert.deepEqual([joined.entry, joined.env.SOUS_ENTRY, joined.env.SOUS_RUN_ID], ["wrap-up.1/summary.1", "wrap-up.1/summary.1", id]);
  assert.deepEqual(joined.args.slice(0, 2), ["--resume", summarySession]);
  assert.deepEqual(joinOf(w.home, id, "wrap-up.1/summary"), joined);

  const overseerSession = readState(w.run(id)).overseer!.session.id!;
  assert.equal(overseerSession, overseeing.sessionId);
  const theirs = joinOf(w.home, id, "~overseer");
  assert.deepEqual([theirs.entry, theirs.env.SOUS_ENTRY], ["~overseer", "~overseer"]);
  assert.deepEqual(theirs.args.slice(0, 4), ["--resume", overseerSession, "--model", "opus"]);
});

test("a worker killed inside a nested workflow after the program has the step's message: a resume goes on at the same step in the same session", async (t) => {
  const w = world(t, [
    IMPLEMENT,
    { match: "^Continue the task\\.$", calls: [save("wrap-up.1/summary.1", "summary.md", "Added the parser.\n"), handoff("Summary written.")] },
    { match: "git log of this branch\\.$", hold: "never-made", calls: [] },
    REPORT,
  ]);
  const { id, pid } = withEnv(killAt('"summary": \\{[^}]*"id": "'), () => startRun(w.home, TICKET, { project: w.projectDir }));
  await w.until("the worker to be killed", () => !alive(pid!), 15_000);
  assert.equal(shownStatus(w.record(id)), "interrupted");
  const session = readState(w.run(id)).frames["wrap-up.1"]!.sessions.summary!.id;
  assert.ok(session);

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Reported.");
  assert.equal(turnsOf(w, SUMMARY_PROMPT).length, 1, "the step's message reached the program once");
  const goOn = turnsOf(w, "Continue the task.");
  assert.equal(goOn.length, 1);
  assert.deepEqual([goOn[0]!.sessionId, goOn[0]!.resume], [session, true]);
  assert.deepEqual(
    entered(w, id).map((one) => one[1]),
    ["implement.1", "wrap-up.1", "wrap-up.1/last-tests.1", "wrap-up.1/summary.1", "report.1"],
  );
  assert.equal(readEvents(w.run(id)).filter((event) => event.kind === "script").length, 1, "the script step ran once");
});

test("a stop inside a nested workflow shows the child stopped, and a resume goes on at the same step in the same session", async (t) => {
  const w = world(t, [
    IMPLEMENT,
    { match: "^Continue the task\\.$", calls: [save("wrap-up.1/summary.1", "summary.md", "Added the parser.\n"), handoff("Summary written.")] },
    { match: "git log of this branch\\.$", hold: "never-made", calls: [] },
    REPORT,
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  await w.until("the summary's program to have the message", () => readState(w.run(id)).frames["wrap-up.1"]?.sessions.summary?.id !== undefined);
  assert.equal((await stopRun(w.home, id)).status, "stopped");

  const stopped = runView(w.home, id);
  const wrapUp = stopped.frame.steps.find((step) => step.id === "wrap-up")!;
  assert.deepEqual([wrapUp.state, wrapUp.entries[0]!.state], ["stopped", "stopped"]);
  const child = wrapUp.entries[0]!.frames[0]!;
  assert.deepEqual([child.path, child.kind, child.ended], ["wrap-up.1", "workflow", true]);
  assert.deepEqual(
    child.steps.map((step) => [step.id, step.state]),
    [
      ["last-tests", "done"],
      ["summary", "stopped"],
    ],
  );
  const session = readState(w.run(id)).frames["wrap-up.1"]!.sessions.summary!.id;

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Reported.");
  const goOn = turnsOf(w, "Continue the task.");
  assert.equal(goOn.length, 1);
  assert.deepEqual([goOn[0]!.sessionId, goOn[0]!.resume], [session, true]);
  assert.deepEqual(
    entered(w, id).map((one) => one[1]),
    ["implement.1", "wrap-up.1", "wrap-up.1/last-tests.1", "wrap-up.1/summary.1", "report.1"],
  );
});

test("each entry of a workflow step is a new child frame, with sessions and caps that start over", async (t) => {
  const w = world(t, [
    { match: "Fix it\\.$", calls: [handoff("Fixed.")] },
    { match: "Check it\\.$", times: 1, calls: [handoff("Not yet.", "again")] },
    { match: "Check it\\.$", calls: [handoff("Good.", "ship")] },
  ]);
  const p = plan("twice", [
    workflow("work", plan("fixing", [agent("fix", "Fix it.", { maxEntries: 1 })]), { exits: [exit("check")] }),
    agent("check", "Check it.", { exits: [exit("again", "work"), exit("ship", "done")] }),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Good.");

  const fixes = turnsOf(w, "Fix it.");
  assert.equal(fixes.length, 2);
  assert.notEqual(fixes[0]!.sessionId, fixes[1]!.sessionId, "the second child frame has a session of its own");
  assert.equal(
    noteOf(fixes[1]!),
    [
      "You are in the step fix of the workflow fixing. This is entry 1 of at most 1.",
      "",
      "The step check handed off to this step with this message:",
      "",
      "Not yet.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the workflow fixing, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.deepEqual(entered(w, id), [
    ["", "work.1", undefined, undefined],
    ["work.1", "work.1/fix.1", undefined, undefined],
    ["", "check.1", "work.1", "check"],
    ["", "work.2", "check.1", "again"],
    ["work.2", "work.2/fix.1", undefined, undefined],
    ["", "check.2", "work.2", "check"],
  ]);
  const state = readState(w.run(id));
  assert.deepEqual([state.frames["work.1"]!.counts, state.frames["work.2"]!.counts], [{ fix: 1 }, { fix: 1 }]);
  assert.notEqual(state.frames["work.1"]!.sessions.fix!.id, state.frames["work.2"]!.sessions.fix!.id);
});

test("the views of a run at work inside a nested workflow show the child frame under the workflow step's entry, and the entry at work by its path", async (t) => {
  const w = world(t, [IMPLEMENT, { ...SUMMARIZE, hold: "summary-go" }, REPORT]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  await w.until("the summary to be at work", () => runView(w.home, id).at.includes("wrap-up.1/summary.1"));

  const view = runView(w.home, id);
  assert.deepEqual(view.at, ["wrap-up.1/summary.1"]);
  assert.deepEqual(view.avatar, SAGE);
  assert.deepEqual(runRows(w.home).find((row) => row.id === id)!.at, ["wrap-up.1/summary.1"]);
  assert.equal(view.can.tell, true);
  assert.deepEqual(
    view.frame.steps.map((step) => [step.id, step.kind, step.state, step.entries.map((entry) => [entry.path, entry.state])]),
    [
      ["implement", "agent", "done", [["implement.1", "done"]]],
      ["wrap-up", "workflow", "running", [["wrap-up.1", "running"]]],
      ["report", "agent", "idle", []],
    ],
  );
  const entry = view.frame.steps[1]!.entries[0]!;
  assert.equal(entry.from, "implement.1");
  assert.equal(entry.frames.length, 1);
  const child = entry.frames[0]!;
  assert.deepEqual([child.path, child.kind, child.workflow, child.ended], ["wrap-up.1", "workflow", "wrap-up", false]);
  assert.deepEqual(
    child.steps.map((step) => [step.id, step.kind, step.state, step.entries.map((one) => [one.path, one.state, one.from])]),
    [
      ["last-tests", "script", "done", [["wrap-up.1/last-tests.1", "done", undefined]]],
      ["summary", "agent", "running", [["wrap-up.1/summary.1", "running", "wrap-up.1/last-tests.1"]]],
    ],
  );
  const summary = child.steps[1]!.entries[0]!;
  assert.equal(summary.sessionId, readState(w.run(id)).frames["wrap-up.1"]!.sessions.summary!.id);
  assert.deepEqual(child.steps[0]!.entries[0]!.scripts.map((one) => [one.entry, one.code]), [["wrap-up.1/last-tests.1", 0]]);

  release(w, "summary-go");
  assert.equal(await w.settled(id), "done");
  const done = runView(w.home, id);
  const ended = done.frame.steps[1]!.entries[0]!;
  assert.deepEqual([ended.state, ended.exit, ended.message], ["done", "report", "Summary written."]);
  assert.deepEqual(
    ended.artifacts.map((one) => [one.entry, one.file]),
    [["wrap-up.1/summary.1", "summary.md"]],
  );
  assert.equal(ended.frames[0]!.ended, true);
  assert.deepEqual(
    done.artifacts.map((one) => [one.entry, one.file]),
    [["wrap-up.1/summary.1", "summary.md"]],
  );
});
