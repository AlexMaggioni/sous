// The dev command's commands for runs (design 10.1 and 14), on the fakes with a real worker
// process: run with --wait and --json, the exit codes of wait (done 0, failed 1, wrong call 2,
// waiting 3, stopped 4, timeout 5, blocked 6), and status, tell, resume, log and discard, which
// print what the engine's functions give.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { EventView, RunRow, RunView } from "@sous-run/sdk";
import type { Plan } from "../src/plan.js";
import { startRun } from "../src/runs.js";
import { readEvents } from "../src/events.js";
import { dev } from "./helpers/dev.js";
import { agent, exit, plan } from "./helpers/plan.js";
import { ask, handoff, world, type World } from "./helpers/world.js";

/** Writes `p` to a JSON file in the world's folder and gives its path. */
function planFile(w: World, p: Plan, name = "plan.json"): string {
  const file = join(w.dir, name);
  writeFileSync(file, JSON.stringify(p));
  return file;
}

/** Runs the dev command in the world's project, on the world's home. */
const devIn = (w: World, args: string[]) => dev(args, { home: w.home.home, cwd: w.projectDir });

test("run --wait --json exits 0 for a done run and prints its id, status, result, artifacts and scripts", async (t) => {
  const w = world(t, [{ match: "Fix the bug", calls: [handoff("Fixed the bug.")] }]);
  const file = planFile(w, plan("fix", [agent("fix", "Fix the bug.")]));

  const ran = devIn(w, ["run", file, "--wait", "--json"]);
  assert.equal(ran.code, 0, ran.err);
  const answer = JSON.parse(ran.out) as { id: string };
  assert.deepEqual(answer, { id: answer.id, status: "done", result: "Fixed the bug.", waits: [], artifacts: [], scripts: [] });
  assert.equal(ran.err, `run ${answer.id}\n`);

  const started = devIn(w, ["run", file, "--place", "folder"]);
  assert.equal(started.code, 0, started.err);
  const id = started.out.trim();
  assert.match(id, /^\d{8}-\d{6}-[0-9a-f]+$/);
  const waited = devIn(w, ["wait", id]);
  assert.deepEqual([waited.code, waited.out, waited.err], [0, "Fixed the bug.\n", ""]);
  assert.equal(w.record(id).place, "folder");

  const json = devIn(w, ["run", file, "--json", "--hands-off"]);
  assert.equal(json.code, 0, json.err);
  const { id: other } = JSON.parse(json.out) as { id: string };
  assert.equal(w.record(other).handsOff, true);
  assert.equal((await w.settled(other)), "done");
});

test("wait exits 3 for a run that waits, 6 for a blocked one, 1 for a failed one, 4 for a stopped one and 5 when its timeout passes", async (t) => {
  const w = world(t, [
    { match: "Build the store", calls: [ask("Which database should I use?")] },
    { match: "Write it", calls: [handoff("A draft.")] },
    { match: "Review it", calls: [handoff("Shorter, please.", "again")] },
    { match: "Break it", calls: [], fail: "The model is overloaded." },
    { match: "Sleep on it", calls: [], sleep: { ms: 60_000 } },
  ]);
  const start = (p: Plan) => startRun(w.home, p, { project: w.projectDir, place: "folder" }).id;

  const waiting = start(plan("ask", [agent("build", "Build the store.")]));
  const ran = devIn(w, ["wait", waiting]);
  assert.deepEqual([ran.code, ran.out, ran.err], [3, "Which database should I use?\n", ""]);
  const asJson = devIn(w, ["wait", waiting, "--json"]);
  assert.equal(asJson.code, 3, asJson.err);
  assert.deepEqual(JSON.parse(asJson.out), {
    id: waiting,
    status: "waiting",
    waits: [{ kind: "question", entry: "build.1", text: "Which database should I use?" }],
    artifacts: [],
    scripts: [],
  });

  const loop = plan("loop", [
    agent("write", "Write it.", { exits: [exit("review")], maxEntries: 2 }),
    agent("review", "Review it.", { exits: [exit("again", "write"), exit("ship", "done")] }),
  ]);
  const blocked = start(loop);
  const block = devIn(w, ["wait", blocked]);
  assert.deepEqual([block.code, block.out, block.err], [6, "", `Run ${blocked} blocked: The step write was entered 2 times, its cap.\n`]);

  const failed = start(plan("break", [agent("break", "Break it.")]));
  const fail = devIn(w, ["wait", failed]);
  assert.equal(fail.code, 1, fail.err);
  assert.equal(fail.err, `Run ${failed} failed: ${w.record(failed).reason}\n`);
  assert.match(fail.err, /The model is overloaded\./);

  // Started through the dev command, whose process ends at once, as in real use. A worker that this
  // test process started would stay a zombie after it ends, while spawnSync keeps this process from
  // reaping it, and the stop would wait for it.
  const sleeping = devIn(w, ["run", planFile(w, plan("sleep", [agent("sleep", "Sleep on it.")])), "--place", "folder"]).out.trim();
  await w.until("the sleeping turn to start", () => w.turns().some((line) => line.prompt?.endsWith("Sleep on it.")));
  const timedOut = devIn(w, ["wait", sleeping, "--timeout", "0.3"]);
  assert.deepEqual([timedOut.code, timedOut.out, timedOut.err], [5, "", `Run ${sleeping} still runs. The timeout passed.\n`]);
  const stop = devIn(w, ["stop", sleeping]);
  assert.deepEqual([stop.code, stop.out, stop.err], [0, `Run ${sleeping} is stopped.\n`, ""]);
  const stopped = devIn(w, ["wait", sleeping]);
  assert.deepEqual([stopped.code, stopped.out, stopped.err], [4, "", `Run ${sleeping} stopped: The worker got SIGTERM, from sous stop or by hand.\n`]);
});

test("a wrong call exits 2 with what is wrong, and a plan file that cannot be read exits 1", (t) => {
  const w = world(t);
  const file = planFile(w, plan("fix", [agent("fix", "Fix the bug.")]));
  const wrong: Array<[string[], string]> = [
    [["wait"], "wait takes one run id."],
    [["wait", "20261210-101500-3f9a"], "There is no run 20261210-101500-3f9a. sous status lists the runs."],
    [["wait", "a", "b"], "wait takes one run id."],
    [["wait", "x", "--timeout", "soon"], "--timeout takes a number of seconds."],
    [["wait", "x", "--timeout"], "--timeout needs a value."],
    [["wait", "x", "--follow"], "Unknown option --follow."],
    [["run"], "run takes one plan file: run <plan.json>."],
    [["run", file, "--place", "elsewhere"], "--place takes worktree or folder."],
    [["run", file, "--overseer", "gpt"], "--overseer takes claude or codex."],
    [["run", file, "--timeout", "5"], "--timeout goes with --wait."],
    [["run", file, "--wait=yes"], "--wait takes no value."],
    [["status", "a", "b"], "status takes at most one run id."],
    [["tell", "x"], 'tell takes a run, an entry if you name one, and the message: tell <run> [<entry>] "<text>".'],
    [["stop"], "stop takes one run id."],
    [["resume", "x"], "There is no run x. sous status lists the runs."],
    [["discard", "x", "y"], "discard takes one run id."],
    [["log", "x", "--entry"], "--entry needs a value."],
  ];
  for (const [args, message] of wrong) {
    const ran = devIn(w, args);
    assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `sous: ${message}\n`], args.join(" "));
  }

  const missing = join(w.dir, "none.json");
  const gone = devIn(w, ["run", missing]);
  assert.deepEqual([gone.code, gone.out, gone.err], [1, "", `sous: The plan file ${missing} does not exist.\n`]);
  const notPlan = planFile(w, { name: "empty", steps: [] }, "empty.json");
  const empty = devIn(w, ["run", notPlan]);
  assert.deepEqual([empty.code, empty.out, empty.err], [1, "", `sous: The plan file ${notPlan} holds no plan. A plan has a name and at least one step.\n`]);
});

test("status, tell, log, resume and discard print what the engine gives", async (t) => {
  const w = world(t, [
    { match: "^The person answered", calls: [handoff("Built on SQLite.")] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
    { match: "Fix the bug", calls: [handoff("Fixed the bug.")] },
  ]);
  const none = devIn(w, ["status"]);
  assert.deepEqual([none.code, none.out], [0, "No runs yet. Start one with sous run.\n"]);

  const asking = startRun(w.home, plan("store", [agent("build", "Build the store.")]), { project: w.projectDir }).id;
  assert.equal(await w.settled(asking), "waiting");
  const done = startRun(w.home, plan("fix", [agent("fix", "Fix the bug.")]), { project: w.projectDir, place: "folder" }).id;
  assert.equal(await w.settled(done), "done");

  // The run that waits for the person comes first, though it is the older one.
  const rows = devIn(w, ["status", "--json"]);
  assert.equal(rows.code, 0, rows.err);
  assert.deepEqual(
    (JSON.parse(rows.out) as RunRow[]).map((row) => [row.id, row.status, row.waits.length]),
    [
      [asking, "waiting", 1],
      [done, "done", 0],
    ],
  );
  const text = devIn(w, ["status"]);
  assert.deepEqual(text.out.split("\n").slice(0, 2), [`${asking}  waiting  store`, "  build.1 asks: Which database should I use?"]);
  const one = devIn(w, ["status", asking, "--json"]);
  const view = JSON.parse(one.out) as RunView;
  assert.deepEqual([one.code, view.id, view.status, view.frame.steps[0]!.entries[0]!.state], [0, asking, "waiting", "waiting"]);

  const told = devIn(w, ["tell", asking, "build", "Use SQLite."]);
  assert.deepEqual([told.code, told.out, told.err], [0, "Sent to build.1.\n", ""]);
  const waited = devIn(w, ["wait", asking]);
  assert.deepEqual([waited.code, waited.out], [0, "Built on SQLite.\n"]);
  const refused = devIn(w, ["tell", asking, "More."]);
  assert.deepEqual([refused.code, refused.err], [1, `sous: Run ${asking} is done, so no step reads a message to it.\n`]);

  const log = devIn(w, ["log", asking]);
  assert.equal(log.code, 0, log.err);
  const events = log.out.trim().split("\n").map((line) => JSON.parse(line) as EventView);
  assert.deepEqual(events, readEvents(w.run(asking)));
  assert.deepEqual(events.at(-1), { ...events.at(-1)!, kind: "status", status: "done" });
  const transcript = devIn(w, ["log", asking, "--entry", "build.1"]);
  assert.equal(transcript.code, 0, transcript.err);
  const lines = transcript.out.trim().split("\n").map((line) => JSON.parse(line) as { role: string; text: string; turn?: number });
  assert.ok(lines.length > 0);
  assert.ok(lines.every((line) => typeof line.role === "string" && typeof line.text === "string" && line.turn === undefined));
  assert.deepEqual(devIn(w, ["log", asking, "--entry", "build"]).out, transcript.out);
  const noEntry = devIn(w, ["log", asking, "--entry", "build.2"]);
  assert.deepEqual([noEntry.code, noEntry.err], [1, `sous: Run ${asking} has no entry build.2.\n`]);

  const resumed = devIn(w, ["resume", done]);
  assert.deepEqual([resumed.code, resumed.err], [1, `sous: Run ${done} is done, so there is nothing to resume.\n`]);

  const branch = w.record(asking).branch!;
  const discarded = devIn(w, ["discard", asking]);
  assert.deepEqual([discarded.code, discarded.out], [0, `Run ${asking} is gone, with its worktree and its branch ${branch}.\n`]);
  const left = devIn(w, ["discard", done]);
  assert.deepEqual([left.code, left.out], [0, `Run ${done} is gone.\n`]);
  assert.deepEqual(devIn(w, ["status"]).out, "No runs yet. Start one with sous run.\n");
});
