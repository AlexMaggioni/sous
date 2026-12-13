// Parallel steps and their branch frames, on the fakes with a real worker process (design 8.2, 7.1,
// 7.3, 5.2 part 3, 6.8, 6.9 and 3.6): the branches run at once, each in a worktree and on a git
// branch of its own made from the parent's folder, with the project's setup run in each, and the
// step after the parallel step gets each branch's message and artifacts. A branch may be a
// workflow, a branch that asks, waits for an approval or is blocked holds the step while the others
// go on, a helper inside a branch works in its worktree, a kill goes on with every branch in its
// session after a resume, discard removes every worktree after its teardown, a run with a parallel
// step needs a git repository with a commit, and the views show the branches as frames.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { approveRun, resumeRun, tellRun } from "../src/control.js";
import { readEntry, readMessage } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import { alive } from "../src/lock.js";
import type { Output } from "../src/plan.js";
import { startRun } from "../src/dispatch.js";
import { discardRun, shownStatus } from "../src/runs.js";
import { listRuns, readState } from "../src/store.js";
import { runView } from "../src/views.js";
import { agent, approval, exit, parallel, plan, script, workflow } from "./helpers/plan.js";
import { ask, git, handoff, promptOf, release, repliesOf, save, withEnv, world, type FakeCallRule, type FakeLine, type World } from "./helpers/world.js";

// A file URL, so a path with a space stays one word of NODE_OPTIONS.
const KILLER = new URL("./helpers/kill-after-save.mjs", import.meta.url).href;

/** The variables that make the worker kill itself after the first save of state.json that matches `match`. */
const killAt = (match: string): Record<string, string> => ({ NODE_OPTIONS: `--import ${KILLER}`, SOUS_TEST_KILL_MATCH: match });

const BUGS: Output = { file: "findings.md", description: 'Each blocker with its file and line, or "No blockers."' };
const MISSING: Output = { file: "findings.md", description: 'Each missing test, or "No blockers."' };

/** The design's review (3.1): two reviewers at once, each saving its findings. */
const REVIEW = parallel("review", [agent("correctness", "Review the last commits for bugs.", { outputs: [BUGS] }), agent("tests", "Review the tests of the last commits.", { outputs: [MISSING] })], {
  exits: [exit("decide")],
});

/** A ticket that implements, reviews from two sides at once, decides, and reports from one findings file. */
const TICKET = plan("ticket", [
  agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
  REVIEW,
  agent("decide", "Decide whether the change ships.", { inputs: ["review/correctness/findings.md", "review/tests/findings.md"], exits: [exit("report")] }),
  agent("report", "Report the missing tests.", { inputs: ["review/tests/findings.md"] }),
]);

const IMPLEMENT = { match: "Implement the ticket\\.$", calls: [handoff("Implemented.")] };
const BUGS_DONE = (more: Record<string, unknown> = {}) => ({
  match: "Review the last commits for bugs\\.$",
  ...more,
  calls: [save("review.1/correctness/correctness.1", "findings.md", "No blockers.\n"), handoff("No bugs found.")],
});
const TESTS_DONE = (more: Record<string, unknown> = {}) => ({
  match: "Review the tests of the last commits\\.$",
  ...more,
  calls: [save("review.1/tests/tests.1", "findings.md", "The empty key has no test.\n"), handoff("One test is missing.")],
});
const DECIDE = { match: "Decide whether the change ships\\.$", calls: [handoff("It ships.")] };
const REPORT = { match: "Report the missing tests\\.$", calls: [handoff("Reported.")] };

/** The note of a turn, without the blank line the Claude adapter ends it with. */
const noteOf = (line: FakeLine) => line.texts![0]!.replace(/\n\n$/, "");

/** The turn whose step prompt is `prompt`. */
function turnOf(w: World, prompt: string): FakeLine {
  const found = w.turns().filter((line) => promptOf(line) === prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  return found[0]!;
}

/** The worktree and git branch of the branch `branch` of the parallel entry `entry` of run `id` (8.2). */
function placeOf(w: World, id: string, entry: string, branch: string): { folder: string; branch: string } {
  const name = `${id}-${entry.replace(/[^A-Za-z0-9_-]/g, "-")}-${branch}`;
  return { folder: join(w.home.worktrees, name), branch: `sous/${name}` };
}

/** The entered events of a run, as [frame, entry, from, exit]. */
const entered = (w: World, id: string) => readEvents(w.run(id)).flatMap((event) => (event.kind === "entered" ? [[event.frame, event.entry, event.from, event.exit]] : []));

/** The handoff event of the entry `entry`, as [frame, exit, to, message, artifacts]. */
function handoffOf(w: World, id: string, entry: string) {
  const found = readEvents(w.run(id)).filter((event) => event.kind === "handoff" && event.entry === entry);
  assert.equal(found.length, 1, `one handoff of ${entry}`);
  const [event] = found;
  return event!.kind === "handoff" ? [event.frame, event.exit, event.to, event.message, event.artifacts] : [];
}

/** The time of the first event of this kind and entry. */
function timeOf(w: World, id: string, kind: string, entry: string): number {
  const event = readEvents(w.run(id)).find((one) => one.kind === kind && "entry" in one && one.entry === entry);
  assert.ok(event, `a ${kind} event of ${entry}`);
  return Date.parse(event.at);
}

/** Writes these files into the project and commits them. */
function commit(w: World, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(w.projectDir, path)), { recursive: true });
    writeFileSync(join(w.projectDir, path), text);
    git(w.projectDir, "add", "-f", path);
  }
  git(w.projectDir, "commit", "--quiet", "-m", "Add scripts");
}

/** A call of the tool start. */
const start = (name: string, prompt: string): FakeCallRule => ({ tool: "start", args: { name, prompt } });

test("two branches run at once, each in a worktree and on a git branch of its own, and the next step gets both messages and both findings", async (t) => {
  // Each reviewer waits before it saves and hands off, so the two turns overlap only when the branches run at once.
  const w = world(t, [IMPLEMENT, BUGS_DONE({ delayMs: 1500 }), TESTS_DONE({ delayMs: 1500 }), DECIDE, REPORT]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Reported.");

  const run = w.run(id).dir;
  const correctness = placeOf(w, id, "review.1", "correctness");
  const tests = placeOf(w, id, "review.1", "tests");
  const out = (branch: string) => `${run}/steps/review/1/branches/${branch}/steps/${branch}/1/out/findings.md`;

  const started = Math.max(timeOf(w, id, "entered", "review.1/correctness/correctness.1"), timeOf(w, id, "entered", "review.1/tests/tests.1"));
  const ended = Math.min(timeOf(w, id, "handoff", "review.1/correctness/correctness.1"), timeOf(w, id, "handoff", "review.1/tests/tests.1"));
  assert.ok(started < ended, `both branches entered (${started}) before either handed off (${ended})`);

  assert.equal(turnOf(w, "Review the last commits for bugs.").cwd, correctness.folder);
  assert.equal(turnOf(w, "Review the tests of the last commits.").cwd, tests.folder);
  assert.equal(git(correctness.folder, "branch", "--show-current"), correctness.branch);
  assert.equal(git(tests.folder, "branch", "--show-current"), tests.branch);
  assert.equal(git(correctness.folder, "rev-parse", "HEAD"), git(w.record(id).folder, "rev-parse", "HEAD"));
  assert.deepEqual(w.record(id).worktrees, [{ folder: join(w.home.worktrees, id), branch: `sous/${id}` }, { ...correctness, frame: "review.1/correctness" }, { ...tests, frame: "review.1/tests" }]);

  assert.equal(
    noteOf(turnOf(w, "Review the last commits for bugs.")),
    [
      "You are in the step correctness of the parallel step review. This is entry 1.",
      "",
      "The step implement handed off to this step with this message:",
      "",
      "Implemented.",
      "",
      `Before you hand off, save these files in ${correctness.folder}/.sous/out/${id}/review.1_correctness_correctness.1:`,
      `- findings.md: ${BUGS.description}`,
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the branch correctness of the parallel step review, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.deepEqual(repliesOf(turnOf(w, "Review the last commits for bugs.").calls).at(-1), [
    true,
    "Handed off. This ends the branch correctness of the parallel step review, with your message as its result. End your turn now.",
  ]);

  const message = [
    `The branch correctness worked on the git branch ${correctness.branch} in ${correctness.folder}. It said:`,
    "",
    "No bugs found.",
    "",
    `The branch tests worked on the git branch ${tests.branch} in ${tests.folder}. It said:`,
    "",
    "One test is missing.",
  ].join("\n");
  assert.equal(
    noteOf(turnOf(w, "Decide whether the change ships.")),
    [
      "You are in the step decide of the workflow ticket. This is entry 1.",
      "",
      "The parallel step review ended. Each branch said:",
      "",
      message,
      "",
      "Files you can read:",
      `- review/correctness/findings.md: ${out("correctness")}`,
      `  ${BUGS.description}`,
      `- review/tests/findings.md: ${out("tests")}`,
      `  ${MISSING.description}`,
      "",
      "When the work of this step is done, call the tool handoff with your message. It goes to the step report.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  // A step further on reads a branch's artifact as <step>/<branch>/<file>.
  assert.equal(
    noteOf(turnOf(w, "Report the missing tests.")),
    [
      "You are in the step report of the workflow ticket. This is entry 1.",
      "",
      "The step decide handed off to this step with this message:",
      "",
      "It ships.",
      "",
      "Files you can read:",
      `- review/tests/findings.md: ${out("tests")}`,
      `  ${MISSING.description}`,
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.equal(readFileSync(out("tests"), "utf8"), "The empty key has no test.\n");

  assert.deepEqual(entered(w, id), [
    ["", "implement.1", undefined, undefined],
    ["", "review.1", "implement.1", "review"],
    ["review.1/correctness", "review.1/correctness/correctness.1", undefined, undefined],
    ["review.1/tests", "review.1/tests/tests.1", undefined, undefined],
    ["", "decide.1", "review.1", "decide"],
    ["", "report.1", "decide.1", "report"],
  ]);
  assert.deepEqual(handoffOf(w, id, "review.1/tests/tests.1"), ["review.1/tests", "done", "done", "One test is missing.", ["findings.md"]]);
  assert.deepEqual(handoffOf(w, id, "review.1"), ["", "decide", "decide", message, ["correctness/findings.md", "tests/findings.md"]]);
  assert.equal(readMessage(w.run(id), "review.1"), message);
  assert.deepEqual(readEntry(w.run(id), "review.1")!.endedWith, ["review.1/correctness/correctness.1", "review.1/tests/tests.1"]);
  // The parent's folder had no uncommitted changes, so no note says so.
  assert.deepEqual(
    readEvents(w.run(id)).filter((event) => event.kind === "note"),
    [],
  );
});

test("a branch may be a workflow, whose first step gets what the parallel step received, in the branch's worktree", async (t) => {
  const w = world(t, [
    IMPLEMENT,
    { match: "Fix what the lint found\\.$", calls: [handoff("Lint is clean.")] },
    TESTS_DONE(),
    { match: "Report the review\\.$", calls: [handoff("Reported.")] },
  ]);
  const checks = plan("checks", [script("lint", { run: 'printf "%s %s " "$SOUS_ENTRY" "$(pwd -P)"; cat' }, { exits: [exit("fix")] }), agent("fix", "Fix what the lint found.")]);
  const p = plan("ticket", [
    agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
    parallel("review", [workflow("checks", checks), agent("tests", "Review the tests of the last commits.", { outputs: [MISSING] })], { exits: [exit("report")] }),
    agent("report", "Report the review."),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const lint = placeOf(w, id, "review.1", "checks");
  const tests = placeOf(w, id, "review.1", "tests");
  assert.equal(turnOf(w, "Fix what the lint found.").cwd, lint.folder);
  assert.equal(
    noteOf(turnOf(w, "Fix what the lint found.")),
    [
      "You are in the step fix of the workflow checks. This is entry 1.",
      "",
      "The script step lint exited with code 0. Its output:",
      "",
      `review.1/checks/checks.1/lint.1 ${realpathSync(lint.folder)} Implemented.`,
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the workflow checks, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.equal(
    noteOf(turnOf(w, "Report the review.")),
    [
      "You are in the step report of the workflow ticket. This is entry 1.",
      "",
      "The parallel step review ended. Each branch said:",
      "",
      `The branch checks worked on the git branch ${lint.branch} in ${lint.folder}. It said:`,
      "",
      "Lint is clean.",
      "",
      `The branch tests worked on the git branch ${tests.branch} in ${tests.folder}. It said:`,
      "",
      "One test is missing.",
      "",
      "Files you can read:",
      `- review/tests/findings.md: ${w.run(id).dir}/steps/review/1/branches/tests/steps/tests/1/out/findings.md`,
      `  ${MISSING.description}`,
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "script" && event.phase === "step" ? [[event.frame, event.entry, event.code]] : [])),
    [["review.1/checks/checks.1", "review.1/checks/checks.1/lint.1", 0]],
  );
  assert.deepEqual(handoffOf(w, id, "review.1/checks/checks.1"), ["review.1/checks", "done", "done", "Lint is clean.", []]);
});

test("one branch asks while the other ends, the run waits for the answer, and the step ends after it", async (t) => {
  const w = world(t, [
    IMPLEMENT,
    { match: "Review the last commits for bugs\\.$", calls: [ask("Which module changed?")] },
    { match: "^The person answered:\n\nThe parser\\.$", calls: [save("review.1/correctness/correctness.1", "findings.md", "No blockers.\n"), handoff("No bugs in the parser.")] },
    TESTS_DONE(),
    DECIDE,
    REPORT,
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");
  assert.equal(readState(w.run(id)).frames["review.1/tests"]!.ended?.message, "One test is missing.");
  assert.equal(readState(w.run(id)).frames[""]!.current?.path, "review.1");
  const view = runView(w.home, id);
  assert.deepEqual(
    view.waits.map((wait) => [wait.kind, wait.entry, wait.text]),
    [["question", "review.1/correctness/correctness.1", "Which module changed?"]],
  );

  assert.equal(tellRun(w.home, id, { text: "The parser." }), "Sent to review.1/correctness/correctness.1.");
  assert.equal(await w.settled(id), "done");
  const correctness = placeOf(w, id, "review.1", "correctness");
  assert.match(noteOf(turnOf(w, "Decide whether the change ships.")), new RegExp(`in ${correctness.folder}\\. It said:\n\nNo bugs in the parser\\.\n\n`));
});

test("two approvals in two branches wait at once, approve needs the entry while both wait, and a branch that left no message says so", async (t) => {
  const w = world(t, [IMPLEMENT, { match: "Report the sign-off\\.$", calls: [handoff("Reported.")] }]);
  const p = plan("release", [
    agent("implement", "Implement the ticket.", { exits: [exit("sign-off")] }),
    parallel("sign-off", [approval("legal", "Does legal sign off?", [exit("ok", "done")]), approval("security", "Does security sign off?", [exit("ok", "done")])], { exits: [exit("report")] }),
    agent("report", "Report the sign-off."),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");
  assert.deepEqual(
    runView(w.home, id).waits.map((wait) => [wait.kind, wait.entry, wait.text]),
    [
      ["approval", "sign-off.1/legal/legal.1", "Does legal sign off?"],
      ["approval", "sign-off.1/security/security.1", "Does security sign off?"],
    ],
  );
  assert.throws(() => approveRun(w.home, id, {}), { message: "Name the entry. These approvals wait: sign-off.1/legal/legal.1, sign-off.1/security/security.1." });

  assert.equal(approveRun(w.home, id, { entry: "sign-off.1/security/security.1", note: "No new endpoints." }), "Chose the exit ok at sign-off.1/security/security.1.");
  assert.equal(await w.settled(id), "waiting");
  assert.deepEqual(
    runView(w.home, id).waits.map((wait) => wait.entry),
    ["sign-off.1/legal/legal.1"],
  );
  assert.equal(approveRun(w.home, id, {}), "Chose the exit ok at sign-off.1/legal/legal.1.");
  assert.equal(await w.settled(id), "done");

  const legal = placeOf(w, id, "sign-off.1", "legal");
  const security = placeOf(w, id, "sign-off.1", "security");
  assert.equal(
    noteOf(turnOf(w, "Report the sign-off.")),
    [
      "You are in the step report of the workflow release. This is entry 1.",
      "",
      "The parallel step sign-off ended. Each branch said:",
      "",
      `The branch legal worked on the git branch ${legal.branch} in ${legal.folder}. It left no message.`,
      "",
      `The branch security worked on the git branch ${security.branch} in ${security.folder}. It said:`,
      "",
      "No new endpoints.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("a blocked branch holds the step while the other goes on, the run is blocked once nothing else moves, and a resume allows one more entry there", async (t) => {
  const w = world(t, [
    IMPLEMENT,
    { match: "Review the last commits for bugs\\.$", hold: "go", calls: [handoff("No bugs found.")] },
    { match: "Review the tests\\.$", times: 1, calls: [handoff("Look again.", "again")] },
    { match: "Review the tests\\.$", calls: [handoff("One test is missing.", "done")] },
    { match: "Report the review\\.$", calls: [handoff("Reported.")] },
  ]);
  const tests = agent("tests", "Review the tests.", { maxEntries: 1, exits: [exit("again", "tests"), exit("done")] });
  const p = plan("ticket", [
    agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
    parallel("review", [agent("correctness", "Review the last commits for bugs."), tests], { exits: [exit("report")] }),
    agent("report", "Report the review."),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  await w.until("the tests branch to hand off to its cap", () => readEvents(w.run(id)).some((event) => event.kind === "handoff" && event.entry === "review.1/tests/tests.1"));
  await w.until("the tests branch to be blocked", () => readState(w.run(id)).frames["review.1/tests"]?.blocked !== undefined);
  // The correctness branch still works, so the run runs.
  assert.equal(shownStatus(w.record(id)), "running");
  assert.deepEqual(runView(w.home, id).at, ["review.1/correctness/correctness.1"]);

  release(w, "go");
  assert.equal(await w.settled(id), "blocked");
  assert.equal(w.record(id).reason, "The step tests was entered once, its cap.");
  assert.equal(readState(w.run(id)).frames["review.1/correctness"]!.ended?.message, "No bugs found.");
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "blocked" ? [[event.frame, event.entry]] : [])),
    [["review.1/tests", "review.1/tests/tests.1"]],
  );

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(
    entered(w, id).filter((event) => String(event[0]).startsWith("review.1/")),
    [
      ["review.1/correctness", "review.1/correctness/correctness.1", undefined, undefined],
      ["review.1/tests", "review.1/tests/tests.1", undefined, undefined],
      ["review.1/tests", "review.1/tests/tests.2", "review.1/tests/tests.1", "again"],
    ],
  );
  assert.match(noteOf(turnOf(w, "Report the review.")), /It said:\n\nOne test is missing\.\n\n/);
});

test("a helper started inside a branch works in the branch's worktree, and its starter is named by the parallel step", async (t) => {
  const ON = { mode: "on", max: 8, depth: 2 } as const;
  const w = world(t, [
    IMPLEMENT,
    { match: "The helper scout is done", calls: [handoff("Reviewed with the scout.")] },
    { match: "Review the last commits for bugs\\.$", calls: [start("scout", "Find the parser.")] },
    { match: "Find the parser\\.$", calls: [handoff("It is in src/parse.ts.")] },
    { match: "Review the tests\\.$", calls: [handoff("One test is missing.")] },
    { match: "Report the review\\.$", calls: [handoff("Reported.")] },
  ]);
  const p = plan("ticket", [
    agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
    parallel("review", [agent("correctness", "Review the last commits for bugs.", { helpers: ON }), agent("tests", "Review the tests.")], { exits: [exit("report")] }),
    agent("report", "Report the review."),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const correctness = placeOf(w, id, "review.1", "correctness");
  const scout = turnOf(w, "Find the parser.");
  assert.equal(scout.cwd, correctness.folder);
  assert.match(repliesOf(turnOf(w, "Review the last commits for bugs.").calls)[0]![1]!, new RegExp(`It shares your folder ${correctness.folder}\\.`));
  assert.deepEqual(repliesOf(scout.calls).at(-1), [
    true,
    "Handed off. This was the last step of the helper scout, so your message goes to the step correctness of the parallel step review, which started it. End your turn now.",
  ]);
  assert.match(noteOf(turnOf(w, "Report the review.")), /It said:\n\nReviewed with the scout\.\n\n/);
});

test("a kill with both branches at work goes on after a resume, each branch in its worktree and its session", async (t) => {
  const w = world(t, [
    IMPLEMENT,
    { match: "Review the last commits for bugs\\.$", hold: "never", calls: [] },
    { match: "Review the tests\\.$", hold: "never", calls: [] },
    { match: "^Continue the task\\.$", calls: [handoff("Resumed.")] },
    { match: "Report the review\\.$", calls: [handoff("Reported.")] },
  ]);
  const p = plan("ticket", [
    agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
    parallel("review", [agent("correctness", "Review the last commits for bugs."), agent("tests", "Review the tests.")], { exits: [exit("report")] }),
    agent("report", "Report the review."),
  ]);
  const both = ['"correctness": \\{\\s*"id"', '"tests": \\{\\s*"id"'].map((one) => `(?=[\\s\\S]*${one})`).join("");
  const { id, pid } = withEnv(killAt(`^${both}`), () => startRun(w.home, p, { project: w.projectDir }));
  await w.until("the worker to be killed", () => !alive(pid!), 15_000);
  assert.equal(shownStatus(w.record(id)), "interrupted");
  const sessionOf = (branch: string) => readState(w.run(id)).frames[`review.1/${branch}`]!.sessions[branch]!.id;
  const before = { correctness: sessionOf("correctness"), tests: sessionOf("tests") };
  const worktrees = w.record(id).worktrees;

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(w.record(id).worktrees, worktrees, "the resume made no new worktree");
  for (const name of ["correctness", "tests"] as const) {
    const resumed = w.turns().filter((line) => line.sessionId === before[name] && promptOf(line) === "Continue the task.");
    assert.equal(resumed.length, 1, `${name} went on in its session`);
    assert.equal(resumed[0]!.resume, true);
    assert.equal(resumed[0]!.cwd, placeOf(w, id, "review.1", name).folder);
  }
  assert.equal(entered(w, id).filter((event) => event[1] === "review.1").length, 1);
});

test("the project's setup runs in each branch's worktree with its variables, and the uncommitted changes of the parent's folder get a note", async (t) => {
  const w = world(t, [IMPLEMENT, BUGS_DONE(), TESTS_DONE(), DECIDE, REPORT]);
  commit(w, { ".sous/setup.sh": 'printf "%s|%s|%s" "$SOUS_FOLDER" "$SOUS_BRANCH" "$(pwd -P)" > setup.txt\n' });
  writeFileSync(join(w.projectDir, "draft.txt"), "Not committed.\n");
  const { id } = startRun(w.home, TICKET, { project: w.projectDir, place: "folder", setup: ".sous/setup.sh" });
  assert.equal(await w.settled(id), "done");

  for (const branch of ["correctness", "tests"]) {
    const place = placeOf(w, id, "review.1", branch);
    assert.equal(readFileSync(join(place.folder, "setup.txt"), "utf8"), `${place.folder}|${place.branch}|${realpathSync(place.folder)}`);
    assert.ok(!existsSync(join(place.folder, "draft.txt")), "the branch starts from the last commit");
  }
  assert.ok(!existsSync(join(w.projectDir, "setup.txt")), "a run in the project folder runs no setup there");
  const events = readEvents(w.run(id));
  assert.deepEqual(
    events.flatMap((event) => (event.kind === "script" ? [[event.frame, event.phase, event.code]] : [])).sort(),
    [
      ["review.1/correctness", "setup", 0],
      ["review.1/tests", "setup", 0],
    ],
  );
  for (const branch of ["correctness", "tests"]) {
    const setup = events.findIndex((event) => event.kind === "script" && event.frame === `review.1/${branch}`);
    const first = events.findIndex((event) => event.kind === "entered" && event.frame === `review.1/${branch}`);
    assert.ok(setup < first, `the setup ran in ${branch} before its first step`);
  }
  assert.deepEqual(
    events.flatMap((event) => (event.kind === "note" ? [[event.frame, event.text]] : [])),
    [["", `The folder ${w.projectDir} has changes that are not committed. The branches of review.1 start from its last commit, without them.`]],
  );
});

test("a setup that fails in a branch's worktree fails the run with its output", async (t) => {
  const w = world(t, [IMPLEMENT, BUGS_DONE(), TESTS_DONE(), DECIDE, REPORT]);
  commit(w, { ".sous/setup.sh": 'case "$SOUS_BRANCH" in *-tests) echo "no disk left" >&2; exit 3;; esac\n' });
  const { id } = startRun(w.home, TICKET, { project: w.projectDir, setup: ".sous/setup.sh" });
  assert.equal(await w.settled(id), "failed");
  assert.equal(w.record(id).reason, "The setup script .sous/setup.sh failed with exit code 3. Its output:\n\nno disk left");
  assert.ok(!w.turns().some((line) => promptOf(line) === "Review the tests of the last commits."), "the tests branch never worked");
});

test("discard runs the teardown in each worktree and removes every worktree and branch of the run", async (t) => {
  const w = world(t, [IMPLEMENT, BUGS_DONE(), TESTS_DONE(), DECIDE, REPORT]);
  commit(w, { ".sous/teardown.sh": 'pwd -P >> "$SOUS_PROJECT/../torn.txt"\n' });
  const { id } = startRun(w.home, TICKET, { project: w.projectDir, teardown: ".sous/teardown.sh" });
  assert.equal(await w.settled(id), "done");
  const worktrees = w.record(id).worktrees;
  assert.equal(worktrees.length, 3);
  const real = worktrees.map((one) => realpathSync(one.folder));

  assert.deepEqual(await discardRun(w.home, id), { notes: [] });
  assert.deepEqual(readFileSync(join(w.dir, "torn.txt"), "utf8").trim().split("\n"), real);
  for (const one of worktrees) {
    assert.ok(!existsSync(one.folder), `${one.folder} is gone`);
    assert.equal(git(w.projectDir, "branch", "--list", one.branch), "");
  }
});

test("a run with a parallel step, at any depth, does not start outside a git repository with a commit", (t) => {
  const w = world(t);
  const nested = plan("outer", [workflow("inner", plan("inner", [REVIEW]))]);
  const refused = { message: "A parallel step gives each branch a worktree, which needs a git repository with a commit." };
  const plain = join(w.dir, "plain");
  mkdirSync(plain);
  assert.throws(() => startRun(w.home, TICKET, { project: plain }), refused);
  assert.throws(() => startRun(w.home, nested, { project: plain, place: "folder" }), refused);
  const empty = join(w.dir, "empty");
  mkdirSync(empty);
  git(empty, "init", "--quiet");
  assert.throws(() => startRun(w.home, TICKET, { project: empty, place: "folder" }), refused);
  assert.deepEqual(listRuns(w.home), []);
});

test("the views show a parallel step's entry with a frame per branch, and its message once all ended", async (t) => {
  const w = world(t, [IMPLEMENT, BUGS_DONE({ hold: "go" }), TESTS_DONE(), DECIDE, REPORT]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  await w.until("the tests branch to end", () => readState(w.run(id)).frames["review.1/tests"]?.ended !== undefined);

  let review = runView(w.home, id).frame.steps[1]!;
  assert.equal(review.entries.length, 1);
  let entry = review.entries[0]!;
  assert.deepEqual([entry.path, entry.state, entry.message], ["review.1", "running", undefined]);
  assert.deepEqual(
    entry.frames.map((frame) => [frame.path, frame.kind, frame.workflow, frame.ended, frame.steps.map((step) => step.entries.map((one) => [one.path, one.state]))]),
    [
      ["review.1/correctness", "branch", "correctness", false, [[["review.1/correctness/correctness.1", "running"]]]],
      ["review.1/tests", "branch", "tests", true, [[["review.1/tests/tests.1", "done"]]]],
    ],
  );
  assert.deepEqual(runView(w.home, id).at, ["review.1/correctness/correctness.1"]);

  release(w, "go");
  assert.equal(await w.settled(id), "done");
  review = runView(w.home, id).frame.steps[1]!;
  entry = review.entries[0]!;
  assert.equal(entry.state, "done");
  assert.equal(entry.message, readMessage(w.run(id), "review.1"));
  assert.deepEqual(
    entry.artifacts.map((one) => [one.entry, one.file]),
    [
      ["review.1/correctness/correctness.1", "findings.md"],
      ["review.1/tests/tests.1", "findings.md"],
    ],
  );
  assert.deepEqual(
    entry.frames.map((frame) => [frame.path, frame.ended]),
    [
      ["review.1/correctness", true],
      ["review.1/tests", true],
    ],
  );
});

test("a branch that is a workflow step keeps the nested workflow's words in its step line, its exit line and its handoff's reply (decision 120)", async (t) => {
  const w = world(t, [IMPLEMENT, { match: "Fix what the lint found\\.$", calls: [handoff("Lint is clean.")] }, TESTS_DONE(), { match: "Report the review\\.$", calls: [handoff("Reported.")] }]);
  const p = plan("ticket", [
    agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
    parallel("review", [workflow("checks", plan("checks", [agent("fix", "Fix what the lint found.")])), agent("tests", "Review the tests of the last commits.", { outputs: [MISSING] })], { exits: [exit("report")] }),
    agent("report", "Report the review."),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const fix = turnOf(w, "Fix what the lint found.");
  const lines = noteOf(fix).split("\n\n");
  assert.equal(lines[0], "You are in the step fix of the workflow checks. This is entry 1.");
  assert.equal(lines.at(-2), "When the work of this step is done, call the tool handoff with your message. It ends the workflow checks, as its result.");
  assert.deepEqual(repliesOf(fix.calls), [[true, "Handed off. This was the last step of the workflow checks, so it ends with your message as its result. End your turn now."]]);
  // The branch written as one step, beside it, is named as a branch.
  const tests = turnOf(w, "Review the tests of the last commits.");
  assert.equal(noteOf(tests).split("\n\n")[0], "You are in the step tests of the parallel step review. This is entry 1.");
  assert.deepEqual(repliesOf(tests.calls).at(-1), [true, "Handed off. This ends the branch tests of the parallel step review, with your message as its result. End your turn now."]);
});
