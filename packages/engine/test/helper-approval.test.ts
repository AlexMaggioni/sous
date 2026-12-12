// The person's approval of a helper under `helpers: ask`, on the fakes with a real worker process
// (design 8.3, 17.3 and decision 116): the person approves with the helper's frame path, the
// approval and approved events carry the starter's entry in `entry` and the frame path in
// `helper`, and a helper with place: worktree gets its worktree only once approved, where the
// project's setup runs first.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { approveRun } from "../src/control.js";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/runs.js";
import { runView } from "../src/views.js";
import { write } from "./helpers/files.js";
import { agent, plan } from "./helpers/plan.js";
import { git, handoff, promptOf, world, type FakeCallRule, type World } from "./helpers/world.js";

/** A ticket of one step whose agent asks the person before each helper. */
const TICKET = plan("ticket", [agent("implement", "Implement the ticket.", { helpers: { mode: "ask", max: 2, depth: 2 } })]);

/** A call of the tool start. */
const start = (name: string, prompt: string, more: Record<string, unknown> = {}): FakeCallRule => ({ tool: "start", args: { name, prompt, ...more } });

/** The approval and approved events of a run, each with every field but its seq and time. */
const choices = (w: World, id: string) =>
  readEvents(w.run(id)).flatMap((event) => {
    if (event.kind !== "approval" && event.kind !== "approved") return [];
    const { seq: _seq, at: _at, ...rest } = event;
    return [rest];
  });

test("the approval of a helper and the person's choice carry the starter's entry in entry and the helper's frame path in helper", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser."), start("critic", "Read the tests.")] },
    { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
    { match: "The person refused", calls: [] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");
  assert.deepEqual(
    runView(w.home, id).waits.map((wait) => wait.entry),
    ["implement.1/~scout", "implement.1/~critic"],
    "the person approves each by the helper's frame path",
  );
  assert.equal(approveRun(w.home, id, { entry: "implement.1/~critic", exit: "refuse", note: "Not now." }), "Chose the exit refuse at implement.1/~critic.");
  assert.equal(approveRun(w.home, id, { entry: "implement.1/~scout" }), "Chose the exit approve at implement.1/~scout.");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Done.");

  const text = (name: string, task: string) =>
    `implement.1 asks to start the helper ${name}: a plain session on Claude Code, since no workflow or agent is named ${name}.\n\nIts task:\n\n${task}`;
  assert.deepEqual(choices(w, id), [
    { kind: "approval", frame: "", entry: "implement.1", text: text("scout", "Find the parser."), exits: ["approve", "refuse"], inputs: [], helper: "implement.1/~scout" },
    { kind: "approval", frame: "", entry: "implement.1", text: text("critic", "Read the tests."), exits: ["approve", "refuse"], inputs: [], helper: "implement.1/~critic" },
    { kind: "approved", frame: "", entry: "implement.1", helper: "implement.1/~critic", exit: "refuse", note: "Not now." },
    { kind: "approved", frame: "", entry: "implement.1", helper: "implement.1/~scout", exit: "approve" },
  ]);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "helper" ? [[event.name, event.what]] : [])),
    [
      ["critic", "refused"],
      ["scout", "started"],
      ["scout", "ended"],
    ],
  );
});

test("under ask, a helper with place worktree gets its worktree once the person approves, and the project's setup runs there first", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.", { place: "worktree", why: "To keep my folder clean." })] },
    { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  write(w.projectDir, { "setup.sh": "#!/bin/sh\npwd > setup-ran\n" });
  git(w.projectDir, "add", "setup.sh");
  git(w.projectDir, "commit", "--quiet", "-m", "Setup");
  const { id } = startRun(w.home, TICKET, { project: w.projectDir, setup: "setup.sh" });
  assert.equal(await w.settled(id), "waiting");

  const name = `${id}-implement-1-scout`;
  const folder = join(w.home.worktrees, name);
  const branch = `sous/${name}`;
  const runFolder = w.record(id).folder;
  assert.deepEqual(
    runView(w.home, id).waits.map((wait) => [wait.entry, wait.text]),
    [
      [
        "implement.1/~scout",
        `implement.1 asks to start the helper scout: a plain session on Claude Code, since no workflow or agent is named scout. It works in a worktree of its own, on the new branch ${branch}, made from the last commit in ${runFolder}. The project's setup runs there first. Why: To keep my folder clean.\n\nIts task:\n\nFind the parser.`,
      ],
    ],
  );
  assert.equal(existsSync(folder), false, "no worktree before the approval");
  assert.deepEqual(
    w.record(id).worktrees.map((one) => one.branch),
    [`sous/${id}`],
    "only the run's own worktree before the approval",
  );

  assert.equal(approveRun(w.home, id, {}), "Chose the exit approve at implement.1/~scout.");
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(w.turns().map(promptOf), ["Implement the ticket.", "Find the parser.", "Found it."]);
  assert.equal(w.turns()[1]!.cwd, folder, "the helper works in its worktree");
  assert.equal(readFileSync(join(folder, "setup-ran"), "utf8").trim(), folder);
  assert.deepEqual(w.record(id).worktrees.at(-1), { folder, branch, frame: "implement.1/~scout" });
  assert.equal(git(folder, "branch", "--show-current"), branch);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "script" ? [[event.frame, event.phase, event.code]] : [])),
    [
      ["", "setup", 0],
      ["implement.1/~scout", "setup", 0],
    ],
  );
});
