// The home the old sous left. The new sous shares ~/.sous with it: it reads config.json's claudePath
// and codexPath, its own runs/<id>/run.json and the .md workflows, and moves and deletes nothing
// else. The test fills a world's home with made-up copies of the old shapes, runs each command of
// the built sous there, and checks that each works and that every old file and folder is as it was.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import type { Home } from "@sous-run/view";
import { homePaths } from "../src/home.js";
import { listRuns } from "../src/store.js";
import { api, get } from "./helpers/api.js";
import { handoff, world, type World } from "./helpers/world.js";

const OLD_ID = "mwr2y79g-vaba0h";

/** Writes the old sous's files into the world's home, with made-up content. */
function fillOldHome(w: World): void {
  const put = (path: string, text: string) => {
    const file = join(w.home, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  const config = JSON.parse(readFileSync(join(w.home, "config.json"), "utf8")) as Record<string, unknown>;
  put("config.json", JSON.stringify({ ...config, maxAgents: 4, defaultPlace: "worktree", notify: true, retries: 2, rulesyncGlobal: "/nowhere/.aiglobal", keepDays: 30 }));
  put(`runs/projects/project-0123456789ab/runs/${OLD_ID}/state.json`, JSON.stringify({ status: "paused", steps: 514 }));
  put("runs/projects/project-0123456789ab/settings.json", "{}");
  put(`records/${OLD_ID}.json`, JSON.stringify({ id: OLD_ID, workflow: "implement-ticket", status: "paused" }));
  put(`records/${OLD_ID}.workflows/implement-ticket.js`, "export default async function run() {}\n");
  put(`inbox/${OLD_ID}.json`, JSON.stringify({ question: "Which ticket?" }));
  put(`logs/${OLD_ID}.log`, "step 1 started\n");
  put("queue/next.json", "{}");
  put("slots/0.json", "{}");
  put("scratch/notes.txt", "scratch\n");
  put("requests/1.json", "{}");
  put("approved/0f0f.json", JSON.stringify({ text: "old workflow text" }));
  put("trash/emails.js", "export default async function run() {}\n");
  put("triggers/pr-opened.json", JSON.stringify({ event: "pr.opened" }));
  put("workflows/implement-ticket.js", "export default async function run({ agent }) { await agent('Fix it.'); }\n");
  put("secrets.env", "LINEAR_API_KEY=made-up\n");
  put("accounts.json", JSON.stringify([{ name: "work" }]));
  put("schedules.json", JSON.stringify([{ workflow: "implement-ticket", cron: "0 9 * * 1" }]));
  put("projects.json", "{}");
  put("approvals.json", "{}");
  put("seeded.json", JSON.stringify({ at: "2026-11-01T00:00:00.000Z" }));
  put("daemon.pid", "999999\n");
  put("daemon-state.json", "{}");
  put("events.jsonl", '{"who":"person","what":"run"}\n');
  put("calls.jsonl", '{"argv":["status"]}\n');
  // An old run's worktree, on its branch sous/<old id>, as the old sous made it.
  w.git(w.projectDir, "worktree", "add", "--quiet", "-b", `sous/${OLD_ID}`, join(w.home, "worktrees", OLD_ID), "HEAD");
}

/** Every file of the home with its text, and every folder with null, by its path in the home. */
function snapshot(home: string): Map<string, string | null> {
  const found = new Map<string, string | null>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        found.set(relative(home, path), null);
        walk(path);
      } else found.set(relative(home, path), readFileSync(path, "utf8"));
    }
  };
  walk(home);
  return found;
}

test("the built sous works in a home the old sous left, and leaves every old file and folder as it was", async (t) => {
  const w = world(
    t,
    [
      { match: "^Fix the bug\\.$", calls: [handoff("Fixed the bug.")], answer: "Done." },
      { match: "^Pick the date format\\.$", calls: [handoff("ISO or US?", "person")], answer: "Asked." },
      { match: "Use ISO\\.$", calls: [handoff("Dates are ISO now.")], answer: "Done." },
    ],
    { built: true },
  );
  fillOldHome(w);
  w.write(".sous/workflows/fix.md", ["---", "team:", "  fixer:", "    to: [done]", "---", "Fix the bug.", ""].join("\n"));
  writeFileSync(join(w.home, "workflows", "review.md"), ["---", "team:", "  reviewer:", "    to: [done]", "---", "Review the change.", ""].join("\n"));
  const before = snapshot(w.home);
  const said = (r: { code: number; stdout: string; stderr: string }) => `code ${r.code}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`;

  // Before any run of its own, sous lists none of the old ones.
  const empty = await w.sous("status");
  assert.equal(empty.code, 0, said(empty));
  assert.equal(empty.stdout.trim(), "No runs yet. Start one with sous run.");
  const emptyJson = await w.sous("status", "--json");
  assert.deepEqual(JSON.parse(emptyJson.stdout), []);

  // An old run's id, or a folder of the old runs, is no run.
  for (const args of [["status", OLD_ID], ["log", OLD_ID], ["wait", OLD_ID], ["resume", OLD_ID], ["stop", OLD_ID], ["discard", OLD_ID], ["discard", "projects"], ["log", "projects"]]) {
    const ran = await w.sous(...args);
    assert.equal(ran.code, 2, `sous ${args.join(" ")}: ${said(ran)}`);
    assert.match(ran.stderr, new RegExp(`There is no run ${args[1]}\\.`), `sous ${args.join(" ")}: ${said(ran)}`);
  }

  // The old JavaScript workflow is refused by name, not taken for a one-word prompt.
  for (const command of ["check", "run"]) {
    const ran = await w.sous(command, "implement-ticket");
    assert.equal(ran.code, 2, `sous ${command} implement-ticket: ${said(ran)}`);
    assert.match(ran.stderr, /implement-ticket\.js is a JavaScript workflow of the old sous\. This sous runs only \.md workflows/, said(ran));
  }
  assert.deepEqual(listRuns(homePaths(w.home)), [], "sous run implement-ticket made no run");

  // The lookup finds the .md workflows, of the project and of the shared home.
  const checkedFix = await w.sous("check", "fix");
  assert.equal(checkedFix.code, 0, said(checkedFix));
  const checkedReview = await w.sous("check", "review");
  assert.equal(checkedReview.code, 0, said(checkedReview));
  assert.equal(checkedReview.stdout.trim(), `${join(w.home, "workflows", "review.md")} is fine.`);

  // A run in a worktree goes to its end, and status, log and wait show it.
  const ran = await w.sous("run", "--wait", "--json", "fix");
  assert.equal(ran.code, 0, said(ran));
  const fixed = JSON.parse(ran.stdout) as { id: string; status: string; result?: string };
  assert.equal(fixed.status, "done");
  assert.equal(fixed.result, "Fixed the bug.");
  assert.ok(existsSync(join(w.home, "worktrees", fixed.id)), "the run worked in a worktree of its own");
  const listed = await w.sous("status");
  assert.equal(listed.code, 0, said(listed));
  assert.match(listed.stdout, new RegExp(fixed.id));
  assert.doesNotMatch(listed.stdout, new RegExp(OLD_ID));
  const logged = await w.sous("log", fixed.id);
  assert.equal(logged.code, 0, said(logged));
  assert.match(logged.stdout, /Fixed the bug\./);
  assert.equal((await w.sous("wait", fixed.id)).code, 0);

  // A run that waits for the person stops, resumes and takes the person's answer.
  const asked = (await w.sous("run", "Pick the date format.")).stdout.trim();
  assert.equal((await w.sous("wait", asked)).code, 3);
  const stopped = await w.sous("stop", asked);
  assert.equal(stopped.code, 0, said(stopped));
  const resumed = await w.sous("resume", asked);
  assert.equal(resumed.code, 0, said(resumed));
  assert.equal(resumed.stdout.trim(), `Run ${asked} goes on.`);
  assert.equal((await w.sous("wait", asked)).code, 3);
  const told = await w.sous("tell", asked, "Use ISO.");
  assert.equal(told.code, 0, said(told));
  const answered = await w.sous("wait", asked, "--json");
  assert.equal(answered.code, 0, said(answered));
  assert.equal((JSON.parse(answered.stdout) as { result?: string }).result, "Dates are ISO now.");
  assert.deepEqual(listRuns(homePaths(w.home)).sort(), [fixed.id, asked].sort(), "sous lists only its own runs");

  // The page's JSON lists the new runs and none of the old ones, and has no run for an old id.
  const url = await w.serve();
  const home = await api<Home>(url, "/api/home");
  assert.deepEqual(home.runs.map((row) => row.id).sort(), [fixed.id, asked].sort());
  assert.doesNotMatch(JSON.stringify(home), new RegExp(OLD_ID));
  assert.equal((await get(url, `/api/runs/${fixed.id}`)).status, 200);
  assert.equal((await get(url, `/api/runs/${OLD_ID}`)).status, 404);
  assert.equal((await get(url, "/api/runs/projects")).status, 404);

  // discard deletes the new run's worktree and branch, and keeps the old run's.
  const discarded = await w.sous("discard", fixed.id);
  assert.equal(discarded.code, 0, said(discarded));
  assert.ok(!existsSync(join(w.home, "worktrees", fixed.id)), "the new run's worktree is gone");
  assert.equal(w.git(w.projectDir, "branch", "--list", `sous/${fixed.id}`), "");
  assert.notEqual(w.git(w.projectDir, "branch", "--list", `sous/${OLD_ID}`), "", "the old run's branch is still there");
  assert.match(w.git(w.projectDir, "worktree", "list"), new RegExp(join(w.home, "worktrees", OLD_ID).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

  // The old schedules.json, a list, is no state of this sous: a schedule turns on, the list and the
  // page show it, and the page has no schedules problem. A cron of 1 January never fires here.
  w.write(".sous/workflows/nightly.md", ["---", "on:", '  schedule: "0 9 1 1 *"', "team:", "  fixer:", "    to: [done]", "---", "Fix the bug.", ""].join("\n"));
  const on = await w.sous("schedule", "on", "nightly");
  assert.equal(on.code, 0, said(on));
  const scheduled = await w.sous("schedule", "--json");
  assert.equal(scheduled.code, 0, said(scheduled));
  const rows = (JSON.parse(scheduled.stdout) as { schedules: Array<{ project: string; workflow: string; state: string }> }).schedules;
  assert.deepEqual(
    rows.filter((row) => row.workflow === "nightly").map((row) => [row.project, row.state]),
    [[w.projectDir, "on"]],
  );
  const paged = await api<Home>(url, "/api/home");
  assert.equal(paged.schedulesProblem, undefined, `the page has a schedules problem: ${paged.schedulesProblem}`);
  assert.deepEqual(
    paged.schedules.map((row) => [row.project.dir, row.workflow, row.state]),
    [[w.projectDir, "nightly", "on"]],
  );

  // Every old file and folder is still there, unchanged.
  const after = snapshot(w.home);
  const changed = [...before].filter(([path, text]) => !after.has(path) || after.get(path) !== text).map(([path]) => path);
  assert.deepEqual(changed, [], `sous changed or deleted these old files and folders: ${changed.join(", ")}`);
});

test("a .js or .mjs name is refused only when it names a file where the old sous found workflows", async (t) => {
  const w = world(t, [{ match: "^lib\\.mjs$", calls: [handoff("Read lib.mjs.")], answer: "Done." }]);
  const said = (r: { code: number; stdout: string; stderr: string }) => `code ${r.code}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`;
  mkdirSync(join(w.projectDir, "lib.mjs"));
  w.write("app.js", "console.log('hello');\n");
  w.write("old/review.js", "// The review of 0.1.0.\nexport const meta = { name: \"review\", description: \"Reviews the change.\", phases: [] };\n");
  w.write(".sous/workflows/triage.workflow.js", "export const meta = { name: \"triage\", description: \"Triages.\", phases: [] };\n");

  // A folder named lib.mjs, and a .js file that is no workflow, are no old workflow.
  for (const name of ["lib.mjs", "app.js"]) {
    const checked = await w.sous("check", name);
    assert.equal(checked.code, 2, `sous check ${name}: ${said(checked)}`);
    assert.match(checked.stderr, new RegExp(`There is no workflow ${name.replace(".", "\\.")} in \\.sous/workflows`), said(checked));
    assert.doesNotMatch(checked.stderr, /old sous/, said(checked));
  }
  const ran = await w.sous("run", "--wait", "--json", "lib.mjs");
  assert.equal(ran.code, 0, said(ran));
  assert.equal((JSON.parse(ran.stdout) as { result?: string }).result, "Read lib.mjs.");

  // The path of a file that declares meta, and <name>.workflow.js in .sous/workflows, are old workflows.
  for (const [name, file] of [["old/review.js", "review.js"], ["triage", "triage.workflow.js"]] as const) {
    for (const command of ["check", "run"]) {
      const refused = await w.sous(command, name);
      assert.equal(refused.code, 2, `sous ${command} ${name}: ${said(refused)}`);
      assert.match(refused.stderr, new RegExp(`${file.replace(/\./g, "\\.")} is a JavaScript workflow of the old sous\\.`), said(refused));
    }
  }
  assert.equal(listRuns(homePaths(w.home)).length, 1, "only sous run lib.mjs made a run");
});
