// What the page reads of a helper's question. A helper's question goes to the member that started
// it, so it does not put the helper or its starter under "Needs you": the helper's row says what it
// asked instead, and the helper's own page still lists it. An approval in a helper still needs the
// person. A message a member sent with sous tell names that member in the thread, and a helper's
// brief names the member that started it.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runOf } from "../src/api.js";
import { ensureHome, homePaths, type HomePaths } from "../src/home.js";
import { appendMessage, createRun, markRead, runPaths, type RunRecord } from "../src/store.js";
import { teamOfNames } from "../src/workflow.js";

/** An empty sous home in a temp folder, which goes when the test ends. */
function homeOf(t: { after(fn: () => void): void }): HomePaths {
  const dir = mkdtempSync(join(tmpdir(), "sous-api-asks-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return ensureHome(homePaths(join(dir, "home")));
}

/** A run of one member, running in this process, its fields over these defaults. */
function makeRun(home: HomePaths, id: string, member: string, more: Partial<RunRecord> = {}): void {
  const { team } = teamOfNames([member]);
  assert.ok(team);
  createRun(runPaths(home, id), {
    id,
    status: "running",
    pid: process.pid,
    createdAt: "2026-12-08T10:00:00.000Z",
    projectDir: "/work/billing-api",
    folder: "/work/billing-api",
    place: "folder",
    inputs: {},
    brief: "Move the billing tables.",
    team,
    agents: { [member]: { program: "claude" } },
    ...more,
  });
}

/** r-top, whose member lead started the helper migrator, run r-mig, which waits with a message to the person. */
function asked(home: HomePaths, text: string, approval = false): void {
  makeRun(home, "r-top", "lead", { helpers: [{ id: "r-mig", name: "migrator", member: "lead" }] });
  makeRun(home, "r-mig", "migrator", { status: "waiting", pid: undefined, parent: { run: "r-top", member: "lead", name: "migrator" } });
  appendMessage(runPaths(home, "r-mig"), "person", "migrator", "Move the tables.", { brief: true });
  appendMessage(runPaths(home, "r-mig"), "migrator", "person", text, { approval });
}

const run = (home: HomePaths, id: string) => {
  const found = runOf(home, id);
  assert.ok(found, `there is a run ${id}`);
  return found;
};

test("a helper's question shows on its card as asked of its starter, and needs nobody but the starter", (t) => {
  const home = homeOf(t);
  asked(home, "Which database?");

  const top = run(home, "r-top");
  assert.equal(top.needsYou, false, "the starter's run is not under Needs you");
  assert.deepEqual(top.needs, []);
  const [row] = top.helpers;
  assert.equal(row?.needsYou, false);
  assert.equal(row.asks, "Which database?");

  const helper = run(home, "r-mig");
  assert.equal(helper.needsYou, false, "the helper's own page is not under Needs you");
  assert.deepEqual(
    helper.needs.map((need) => [need.member, need.kind, need.text]),
    [["migrator", "question", "Which database?"]],
    "the helper's page still lists its question, which the person may answer",
  );

  markRead(runPaths(home, "r-mig"), [2]);
  assert.equal(Object.hasOwn(run(home, "r-top").helpers[0]!, "asks"), false, "an answered question leaves the card");
});

test("an approval in a helper needs the person, in the helper's row and its starter's", (t) => {
  const home = homeOf(t);
  asked(home, "Draft: drop the legacy tables.", true);

  const top = run(home, "r-top");
  assert.equal(top.needsYou, true);
  const [row] = top.helpers;
  assert.equal(row?.needsYou, true);
  assert.equal(Object.hasOwn(row, "asks"), false, "an approval is not asked of the starter");
  assert.equal(run(home, "r-mig").needsYou, true);
});

test("the thread names the member that sent a tell, and the run it is in", (t) => {
  const home = homeOf(t);
  asked(home, "Which database?");
  const helper = runPaths(home, "r-mig");
  appendMessage(helper, "person", "migrator", "Use Postgres.", { by: { run: "r-top", member: "lead" } });
  appendMessage(helper, "person", "migrator", "Keep the audit logs.");

  const thread = run(home, "r-mig").thread.flatMap((entry) => ("seq" in entry ? [[entry.text, entry.by]] : []));
  assert.deepEqual(thread, [
    ["Move the tables.", { run: "r-top", member: "lead" }],
    ["Which database?", undefined],
    ["Use Postgres.", { run: "r-top", member: "lead" }],
    ["Keep the audit logs.", undefined],
  ]);
});
