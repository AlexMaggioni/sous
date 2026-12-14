// Where a parallel step's branches work and when they never start, on the fakes with a real worker
// process (design 8.2, 8.3, 6.9 and decision 123). The branches of a helper stopped while they
// wait for their setup never start, and the setups still running end the way a stop ends them. A
// run stopped while a branch's setup runs records no setup, and the resume runs it again. The note
// about changes the parent has not committed leaves out the paths the project's copy lists, read
// literally, and only a branch that goes on gets it. A start of a helper whose workflow has a
// parallel step is refused when the starter's folder is no git repository with a commit.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { resumeRun, stopRun, tellRun } from "../src/control.js";
import { change, readEvents } from "../src/events.js";
import { startRun } from "../src/dispatch.js";
import { readState } from "../src/store.js";
import { agent, exit, parallel, plan } from "./helpers/plan.js";
import { git, handoff, promptOf, release, repliesOf, waitFor, world, type World } from "./helpers/world.js";

/** Writes these files into the folder and, when it is the project, commits them. */
function commit(w: World, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(w.projectDir, path)), { recursive: true });
    writeFileSync(join(w.projectDir, path), text);
    git(w.projectDir, "add", "-f", path);
  }
  git(w.projectDir, "commit", "--quiet", "-m", "Add files");
}

/** A saved workflow of one parallel step, whose branches a and b each run one step. */
const FAN = "name: fan\nsteps:\n  - id: fan\n    parallel:\n      - { id: a, prompt: Do a. }\n      - { id: b, prompt: Do b. }\n";

/** The script events of a run, as [frame, phase, code]. */
const scripts = (w: World, id: string) => readEvents(w.run(id)).flatMap((event) => (event.kind === "script" ? [[event.frame, event.phase, event.code]] : []));

/** The branches of a run's state that wait for their setup. */
const atSetup = (w: World, id: string): number => Object.values(readState(w.run(id)).branches ?? {}).filter((branch) => branch.waits === "setup").length;

test("the branches of a helper stopped while their setup runs never start, and the stop ends those setups", async (t) => {
  const w = world(t, [
    { match: "Hand off now\\.$", calls: [handoff("Left the fan.")] },
    { match: "Lead\\.$", calls: [{ tool: "start", args: { name: "fan" } }] },
    { match: "Do a\\.$", calls: [handoff("A.")] },
    { match: "Do b\\.$", calls: [handoff("B.")] },
    { match: "After\\.$", calls: [handoff("After.")] },
  ]);
  // The setup in the fan's branches' worktrees runs long, so only a stop ends it in time.
  commit(w, { ".sous/setup.sh": 'case "$SOUS_BRANCH" in *-fan-1-*) sleep 30;; esac\n', ".sous/workflows/fan.yaml": FAN });
  const ON = { mode: "on", max: 8, depth: 2 } as const;
  const p = plan("ticket", [agent("lead", "Lead.", { helpers: ON, exits: [exit("after")] }), agent("after", "After.")]);
  const { id } = startRun(w.home, p, { project: w.projectDir, setup: ".sous/setup.sh" });
  await w.until("the fan's branches to run their setup", () => atSetup(w, id) === 2 && w.record(id).scriptPids?.length === 2);

  tellRun(w.home, id, { text: "Hand off now." });
  await w.until("the lead to hand off", () => readEvents(w.run(id)).some((event) => event.kind === "handoff" && event.entry === "lead.1"));
  await w.until("the stop of the fan to end the setups of its branches", () => w.record(id).scriptPids === undefined, 5_000);
  assert.equal(await w.settled(id), "done");

  assert.deepEqual(w.turns().map(promptOf), ["Lead.", "Hand off now.", "After."]);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "helper" ? [[event.name, event.what]] : [])),
    [
      ["fan", "started"],
      ["fan", "stopped"],
    ],
  );
  assert.deepEqual(scripts(w, id), [["", "setup", 0]], "a setup that the stop ended records nothing");
  const state = readState(w.run(id));
  assert.equal(atSetup(w, id), 0, "no branch waits for its setup");
  for (const path of ["lead.1/~fan/fan.1/a", "lead.1/~fan/fan.1/b"]) assert.equal(state.frames[path]?.current, undefined, `${path} has no entry at work`);
  assert.ok(!readEvents(w.run(id)).some((event) => event.kind === "entered" && event.frame.startsWith("lead.1/~fan/fan.1/")), "no step of a branch was entered");
});

test("a run stopped while its branches' setup runs records no setup, and the resume runs it again before each branch's first step", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [handoff("Implemented.")] },
    { match: "Review A\\.$", calls: [handoff("A done.")] },
    { match: "Review B\\.$", calls: [handoff("B done.")] },
    { match: "Report\\.$", calls: [handoff("Reported.")] },
  ]);
  commit(w, { ".sous/setup.sh": `case "$SOUS_BRANCH" in *-review-1-*) ${waitFor(w, "go")};; esac\n` });
  const p = plan("ticket", [
    agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
    parallel("review", [agent("a", "Review A."), agent("b", "Review B.")], { exits: [exit("report")] }),
    agent("report", "Report."),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir, setup: ".sous/setup.sh" });
  await w.until("both branches to run their setup", () => atSetup(w, id) === 2 && w.record(id).scriptPids?.length === 2);

  assert.equal((await stopRun(w.home, id)).status, "stopped");
  assert.equal(w.record(id).scriptPids, undefined, "the stop ended both setups");
  assert.deepEqual(scripts(w, id), [["", "setup", 0]]);
  assert.deepEqual(w.turns().map(promptOf), ["Implement the ticket."]);
  assert.equal(atSetup(w, id), 2, "both branches still wait for their setup");

  release(w, "go");
  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(scripts(w, id).sort(), [
    ["", "setup", 0],
    ["review.1/a", "setup", 0],
    ["review.1/b", "setup", 0],
  ]);
  const events = readEvents(w.run(id));
  for (const branch of ["a", "b"]) {
    const setup = events.findIndex((event) => event.kind === "script" && event.frame === `review.1/${branch}`);
    const first = events.findIndex((event) => event.kind === "entered" && event.frame === `review.1/${branch}`);
    assert.ok(setup >= 0 && setup < first, `the setup ran in ${branch} before its first step`);
  }
});

test("the note about uncommitted changes leaves out the files the project's copy lists, which each branch's worktree gets", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [handoff("Implemented.")] },
    { match: "Review A\\.$", calls: [handoff("A done.")] },
    { match: "Review B\\.$", calls: [handoff("B done.")] },
    { match: "Report\\.$", calls: [handoff("Reported.")] },
  ]);
  const p = plan("ticket", [
    agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
    parallel("review", [agent("a", "Review A."), agent("b", "Review B.")], { exits: [exit("report")] }),
    agent("report", "Report."),
  ]);
  writeFileSync(join(w.projectDir, ".env.local"), "TOKEN=1\n");
  const notes = (id: string) => readEvents(w.run(id)).flatMap((event) => (event.kind === "note" ? [event.text] : []));

  // In the run's worktree, the copied file is the only change.
  const { id } = startRun(w.home, p, { project: w.projectDir, copy: [".env.local"] });
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(notes(id), []);
  for (const branch of ["a", "b"]) {
    const folder = join(w.home.worktrees, `${id}-review-1-${branch}`);
    assert.equal(readFileSync(join(folder, ".env.local"), "utf8"), "TOKEN=1\n", `the ${branch} branch's worktree has the copied file`);
  }

  // In the project folder, another change still gets the note.
  writeFileSync(join(w.projectDir, "draft.txt"), "Not committed.\n");
  const again = startRun(w.home, p, { project: w.projectDir, place: "folder", copy: [".env.local"] }).id;
  assert.equal(await w.settled(again), "done");
  assert.deepEqual(notes(again), [`The folder ${w.projectDir} has changes that are not committed. The branches of review.1 start from its last commit, without them.`]);
});

test("a start of a helper whose workflow has a parallel step is refused when the starter's folder is no git repository with a commit", async (t) => {
  const w = world(t, [{ match: "Lead\\.$", calls: [{ tool: "start", args: { name: "fan" } }, handoff("Led.")] }]);
  const ON = { mode: "on", max: 8, depth: 2 } as const;
  const p = plan("ticket", [agent("lead", "Lead.", { helpers: ON })]);
  const refused = "The helper fan did not start: A parallel step gives each branch a worktree, which needs a git repository with a commit.";

  const plain = join(w.dir, "plain");
  const empty = join(w.dir, "empty");
  for (const folder of [plain, empty]) {
    mkdirSync(join(folder, ".sous", "workflows"), { recursive: true });
    writeFileSync(join(folder, ".sous", "workflows", "fan.yaml"), FAN);
  }
  git(empty, "init", "--quiet");

  for (const folder of [plain, empty]) {
    const { id } = startRun(w.home, p, { project: folder });
    assert.equal(await w.settled(id), "done");
    const lead = w.turns().filter((line) => line.cwd === folder);
    assert.equal(lead.length, 1);
    assert.deepEqual(repliesOf(lead[0]!.calls)[0], [false, refused], `refused in ${folder}`);
    assert.ok(!readEvents(w.run(id)).some((event) => event.kind === "helper"), "no helper started");
    assert.deepEqual(w.record(id).worktrees, [], "no worktree was made");
  }
});

test("the note about uncommitted changes leaves out the copy's paths read literally, as the copy reads them, so a name like a glob hides no other file", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [handoff("Implemented.")] },
    { match: "Review A\\.$", calls: [handoff("A done.")] },
    { match: "Report\\.$", calls: [handoff("Reported.")] },
  ]);
  const p = plan("ticket", [
    agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
    parallel("review", [agent("a", "Review A.")], { exits: [exit("report")] }),
    agent("report", "Report."),
  ]);
  const noted = async (copy: string[], files: string[]): Promise<boolean> => {
    git(w.projectDir, "clean", "-fdq");
    for (const file of files) {
      mkdirSync(dirname(join(w.projectDir, file)), { recursive: true });
      writeFileSync(join(w.projectDir, file), "x\n");
    }
    const { id } = startRun(w.home, p, { project: w.projectDir, place: "folder", copy });
    assert.equal(await w.settled(id), "done", w.record(id).reason);
    return readEvents(w.run(id)).some((event) => event.kind === "note" && event.text.includes("has changes that are not committed"));
  };

  assert.equal(await noted(["conf[dev].json", "config"], ["conf[dev].json", "config/a.json"]), false, "the copied file and the copied folder are no change");
  assert.equal(await noted(["conf[dev].json", "config"], ["conf[dev].json", "config/a.json", "confd.json"]), true, "conf[dev].json leaves out only itself, not confd.json");
  assert.equal(await noted([".env.*", "config"], [".env.local", "config/a.json"]), true, ".env.* leaves out only a file of that name, not .env.local");
});

test("a branch that no longer waits once its worktree is made gets no note about uncommitted changes, as only a branch that goes on gets it", async (t) => {
  const w = world(t, [{ match: "Implement the ticket\\.$", calls: [handoff("Implemented.")] }]);
  const p = plan("ticket", [
    agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
    parallel("review", [agent("a", "Review A."), agent("b", "Review B.")], { exits: [exit("report")] }),
    agent("report", "Report."),
  ]);
  // git runs the post-checkout hook while it makes each worktree. In branch a's, it holds the make
  // until the test has changed the state.
  const hook = join(w.projectDir, ".git", "hooks", "post-checkout");
  mkdirSync(dirname(hook), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\ncase "$PWD" in *-review-1-a) touch '${join(w.dir, "making-a")}'; ${waitFor(w, "go")};; esac\n`);
  chmodSync(hook, 0o755);
  writeFileSync(join(w.projectDir, "draft.txt"), "Not committed.\n");

  const { id } = startRun(w.home, p, { project: w.projectDir, place: "folder" });
  await w.until("git to make branch a's worktree", () => existsSync(join(w.dir, "making-a")));
  // The branches stop waiting, as a stop of the frame above them leaves them.
  change(w.run(id), (state) => {
    for (const path of ["review.1/a", "review.1/b"]) delete state.branches![path]!.waits;
  });
  release(w, "go");
  await w.settled(id);

  const notes = readEvents(w.run(id)).flatMap((event) => (event.kind === "note" ? [event.text] : []));
  assert.deepEqual(
    notes.filter((text) => text.includes("has changes that are not committed")),
    [],
  );
  assert.deepEqual(w.turns().map(promptOf), ["Implement the ticket."], "no branch started");
});
