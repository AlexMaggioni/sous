// The person's approval of a helper under `helpers: ask`, on the fakes with a real worker process
// (design 8.3, 17.3 and decisions 116 and 124): the person approves with the helper's frame path,
// the approval and approved events carry the starter's entry in `entry` and the frame path in
// `helper`, and a helper with place: worktree gets its worktree only once approved, where the
// project's setup runs first. The helper holds its worktree's name from the moment the approval is
// asked, so it gets the worktree its approval names, and a refused helper keeps that name's line,
// which discard passes over.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { approveRun } from "../src/control.js";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/dispatch.js";
import { discardRun } from "../src/runs.js";
import { runView } from "../src/views.js";
import { write } from "./helpers/files.js";
import { agent, exit, parallel, plan } from "./helpers/plan.js";
import { git, handoff, promptOf, release, waitFor, world, type FakeCallRule, type World } from "./helpers/world.js";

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
  assert.equal(git(w.projectDir, "branch", "--list", branch), "", "no git branch before the approval");
  assert.deepEqual(
    w.record(id).worktrees,
    [
      { folder: join(w.home.worktrees, id), branch: `sous/${id}` },
      { folder, branch, frame: "implement.1/~scout", unmade: true },
    ],
    "the helper holds its worktree's name from the ask, with nothing made",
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

/** The one turn whose step prompt is `prompt`. */
function turnOf(w: World, prompt: string) {
  const found = w.turns().filter((line) => promptOf(line) === prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  return found[0]!;
}

/** Two branches that run at once, each with a helper under ask whose worktree names come out the same: p.1/1/1.1/~1-1-x and p.1/1-1/1-1.1/~x both give <run>-p-1-1-1-1-1-1-x. */
const TWINS = plan("ticket", [
  parallel(
    "p",
    [agent("1", "Lead one.", { helpers: { mode: "ask", max: 2, depth: 3 } }), agent("1-1", "Lead two.", { helpers: { mode: "ask", max: 2, depth: 3 } })],
    { exits: [exit("report")] },
  ),
  agent("report", "Report."),
]);

test("two helpers under ask whose worktree names come out the same each get the worktree their approval named, whichever the person approves first", async (t) => {
  const w = world(t, [
    { match: "Lead one\\.$", calls: [start("1-1-x", "Find one.", { place: "worktree" })] },
    { match: "Lead two\\.$", calls: [start("x", "Find two.", { place: "worktree" })] },
    { match: "Find one\\.$", calls: [handoff("Found one.")] },
    { match: "Find two\\.$", calls: [handoff("Found two.")] },
    { match: "The helper 1-1-x is done", calls: [handoff("Led one.")] },
    { match: "The helper x is done", calls: [handoff("Led two.")] },
    { match: "Report\\.$", calls: [handoff("Reported.")] },
  ]);
  const { id } = startRun(w.home, TWINS, { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");
  // The branch each approval names, by the helper's frame path, in the order the helpers asked.
  const named = new Map(readEvents(w.run(id)).flatMap((event) => (event.kind === "approval" ? [[event.helper!, event.text.match(/on the new branch (\S+), made from/)?.[1]] as const] : [])));
  const base = `sous/${id}-p-1-1-1-1-1-1-x`;
  assert.deepEqual([...named.values()].sort(), [base, `${base}-2`], "the two approvals name two branches");

  // The helper that asked last is approved first, so it makes its worktree first.
  const [first, last] = [...named.keys()];
  approveRun(w.home, id, { entry: last! });
  assert.equal(await w.settled(id), "waiting");
  approveRun(w.home, id, { entry: first! });
  assert.equal(await w.settled(id), "done", w.record(id).reason);

  for (const [path, prompt] of [
    ["p.1/1/1.1/~1-1-x", "Find one."],
    ["p.1/1-1/1-1.1/~x", "Find two."],
  ] as const) {
    const branch = named.get(path)!;
    const folder = join(w.home.worktrees, branch.slice("sous/".length));
    assert.equal(turnOf(w, prompt).cwd, folder, `${path} works in the worktree its approval named`);
    assert.equal(git(folder, "branch", "--show-current"), branch);
    assert.deepEqual(
      w.record(id).worktrees.filter((one) => one.frame === path),
      [{ folder, branch, frame: path }],
    );
  }
});

test("a refused helper keeps the line of its worktree's name, and discard passes over that line, whose folder and branch were never made", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.", { place: "worktree" })] },
    { match: "The person refused", calls: [handoff("Done without it.")] },
  ]);
  const torn = join(w.dir, "torn.txt");
  write(w.projectDir, { "teardown.sh": `#!/bin/sh\npwd -P >> '${torn}'\n` });
  git(w.projectDir, "add", "teardown.sh");
  git(w.projectDir, "commit", "--quiet", "-m", "Teardown");
  const { id } = startRun(w.home, TICKET, { project: w.projectDir, teardown: "teardown.sh" });
  assert.equal(await w.settled(id), "waiting");
  assert.equal(approveRun(w.home, id, { exit: "refuse" }), "Chose the exit refuse at implement.1/~scout.");
  assert.equal(await w.settled(id), "done", w.record(id).reason);
  assert.equal(w.record(id).result, "Done without it.");

  const run = join(w.home.worktrees, id);
  const name = `${id}-implement-1-scout`;
  const folder = join(w.home.worktrees, name);
  const branch = `sous/${name}`;
  assert.deepEqual(
    w.record(id).worktrees,
    [
      { folder: run, branch: `sous/${id}` },
      { folder, branch, frame: "implement.1/~scout", unmade: true },
    ],
    "the refused helper keeps its line, with nothing made",
  );
  assert.equal(existsSync(folder), false, "no worktree for the refused helper");
  assert.equal(git(w.projectDir, "branch", "--list", branch), "", "no git branch for the refused helper");

  // Another program then makes a git branch and a folder of that name, which the run never made.
  git(w.projectDir, "branch", branch);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "mine.txt"), "mine\n");
  const real = realpathSync(run);
  assert.deepEqual(await discardRun(w.home, id), { notes: [] });
  assert.deepEqual(readFileSync(torn, "utf8").trim().split("\n"), [real], "the teardown ran in the run's worktree only");
  assert.equal(git(w.projectDir, "branch", "--list", branch).replace(/^[*+ ]+/, ""), branch, "discard leaves the git branch the run never made");
  assert.equal(readFileSync(join(folder, "mine.txt"), "utf8"), "mine\n", "discard leaves the folder the run never made");
  assert.equal(existsSync(run), false, "discard removes the run's own worktree");
  assert.equal(git(w.projectDir, "branch", "--list", `sous/${id}`), "", "discard deletes the run's own git branch");
});

test("a git branch the run did not make holds its name at the ask too: the approval names the next number, and the helper works there", async (t) => {
  const w = world(t);
  w.rules([
    { match: "Implement the ticket\\.$", calls: [{ tool: "Bash", args: { command: waitFor(w, "go") } }, start("scout", "Find the parser.", { place: "worktree" })] },
    { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  // Before the agent starts its helper, another program makes a git branch of the helper's worktree's name.
  const taken = `sous/${id}-implement-1-scout`;
  git(w.projectDir, "branch", taken);
  const commit = git(w.projectDir, "rev-parse", taken);
  release(w, "go");
  assert.equal(await w.settled(id), "waiting");

  const name = `${id}-implement-1-scout-2`;
  const folder = join(w.home.worktrees, name);
  const branch = `sous/${name}`;
  const [wait] = runView(w.home, id).waits;
  assert.ok(wait?.text.includes(`on the new branch ${branch}, made from`), wait?.text);
  assert.equal(approveRun(w.home, id, {}), "Chose the exit approve at implement.1/~scout.");
  assert.equal(await w.settled(id), "done", w.record(id).reason);
  assert.equal(turnOf(w, "Find the parser.").cwd, folder, "the helper works in the worktree its approval named");
  assert.equal(git(folder, "branch", "--show-current"), branch);
  assert.deepEqual(w.record(id).worktrees, [
    { folder: join(w.home.worktrees, id), branch: `sous/${id}` },
    { folder, branch, frame: "implement.1/~scout" },
  ]);
  assert.equal(git(w.projectDir, "rev-parse", taken), commit, "the outside branch is as it was");
});
