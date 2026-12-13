// The views of a run (design 17.4), on the fakes with a real worker process: the RunView and the
// RunRow of a run that waits for the person, of one whose worker has saved a question and not yet
// appended its event, of one that is blocked at a step's cap, and of one that is done.

import assert from "node:assert/strict";
import { test } from "node:test";
import { tellRun } from "../src/control.js";
import { readEntry } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/dispatch.js";
import { readState } from "../src/store.js";
import { runRows, runView } from "../src/views.js";
import { agent, exit, plan } from "./helpers/plan.js";
import { ask, handoff, withEnv, world } from "./helpers/world.js";

// A file URL, so a path with a space stays one word of NODE_OPTIONS.
const KILLER = new URL("./helpers/kill-after-save.mjs", import.meta.url).href;

test("the view of a run that waits shows the question, the entry that asks, and the calls it allows", async (t) => {
  const w = world(t, [
    { match: "Build the store", calls: [ask("Which database should I use?")] },
    { match: "^The person answered", calls: [handoff("Built on SQLite.")] },
  ]);
  const p = plan("store", [agent("build", "Build the store.", { settings: { model: "opus", effort: "high", agent: "builder", avatar: { shape: "hex", color: "teal" } } })]);
  const { id } = startRun(w.home, p, { project: w.projectDir, inputs: { topic: "storage" } });
  assert.equal(await w.settled(id), "waiting");

  const view = runView(w.home, id);
  const record = w.record(id);
  assert.deepEqual(
    [view.id, view.status, view.title, view.project, view.folder, view.place, view.branch, view.inputs, view.handsOff],
    [id, "waiting", "store", w.projectDir, record.folder, "worktree", record.branch, { topic: "storage" }, false],
  );
  assert.equal(view.workflow, undefined);
  assert.equal(view.endedAt, undefined);
  const asked = view.events.find((event) => event.kind === "question")!;
  // The step names the agent builder, so the wait carries its name (decision 102).
  assert.deepEqual(view.waits, [{ kind: "question", entry: "build.1", text: "Which database should I use?", since: asked.at, avatar: { shape: "hex", color: "teal" }, agent: "builder" }]);
  assert.deepEqual(view.at, []);
  assert.deepEqual(view.can, { tell: true, approve: false, stop: true, resume: false, discard: true });
  assert.deepEqual([view.frame.path, view.frame.kind, view.frame.workflow, view.frame.ended], ["", "root", "store", false]);

  const [step] = view.frame.steps;
  const [turn] = w.turns();
  assert.deepEqual(
    { ...step!, entries: [] },
    {
      id: "build",
      kind: "agent",
      agent: "builder",
      avatar: { shape: "hex", color: "teal" },
      harness: "claude",
      model: "opus",
      effort: "high",
      exits: [{ name: "done", to: "done", taken: 0 }],
      state: "waiting",
      entries: [],
    },
  );
  assert.deepEqual(step!.entries, [
    {
      path: "build.1",
      entry: 1,
      state: "waiting",
      startedAt: readEntry(w.run(id), "build.1")!.startedAt,
      sessionId: turn!.sessionId,
      turns: 1,
      artifacts: [],
      scripts: [],
      frames: [],
    },
  ]);
  assert.deepEqual(
    view.events.map((event) => event.kind),
    ["entered", "question", "status"],
  );

  const rows = runRows(w.home);
  assert.deepEqual(rows, [{ id, status: "waiting", title: "store", project: w.projectDir, createdAt: record.createdAt, waits: view.waits, at: [] }]);

  // Once the person answered, the row stops showing the question, even before the worker took the answer in.
  tellRun(w.home, id, { text: "Use SQLite." });
  assert.deepEqual(runView(w.home, id).waits, []);
  assert.equal(await w.settled(id), "done");
});

test("a question the worker saved in state.json and has not appended to events.jsonl yet shows in the view with its event", async (t) => {
  const w = world(t, [
    { match: "Build the store", calls: [ask("Which database should I use?")] },
    { match: "^The person answered", calls: [handoff("Built on SQLite.")] },
  ]);
  const p = plan("store", [agent("build", "Build the store.")]);
  // The worker stops right after the save of the state that names the question, before it appends the question's event.
  const pause = { NODE_OPTIONS: `--import ${KILLER}`, SOUS_TEST_KILL_MATCH: '"asked": \\{', SOUS_TEST_KILL_SIGNAL: "SIGSTOP" };
  const { id, pid } = withEnv(pause, () => startRun(w.home, p, { project: w.projectDir }));
  const run = w.run(id);
  await w.until("the worker to save the question", () => readState(run).frames[""]?.current?.asked !== undefined);
  assert.ok(!readEvents(run).some((event) => event.kind === "question"), "events.jsonl does not have the question yet");

  // The API's wait, and so `sous wait`, answers with this view as soon as it shows a wait.
  const view = runView(w.home, id);
  assert.equal(view.status, "running");
  const asked = view.events.find((event) => event.kind === "question");
  assert.ok(asked, "the view holds the question's event");
  assert.deepEqual(view.waits, [{ kind: "question", entry: "build.1", text: "Which database should I use?", since: asked.at, avatar: { shape: "circle", color: "sage" } }]);
  assert.deepEqual(runRows(w.home)[0]!.waits, view.waits);

  process.kill(pid!, "SIGCONT");
  assert.equal(await w.settled(id), "waiting");
  // The event the view showed is the one the worker appended.
  assert.deepEqual(
    readEvents(run).find((event) => event.kind === "question"),
    asked,
  );
  tellRun(w.home, id, { text: "Use SQLite." });
  assert.equal(await w.settled(id), "done");
});

test("the view of a blocked run shows the cap's reason, the entry where it stopped, and the exits taken", async (t) => {
  const w = world(t, [
    { match: "Write it", calls: [handoff("A draft.")] },
    { match: "Review it", calls: [handoff("Shorter, please.", "again")] },
  ]);
  const loop = plan("loop", [
    agent("write", "Write it.", { exits: [exit("review")], maxEntries: 2 }),
    agent("review", "Review it.", { exits: [exit("again", "write", "The draft needs work."), exit("ship", "done")] }),
  ]);
  const { id } = startRun(w.home, loop, { project: w.projectDir });
  assert.equal(await w.settled(id), "blocked");

  const view = runView(w.home, id);
  assert.equal(view.status, "blocked");
  assert.equal(view.reason, "The step write was entered 2 times, its cap.");
  assert.ok(view.endedAt);
  assert.deepEqual([view.waits, view.at, view.frame.ended], [[], [], false]);
  assert.deepEqual(view.can, { tell: false, approve: false, stop: false, resume: true, discard: true });

  const [write, review] = view.frame.steps;
  assert.deepEqual(
    [write!.state, write!.maxEntries, write!.exits],
    ["done", 2, [{ name: "review", to: "review", taken: 2 }]],
  );
  assert.deepEqual(
    write!.entries.map((entry) => [entry.path, entry.state, entry.from, entry.exit, entry.message]),
    [
      ["write.1", "done", undefined, "review", "A draft."],
      ["write.2", "done", "review.1", "review", "A draft."],
    ],
  );
  assert.deepEqual(
    [review!.state, review!.exits],
    [
      "blocked",
      [
        { name: "again", to: "write", when: "The draft needs work.", taken: 1 },
        { name: "ship", to: "done", taken: 0 },
      ],
    ],
  );
  assert.deepEqual(
    review!.entries.map((entry) => [entry.path, entry.state, entry.from, entry.exit, entry.message, entry.endedAt === undefined]),
    [
      ["review.1", "done", "write.1", "again", "Shorter, please.", false],
      ["review.2", "blocked", "write.2", undefined, "Shorter, please.", true],
    ],
  );
  assert.equal(review!.entries[1]!.sessionId, review!.entries[0]!.sessionId);
});

test("the view of a done run shows the result, every entry done, and only discard allowed", async (t) => {
  const w = world(t, [
    { match: "Plan the change", calls: [handoff("Change the parser.")] },
    { match: "Make the change", calls: [handoff("The parser is changed.")] },
  ]);
  const p = plan("change", [agent("plan", "Plan the change.", { exits: [exit("build")] }), agent("build", "Make the change.", { harness: "codex" })]);
  const { id } = startRun(w.home, p, { project: w.projectDir, place: "folder", handsOff: true });
  assert.equal(await w.settled(id), "done");

  const view = runView(w.home, id);
  assert.deepEqual(
    [view.status, view.result, view.reason, view.place, view.folder, view.branch, view.handsOff],
    ["done", "The parser is changed.", undefined, "folder", w.projectDir, undefined, true],
  );
  assert.ok(view.endedAt);
  assert.deepEqual([view.waits, view.at, view.frame.ended, view.artifacts, view.scripts], [[], [], true, [], []]);
  assert.deepEqual(view.can, { tell: false, approve: false, stop: false, resume: false, discard: true });
  assert.deepEqual(
    view.frame.steps.map((step) => [step.id, step.harness, step.state, step.exits.map((one) => [one.name, one.taken])]),
    [
      ["plan", "claude", "done", [["build", 1]]],
      ["build", "codex", "done", [["done", 1]]],
    ],
  );
  const entries = view.frame.steps.flatMap((step) => step.entries);
  assert.deepEqual(
    entries.map((entry) => [entry.path, entry.state, entry.exit, entry.message, entry.turns, typeof entry.sessionId, typeof entry.endedAt]),
    [
      ["plan.1", "done", "build", "Change the parser.", 1, "string", "string"],
      ["build.1", "done", "done", "The parser is changed.", 1, "string", "string"],
    ],
  );
  assert.deepEqual(
    view.events.filter((event) => event.kind === "handoff").map((event) => [event.entry, event.exit, event.to]),
    [
      ["plan.1", "build", "build"],
      ["build.1", "done", "done"],
    ],
  );

  const [row] = runRows(w.home, { status: "done" });
  assert.deepEqual([row!.id, row!.status, row!.endedAt], [id, "done", view.endedAt]);
  assert.deepEqual(runRows(w.home, { status: "waiting" }), []);
  assert.deepEqual(runRows(w.home, { project: "/nowhere" }), []);
});
