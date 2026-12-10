// The brief of a helper's run on the page (dynamic workflows DESIGN.md section 6, "On the page"):
// the member that started the helper wrote it with its start call, so the thread's brief entry
// names that member as its by, the way a member's sous tell is named. The page then heads it with
// that member in place of "You". The stored message stays from the person with no by, so the
// helper's first turn reads its brief as 5.7 gives it. A run that no member started keeps its
// brief from the person.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runOf } from "../src/api.js";
import { ensureHome, homePaths, type HomePaths } from "../src/home.js";
import { appendBrief, createRun, readMessages, runPaths, type RunRecord } from "../src/store.js";
import { teamOfNames } from "../src/workflow.js";

/** An empty sous home in a temp folder that goes when the test ends. */
function home(t: { after(fn: () => void): void }): HomePaths {
  const dir = mkdtempSync(join(tmpdir(), "sous-api-helper-brief-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return ensureHome(homePaths(join(dir, "home")));
}

/** A running run of one plain member, `name`, with its brief written as a run's start writes it. */
function started(at: HomePaths, id: string, name: string, brief: string, more: Partial<RunRecord> = {}): void {
  const { team } = teamOfNames([name]);
  assert.ok(team);
  const record: RunRecord = {
    id,
    status: "running",
    createdAt: "2026-12-08T10:00:00.000Z",
    projectDir: "/work/billing-api",
    folder: "/work/billing-api",
    place: "folder",
    inputs: {},
    brief,
    team,
    agents: { [name]: { program: "claude" } },
    ...more,
  };
  createRun(runPaths(at, id), record);
  appendBrief(runPaths(at, id), record);
}

/** The brief entry of the run `id`, as GET /api/runs/<id> gives it. */
function briefOf(at: HomePaths, id: string) {
  const entry = runOf(at, id)?.thread.find((one) => one.kind === "brief");
  assert.ok(entry && entry.kind === "brief", `the thread of ${id} has its brief`);
  return entry;
}

test("the brief of a helper's run names the member that started the helper", (t) => {
  const at = home(t);
  started(at, "r-top", "lead", "Make the date parser accept ISO weeks.");
  started(at, "r-slow", "worker", "Time the parser on the big fixture.", { parent: { run: "r-top", member: "lead", name: "slow-helper" } });

  const brief = briefOf(at, "r-slow");
  assert.equal(brief.from, "person");
  assert.deepEqual(brief.to, ["worker"]);
  assert.equal(brief.text, "Time the parser on the big fixture.");
  assert.deepEqual(brief.by, { run: "r-top", member: "lead" });
  assert.deepEqual(
    readMessages(runPaths(at, "r-slow")).map((message) => message.by),
    [undefined],
    "the stored brief has no by, so the helper's first turn reads it as before",
  );
});

test("the brief of a run that no member started stays from the person", (t) => {
  const at = home(t);
  started(at, "r-top", "lead", "Make the date parser accept ISO weeks.");

  const brief = briefOf(at, "r-top");
  assert.equal(brief.from, "person");
  assert.equal(brief.by, undefined);
});
