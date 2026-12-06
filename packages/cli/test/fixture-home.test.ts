// The fixture home of the browser stories: E's three projects and E's eight runs, written through
// the run store, served by `sous serve --new-page` from E's here project, and changed while the
// page is open through liveRun.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Home } from "@sous-run/view";
import { runOf } from "../src/api.js";
import { homePaths } from "../src/home.js";
import { PERSON, SETUP } from "../src/workflow.js";
import { FIXTURE_NOW, fixtureHome } from "./helpers/fixture-home.js";
import { liveRun } from "./helpers/live-fixture.js";

/** E's runs (docs/features/view/mocks/shared/data.js): id, status, project and minutes since it started. */
const E_RUNS: Array<[string, string, string, number]> = [
  ["r-7k2m", "waiting", "billing-api", 34],
  ["r-3f9a", "running", "billing-api", 18],
  ["r-8c1d", "running", "web", 6],
  ["r-2b7e", "waiting", "web", 14],
  ["r-9d4c", "done", "sous", 95],
  ["r-4a2c", "done", "billing-api", 220],
  ["r-6e0b", "stopped", "web", 300],
  ["r-1c5f", "failed", "billing-api", 400],
];

const REVIEWER_QUESTION =
  'The ticket says "export all invoices". Do you mean the invoices in the current filter, or every invoice of the account? The filtered list is what the page shows, so I lean that way, but it changes what the tests check.';

const WRITER_DRAFT =
  "Draft for v2.4.0:\n\n## New\n- Export invoices as CSV from the invoices page.\n- Dark mode follows the system setting.\n\n## Fixed\n- Dates near midnight UTC showed the wrong day.\n\nI will post it to #releases once you approve.";

const minutesBefore = (minutes: number) => new Date(FIXTURE_NOW - minutes * 60_000).toISOString();

test("GET /api/home of sous serve --new-page in E's here project gives E's runs, statuses, projects and needs", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve(["--new-page"], fixture.here);
  const answer = await fetch(new URL("api/home", url));
  assert.equal(answer.status, 200);
  const home = (await answer.json()) as Home;

  await t.test("here is billing-api, and the projects are E's three, here first", () => {
    assert.equal(home.here.name, "billing-api");
    assert.deepEqual(
      home.projects.map((project) => project.name),
      ["billing-api", "sous", "web"],
    );
  });

  await t.test("the runs are E's eight, newest first, with E's statuses, projects and start times", () => {
    const newestFirst = [...E_RUNS].sort((a, b) => a[3] - b[3]);
    assert.deepEqual(
      home.runs.map((row) => [row.id, row.status, row.project.name, row.createdAt]),
      newestFirst.map(([id, status, project, started]) => [id, status, project, minutesBefore(started)]),
    );
  });

  await t.test("r-7k2m's needs hold the reviewer's question", () => {
    const row = home.runs.find((one) => one.id === "r-7k2m");
    assert.ok(row);
    assert.equal(row.needsYou, true);
    assert.deepEqual(
      row.needs.map((need) => ({ member: need.member, kind: need.kind, text: need.text, at: need.at, next: need.next })),
      [{ member: "reviewer", kind: "question", text: REVIEWER_QUESTION, at: minutesBefore(3), next: undefined }],
    );
  });

  await t.test("r-2b7e's need is the writer's approval, with the command that runs next", () => {
    const row = home.runs.find((one) => one.id === "r-2b7e");
    assert.ok(row);
    assert.deepEqual(
      row.needs.map((need) => ({ member: need.member, kind: need.kind, text: need.text, at: need.at, next: need.next })),
      [{ member: "writer", kind: "approval", text: WRITER_DRAFT, at: minutesBefore(9), next: "scripts/post-release.sh" }],
    );
  });

  await t.test("each avatar comes from its agent file, as E draws it", () => {
    const row = home.runs.find((one) => one.id === "r-7k2m");
    assert.ok(row);
    assert.deepEqual(
      row.avatars.filter((one) => one.member !== "setup").map((one) => [one.member, one.avatar.shape, one.avatar.color, one.avatar.picked]),
      [
        ["implementer", "blob", "sage", { shape: false, color: false }],
        ["reviewer", "hex", "lavender", { shape: false, color: false }],
        ["verifier", "square", "teal", { shape: false, color: false }],
      ],
    );
  });
});

test("liveRun changes r-3f9a as runOf reads it: a message, a member's status and a typing line", (t) => {
  const fixture = fixtureHome(t);
  const home = homePaths(fixture.world.home);
  const live = liveRun(fixture.world, "r-3f9a");
  const before = runOf(home, "r-3f9a");
  assert.ok(before);
  const member = (name: string) => runOf(home, "r-3f9a")!.members.find((one) => one.name === name);

  live.say("x");
  const thread = runOf(home, "r-3f9a")!.thread;
  assert.equal(thread.length, before.thread.length + 1);
  const said = thread.at(-1)!;
  assert.equal(said.kind, "message");
  assert.equal(said.kind === "message" ? said.text : undefined, "x");

  assert.equal(member("reviewer")?.state, "not started");
  live.setStatus("reviewer", "working");
  assert.equal(member("reviewer")?.state, "working");
  live.setStatus("reviewer", "idle");
  assert.equal(member("reviewer")?.state, "idle");

  assert.equal(member("implementer")?.now, "running pnpm test -- webhooks");
  live.typing("implementer", "Writing the test for the dead state.");
  assert.equal(member("implementer")?.now, "writing: Writing the test for the dead state.");
  assert.equal(runOf(home, "r-3f9a")!.holder?.now, "writing: Writing the test for the dead state.");

  live.setStatus("verifier", "joined");
  assert.equal(member("verifier")?.state, "joined");
  assert.equal(runOf(home, "r-3f9a")!.holder?.member, "verifier");
});

test("the fixture runs' threads hold no message from the person to setup, so r-7k2m's thread has E's nine entries", (t) => {
  const fixture = fixtureHome(t);
  const home = homePaths(fixture.world.home);
  assert.equal(runOf(home, "r-7k2m")!.thread.length, 9);
  for (const [id] of E_RUNS) {
    const toSetup = runOf(home, id)!.thread.filter((entry) => "from" in entry && entry.from === PERSON && "to" in entry && Array.isArray(entry.to) && entry.to.includes(SETUP));
    assert.deepEqual(toSetup, [], `${id}'s thread has a message from the person to setup`);
  }
});

test("the fixture runs' titles: a workflow run names its first input, any other run its brief's first sentence", (t) => {
  const fixture = fixtureHome(t);
  const home = homePaths(fixture.world.home);
  assert.deepEqual(
    Object.fromEntries(E_RUNS.map(([id]) => [id, runOf(home, id)!.title])),
    {
      "r-7k2m": "implement-ticket TK-142",
      "r-3f9a": "implement-ticket TK-139",
      "r-8c1d": "Fix the failing date test",
      "r-2b7e": "release-notes v2.3.0",
      "r-9d4c": "Show the queue position in sous status",
      "r-4a2c": "implement-ticket TK-131",
      "r-6e0b": "Upgrade to Node 24",
      "r-1c5f": "implement-ticket TK-128",
    },
  );
});

test("the fixture reads as E: implement-ticket's route to the reviewer runs pnpm test, r-6e0b's brief opens with E's title, and r-8c1d's agent is reading", (t) => {
  const fixture = fixtureHome(t);
  const home = homePaths(fixture.world.home);
  // sous runs a route's command as written and never fills {{name}} in it (src/command.ts).
  const route = runOf(home, "r-3f9a")!.team?.routes.find((one) => one.from === "implementer" && one.to === "reviewer");
  assert.equal(route?.run, "pnpm test");
  assert.equal(runOf(home, "r-6e0b")!.brief, "Upgrade to Node 24.\n\nFix what breaks along the way.");
  assert.equal(runOf(home, "r-8c1d")!.members.find((one) => one.name === "agent")?.now, "reading src/lib/date.test.ts");
});
