// The rules of a handoff that the stories do not reach, a handoff to the person, and sous2 stop.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { readMessages, runPaths } from "../src/store.js";
import { handoff, world } from "./helpers/world.js";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("a handoff outside the routes is refused and its reply names the routes, a missing `to` with two routes too, and a second handoff in a turn is refused", async (t) => {
  const w = world(t, [
    { system: "You implement", calls: [handoff("Ship it.", "deployer"), handoff("Ship it.", "constructor"), handoff("Ready for review.")], answer: "ok" },
    { system: "You review", calls: [handoff("No receiver named."), handoff("Approved.", "done"), handoff("One more thing.", "implementer")], answer: "ok" },
  ]);
  w.agent("implementer", "You implement what the brief asks.\n");
  w.agent("reviewer", "You review the change.\n");
  w.workflow(
    "routes",
    ["---", "start: implementer", "team:", "  implementer:", "    to: [reviewer]", "  reviewer:", "    to:", "      implementer: {}", "      done: {}", "---", "Fix the bug.", ""].join("\n"),
  );

  const ran = await w.sous2("run", "routes", "--wait", "--json");
  assert.equal(ran.code, 0, ran.stderr);
  const run = JSON.parse(ran.stdout) as { id: string; result: string };
  assert.equal(run.result, "Approved.");

  const [implementer, reviewer] = w.turns();
  assert.equal(w.turns().length, 2, "each member has one turn: a refusal does not end it");
  const outside = implementer!.calls![0]!.reply!;
  assert.equal(outside.isError, true);
  assert.match(outside.text ?? "", /deployer/);
  assert.match(outside.text ?? "", /reviewer/);
  const inherited = implementer!.calls![1]!.reply!;
  assert.equal(inherited.isError, true, "a name every object inherits is no route");
  assert.match(inherited.text ?? "", /cannot hand to constructor/);
  assert.notEqual(implementer!.calls![2]!.reply?.isError, true);

  const unnamed = reviewer!.calls![0]!.reply!;
  assert.equal(unnamed.isError, true);
  assert.match(unnamed.text ?? "", /implementer/);
  assert.match(unnamed.text ?? "", /done/);
  assert.notEqual(reviewer!.calls![1]!.reply?.isError, true);
  const second = reviewer!.calls![2]!.reply!;
  assert.equal(second.isError, true);
  assert.match(second.text ?? "", /end (your|the) turn/i);

  assert.deepEqual(
    readMessages(runPaths(homePaths(w.home), run.id)).map((m) => [m.from, m.to, m.text]),
    [
      ["person", "implementer", "Fix the bug."],
      ["implementer", "reviewer", "Ready for review."],
      ["reviewer", "done", "Approved."],
    ],
  );
});

test("a handoff to the person is kept as a message, and the run says it waits for the person", async (t) => {
  const w = world(t, [{ match: "date format", calls: [handoff("Which date format do you want, ISO or US?", "person")], answer: "ok" }]);
  const started = await w.sous2("run", "Pick the date format.", "--json");
  assert.equal(started.code, 0, started.stderr);
  const printed = JSON.parse(started.stdout) as { id: string };
  assert.deepEqual(Object.keys(printed), ["id"], "run --json without --wait prints only the id, as JSON");
  const id = printed.id;

  const waited = await w.sous2("wait", id);
  assert.equal(waited.code, 3, `wait exits 3 when the run waits for the person.\n${waited.stdout}${waited.stderr}`);
  assert.match(waited.stdout, /Which date format do you want, ISO or US\?/);

  const messages = readMessages(runPaths(homePaths(w.home), id));
  assert.deepEqual(messages.at(-1) && [messages.at(-1)!.from, messages.at(-1)!.to], ["agent", "person"]);
  const status = JSON.parse((await w.sous2("status", id, "--json")).stdout) as { status: string };
  assert.equal(status.status, "waiting");

  const all = await w.sous2("status");
  assert.equal(all.code, 0, all.stderr);
  assert.match(all.stdout, new RegExp(id));
  assert.match(all.stdout, /Which date format/);
});

test("sous2 stop mid-turn ends the worker and the program, sets stopped, and keeps the folder and the session", async (t) => {
  const w = world(t, [{ match: "Keep working", calls: [], hold: "never-made", answer: "ok" }]);
  const started = await w.sous2("run", "Keep working until stopped.");
  assert.equal(started.code, 0, started.stderr);
  const id = started.stdout.trim();
  await w.until("the turn to start", () => w.turns().length === 1);
  const turn = w.turns()[0]!;
  const run = runPaths(homePaths(w.home), id);
  const pid = (JSON.parse(readFileSync(run.record, "utf8")) as { pid: number }).pid;

  const stopped = await w.sous2("stop", id);
  assert.equal(stopped.code, 0, stopped.stderr);

  const status = JSON.parse((await w.sous2("status", id, "--json")).stdout) as { status: string; members: Record<string, { sessionId?: string }> };
  assert.equal(status.status, "stopped");
  assert.equal(status.members.agent?.sessionId, turn.sessionId, "the member keeps its session");
  assert.ok(existsSync(join(w.home, "worktrees", id)), "the folder stays");
  await w.until("the worker to end", () => !alive(pid), 10_000);
  await w.until("the program to end", () => !alive(turn.pid!), 10_000);

  const waited = await w.sous2("wait", id);
  assert.equal(waited.code, 4, "wait exits 4 for a stopped run");
});
