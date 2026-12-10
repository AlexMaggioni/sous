// A run's folder (design 7.1) and its events (17.3). The record and the state are written whole,
// so a reader never sees half of one. A change to the state and its events land together, even
// when a kill comes between the two writes. A line of events cut short by a kill is skipped by
// readers and dropped before the next append.

import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { appendEvents, change, readEvents } from "../src/events.js";
import { createEntry, entryDir, readEntry, updateEntry, addUsage, writeInput, writeMessage, readMessage, appendTranscript } from "../src/entries.js";
import { homePaths } from "../src/home.js";
import { createRun, listRuns, readRecord, readState, runPaths, updateRecord, writeJson } from "../src/store.js";
import { agent, plan, record } from "./helpers/plan.js";

function newHome(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), "sous-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = homePaths(dir);
  mkdirSync(home.runs, { recursive: true });
  return home;
}

const onePlan = plan("ticket", [agent("main", "Fix the bug.")]);

test("a new run has its record, an empty state and no events", (t) => {
  const home = newHome(t);
  const run = runPaths(home, "20261210-101500-aaaa");
  createRun(run, record(run.id, onePlan, "/project"));
  assert.equal(readRecord(run)?.id, run.id);
  assert.deepEqual(readState(run), { seen: 0, frames: { "": { counts: {}, extra: {}, sessions: {} } } });
  assert.deepEqual(readEvents(run), []);
  assert.equal(updateRecord(run, (r) => (r.status = "waiting")).status, "waiting");
  assert.equal(readRecord(run)?.status, "waiting");
});

test("the list holds only runs of this sous, the newest first", (t) => {
  const home = newHome(t);
  const older = runPaths(home, "20261210-101500-aaaa");
  const newer = runPaths(home, "20261210-111500-bbbb");
  createRun(older, { ...record(older.id, onePlan, "/p"), createdAt: "2026-12-10T10:15:00.000Z" });
  createRun(newer, { ...record(newer.id, onePlan, "/p"), createdAt: "2026-12-10T11:15:00.000Z" });
  mkdirSync(join(home.runs, "old-run"));
  writeJson(join(home.runs, "old-run", "run.json"), { id: "old-run", status: "done" });
  mkdirSync(join(home.runs, "broken"));
  writeFileSync(join(home.runs, "broken", "run.json"), "{");
  assert.deepEqual(
    listRuns(home).map((r) => r.id),
    [newer.id, older.id],
  );
  assert.equal(readRecord(runPaths(home, "old-run")), undefined);
});

test("a change writes the state and its events together, with seqs from 1", (t) => {
  const home = newHome(t);
  const run = runPaths(home, "20261210-101500-aaaa");
  createRun(run, record(run.id, onePlan, "/p"));
  const made = change(run, (state, emit) => {
    state.frames[""]!.counts.main = 1;
    return emit({ kind: "entered", frame: "", entry: "main.1", step: "main", stepKind: "agent" });
  });
  assert.equal(made.seq, 1);
  appendEvents(run, [{ kind: "tell", frame: "", entry: "main.1", text: "Use the cache." }]);
  change(run, (_state, emit) => emit({ kind: "note", frame: "", text: "A note." }));
  assert.deepEqual(
    readEvents(run).map((e) => [e.seq, e.kind]),
    [
      [1, "entered"],
      [2, "tell"],
      [3, "note"],
    ],
  );
  assert.deepEqual(
    readEvents(run, 2).map((e) => e.seq),
    [3],
  );
  assert.equal(readState(run).frames[""]!.counts.main, 1);
  assert.equal(readState(run).outbox?.[0]?.seq, 3);
  change(run, () => undefined);
  assert.equal(readState(run).outbox, undefined);
});

test("a change that throws writes neither the state nor its events", (t) => {
  const home = newHome(t);
  const run = runPaths(home, "20261210-101500-aaaa");
  createRun(run, record(run.id, onePlan, "/p"));
  assert.throws(() =>
    change(run, (state, emit) => {
      state.seen = 9;
      emit({ kind: "note", frame: "", text: "Never written." });
      throw new Error("No.");
    }),
  );
  assert.equal(readState(run).seen, 0);
  assert.deepEqual(readEvents(run), []);
});

test("events a kill kept out of the file come from the state's outbox before the next ones", (t) => {
  const home = newHome(t);
  const run = runPaths(home, "20261210-101500-aaaa");
  createRun(run, record(run.id, onePlan, "/p"));
  change(run, (_state, emit) => emit({ kind: "note", frame: "", text: "First." }));
  change(run, (_state, emit) => emit({ kind: "note", frame: "", text: "Second." }));
  // As if the worker died after it wrote state.json and before it appended the second event.
  const lines = readFileSync(run.events, "utf8").split("\n");
  writeFileSync(run.events, `${lines[0]}\n`);
  appendEvents(run, [{ kind: "tell", frame: "", entry: "main.1", text: "Third." }]);
  assert.deepEqual(
    readEvents(run).map((e) => [e.seq, e.kind === "note" || e.kind === "tell" ? e.text : ""]),
    [
      [1, "First."],
      [2, "Second."],
      [3, "Third."],
    ],
  );
});

test("a last line cut short is skipped by readers and dropped before the next append", (t) => {
  const home = newHome(t);
  const run = runPaths(home, "20261210-101500-aaaa");
  createRun(run, record(run.id, onePlan, "/p"));
  appendEvents(run, [{ kind: "note", frame: "", text: "Whole." }]);
  appendFileSync(run.events, '{"seq":2,"at":"2026');
  assert.deepEqual(
    readEvents(run).map((e) => e.seq),
    [1],
  );
  appendEvents(run, [{ kind: "note", frame: "", text: "Next." }]);
  assert.deepEqual(
    readEvents(run).map((e) => [e.seq, e.kind === "note" ? e.text : ""]),
    [
      [1, "Whole."],
      [2, "Next."],
    ],
  );
});

test("each entry path has a folder of its own", (t) => {
  const home = newHome(t);
  const run = runPaths(home, "20261210-101500-aaaa");
  assert.equal(entryDir(run, "implement.2"), join(run.dir, "steps", "implement", "2"));
  assert.equal(entryDir(run, "wrap-up.1/summary.1"), join(run.dir, "steps", "wrap-up", "1", "steps", "summary", "1"));
  assert.equal(entryDir(run, "review.1/correctness/correctness.1"), join(run.dir, "steps", "review", "1", "branches", "correctness", "steps", "correctness", "1"));
  assert.equal(entryDir(run, "implement.1/~scout/main.1"), join(run.dir, "steps", "implement", "1", "helpers", "scout", "steps", "main", "1"));
});

test("an entry's folder holds entry.json, input.md, transcript.jsonl and message.md", (t) => {
  const home = newHome(t);
  const run = runPaths(home, "20261210-101500-aaaa");
  createRun(run, record(run.id, onePlan, "/p"));
  createEntry(run, "main.1", { kind: "agent", startedAt: "2026-12-10T10:15:00.000Z", turns: 0 });
  writeInput(run, "main.1", "You are in the step main.");
  appendTranscript(run, "main.1", 1, { role: "assistant", kind: "text", text: "Done.", at: 1 });
  writeMessage(run, "main.1", "Fixed.");
  updateEntry(run, "main.1", (file) => {
    file.turns = 1;
    addUsage(file, { input: 10, output: 5, cacheRead: 0, cacheWrite: 1, total: 16 });
    addUsage(file, { input: 1, output: 1, cacheRead: 2, cacheWrite: 0, total: 4, costUsd: 0.5 });
  });
  const dir = entryDir(run, "main.1");
  assert.equal(readFileSync(join(dir, "input.md"), "utf8"), "You are in the step main.");
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "transcript.jsonl"), "utf8")), { turn: 1, role: "assistant", kind: "text", text: "Done.", at: 1 });
  assert.equal(readMessage(run, "main.1"), "Fixed.");
  assert.deepEqual(readEntry(run, "main.1")?.usage, { input: 11, output: 6, cacheRead: 2, cacheWrite: 1, total: 20, costUsd: 0.5 });
  assert.equal(readEntry(run, "main.1")?.turns, 1);
  assert.equal(readMessage(run, "main.2"), undefined);
});
