// Notifications through the server's timer (design 9.4). A run that comes to wait for the person,
// is blocked, is done or fails writes one line to SOUS_NOTIFY_LOG, with the run's title and the
// question, the block's reason, the result's first line or the failure. A child frame's status
// writes none of its own, and `"notifications": false` in config.json turns them all off.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { appendEvents } from "../src/events.js";
import { startRun } from "../src/runs.js";
import { agent, exit, plan } from "./helpers/plan.js";
import { server } from "./helpers/server.js";
import { ask, handoff, release, world, type World } from "./helpers/world.js";

/** The lines of the notify log, or none when nothing was written. */
const notices = (file: string): Array<Record<string, string>> => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, string>) : []);

/** The runs recovery.json lists as seen running at the last look. */
const seen = (w: World): string[] => {
  try {
    return (JSON.parse(readFileSync(join(w.home.home, "recovery.json"), "utf8")) as { seen: string[] }).seen;
  } catch {
    return [];
  }
};

test("a run that waits, one that is blocked, one that is done and one that fails each write one line, with the run's title and its text", async (t) => {
  const w = world(t, [
    { match: "Pick the store", calls: [ask("Which **database** should I use?\nSQLite or Postgres?")] },
    { match: "Write it", calls: [handoff("A draft.")] },
    { match: "Review it", calls: [handoff("Shorter, please.", "again")] },
    { match: "Say hello", calls: [handoff("Said **hello**.\nTwice.")] },
    { match: "Break it", calls: [], fail: "The model is overloaded." },
  ]);
  const s = await server(t, w, { every: 100 });
  const options = { project: w.projectDir, place: "folder" as const };
  const waiting = startRun(w.home, plan("store", [agent("pick", "Pick the store.")]), { ...options, title: "store: notes" }).id;
  const loop = plan("loop", [
    agent("write", "Write it.", { exits: [exit("review")], maxEntries: 2 }),
    agent("review", "Review it.", { exits: [exit("again", "write"), exit("ship", "done")] }),
  ]);
  const blocked = startRun(w.home, loop, { ...options, title: "loop" }).id;
  const done = startRun(w.home, plan("hello", [agent("hi", "Say hello.")]), { ...options, title: "Say hello" }).id;
  const failed = startRun(w.home, plan("break", [agent("it", "Break it.")]), { ...options, title: "Break it" }).id;

  await w.until("four notifications", () => notices(s.notifyLog).length >= 4);
  for (const id of [blocked, done, failed]) await w.settled(id);
  // Some more looks, which must find nothing new.
  await sleep(400);
  const byRun = new Map(notices(s.notifyLog).map((notice) => [notice.run, notice]));
  assert.equal(notices(s.notifyLog).length, 4, readFileSync(s.notifyLog, "utf8"));
  assert.deepEqual(byRun.get(waiting), { run: waiting, status: "waiting", title: "store: notes", text: "Which database should I use?\nSQLite or Postgres?" });
  assert.deepEqual(byRun.get(blocked), { run: blocked, status: "blocked", title: "loop", text: "The step write was entered 2 times, its cap." });
  assert.deepEqual(byRun.get(done), { run: done, status: "done", title: "Say hello", text: "Said hello." });
  const failure = byRun.get(failed)!;
  assert.deepEqual([failure.status, failure.title], ["failed", "Break it"]);
  assert.match(failure.text, /The model is overloaded\./);
  assert.ok(!failure.text.includes("\n"));
});

test("a child frame's status writes no line of its own: the run writes one when its root frame is done", async (t) => {
  const w = world(t, [{ match: "Say hello", hold: "go", calls: [handoff("Said hello.")] }]);
  const s = await server(t, w, { every: 100 });
  const { id } = startRun(w.home, plan("hello", [agent("hi", "Say hello.")]), { project: w.projectDir, place: "folder", title: "hello" });
  // This build runs no workflow step or branch yet, so the test writes the status events a child frame would.
  appendEvents(w.run(id), [
    { kind: "status", frame: "inner.1", status: "waiting" },
    { kind: "status", frame: "inner.1", status: "done" },
    { kind: "status", frame: "check.1/a", status: "failed", reason: "The branch failed." },
  ]);
  await w.until("a look to see the run running", () => seen(w).includes(id));
  release(w, "go");
  assert.equal(await w.settled(id), "done");
  await w.until("the run's notification", () => notices(s.notifyLog).length > 0);
  await sleep(400);
  assert.deepEqual(notices(s.notifyLog), [{ run: id, status: "done", title: "hello", text: "Said hello." }]);
});

test('"notifications": false in config.json turns notifications off', async (t) => {
  const w = world(t, [{ match: "Say hello", hold: "go", calls: [handoff("Said hello.")] }]);
  writeFileSync(w.home.config, JSON.stringify({ ...(JSON.parse(readFileSync(w.home.config, "utf8")) as object), notifications: false }));
  const s = await server(t, w, { every: 100 });
  const { id } = startRun(w.home, plan("hello", [agent("hi", "Say hello.")]), { project: w.projectDir, place: "folder" });
  await w.until("a look to see the run running", () => seen(w).includes(id));
  release(w, "go");
  assert.equal(await w.settled(id), "done");
  await w.until("a look to see the run ended", () => !seen(w).includes(id));
  // The notifications of that look come right after its recovery.
  await sleep(300);
  assert.deepEqual(notices(s.notifyLog), []);
});
