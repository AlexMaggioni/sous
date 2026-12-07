// sous schedule with no word: the list of the entries and of the workflows with a block and no
// entry, in local time, with each entry's last run and last skip; the hold, worked out from the
// files each time; the awake notice under the list; --json; and workflowNames, which finds the
// workflows to list.
//
// The round does not exist yet, so a test that needs a last run or skips writes them into
// schedule-state.json by hand, and a test of awake writes serve.json by hand.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { createRun, runPaths, type RunRecord } from "../src/store.js";
import { promptTeam, workflowNames } from "../src/workflow.js";
import { entries, hashOf, local, nextStep, NOTICE, stateFile, tokyo, type Entry } from "./helpers/schedules.js";
import type { SousResult, World } from "./helpers/world.js";

const HOUR = 3_600_000;
const QUARTER = 900_000;

/** A workflow with `top` as its first frontmatter lines, one member, and the input label. */
function flow(...top: string[]): string {
  return ["---", "inputs:", "  label: { default: bug }", ...top, "team:", "  scout:", "    to: [done]", "---", "Look for {{label}} tickets.", ""].join("\n");
}

const block = (cron: string) => ["on:", `  schedule: "${cron}"`];

/**
 * A Tokyo world whose sous takes the test's home folder, by its real path, as the person's, so a
 * project in the world shows as ~/...
 */
function listWorld(t: { after(fn: () => void): void }): { w: World; tilde: (path: string) => string } {
  const w = tokyo(t);
  const real = realpathSync(homedir());
  w.env.HOME = real;
  return { w, tilde: (path) => `~${path.slice(real.length)}` };
}

function ok(result: SousResult): void {
  assert.equal(result.code, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
}

/** Changes the entries of the world's schedule-state.json by hand. */
function edit(w: World, change: (all: Entry[]) => void): void {
  const all = entries(w);
  change(all);
  writeFileSync(stateFile(w), JSON.stringify({ schedules: all }, null, 2));
}

/** A run record in the world's home, with this status and worker pid. */
function runRecord(w: World, id: string, status: RunRecord["status"], pid?: number): void {
  const home = homePaths(w.home);
  createRun(runPaths(home, id), {
    id,
    status,
    ...(pid === undefined ? {} : { pid }),
    createdAt: new Date().toISOString(),
    projectDir: w.projectDir,
    folder: w.projectDir,
    place: "folder",
    inputs: {},
    brief: "Look.",
    team: promptTeam(),
    agents: {},
  });
}

/** Runs `sous schedule` with `args`, and gives what it printed with the time just before and after. */
async function listed(w: World, ...args: string[]): Promise<{ result: SousResult; before: number; after: number }> {
  const before = Date.now();
  const result = await w.sous("schedule", ...args);
  const after = Date.now();
  ok(result);
  return { result, before, after };
}

/** Writes serve.json with a beat `secondsAgo` old. */
function beat(w: World, secondsAgo: number): string {
  const at = new Date(Date.now() - secondsAgo * 1000).toISOString();
  writeFileSync(join(w.home, "serve.json"), JSON.stringify({ pid: 4242, url: "http://127.0.0.1:4318", beat: at }));
  return at;
}

const SKIP_REASON = "The run could not start: The input label is required. Give it as --label <value>.";

test("with no entry and no workflow with a block, the list says No schedules.", async (t) => {
  const { w } = listWorld(t);
  w.workflow("plain", flow());
  const fresh = { SOUS_HOME: join(w.dir, "fresh", "home") };
  const text = await w.sousWith({ env: fresh }, "schedule");
  ok(text);
  assert.equal(text.stdout, "No schedules.\n");
  const json = await w.sousWith({ env: fresh }, "schedule", "--json");
  ok(json);
  assert.deepEqual(JSON.parse(json.stdout), { awake: null, schedules: [] });
});

test("the list prints each entry, then each workflow with a block and no entry as off, with the awake notice under it", async (t) => {
  const { w, tilde } = listWorld(t);
  const here = tilde(w.projectDir);
  w.workflow("scout", flow(...block("0 * * * *")));
  w.workflow("watch", flow(...block("*/15 * * * *")));
  w.workflow("digest", flow(...block("0 9 * * *")));
  w.workflow("old", flow(...block("30 2 * * 1")));
  w.workflow("audit", flow(...block("30 2 * * 1")));
  w.workflow("plain", flow());
  mkdirSync(join(w.home, "workflows"), { recursive: true });
  writeFileSync(join(w.home, "workflows", "nightly.md"), flow(...block("0 3 * * *")));
  for (const name of ["scout", "watch", "digest", "old"]) ok(await w.sous("schedule", "on", name));
  ok(await w.sous("schedule", "off", "old"));
  // digest's block goes, so it is held.
  w.workflow("digest", flow());
  runRecord(w, "20261206-150000-ab12", "done");
  runRecord(w, "20261206-153000-cd34", "running", process.pid);
  const skips = [
    { at: "2026-12-06T06:45:03.000Z", minute: "2026-12-06T06:45:00.000Z", reason: "Its last run 20261206-153000-cd34 is running." },
    { at: "2026-12-06T07:00:12.000Z", minute: "2026-12-06T07:00:00.000Z", reason: SKIP_REASON },
  ];
  edit(w, (all) => {
    all.find((e) => e.workflow === "scout")!.lastRun = "20261206-150000-ab12";
    Object.assign(all.find((e) => e.workflow === "watch")!, { lastRun: "20261206-153000-cd34", skips });
    all.find((e) => e.workflow === "old")!.lastRun = "20261201-020000-dead";
  });
  const { result, before, after } = await listed(w);
  const expected = (now: number) =>
    [
      `scout in ${here}, 0 * * * *: on, next at ${local(nextStep(now, HOUR))}. Its last run 20261206-150000-ab12 is done.`,
      `watch in ${here}, */15 * * * *: on, next at ${local(nextStep(now, QUARTER))}. Its last run 20261206-153000-cd34 is running. Skipped ${local(Date.parse(skips[1]!.minute))}: ${SKIP_REASON}`,
      `digest in ${here}: held. The on: block of digest changed since it was turned on. Run sous schedule on digest in ${here} to accept it.`,
      `old in ${here}, 30 2 * * 1: off. Its last run 20261201-020000-dead is gone.`,
      `audit in ${here}, 30 2 * * 1: off.`,
      `nightly in ${here}, 0 3 * * *: off.`,
      NOTICE,
      "",
    ].join("\n");
  assert.ok([expected(before), expected(after)].includes(result.stdout), result.stdout);
});

test("the list --json gives awake, and each schedule's file, cron, state, next, last run and last skip", async (t) => {
  const { w } = listWorld(t);
  w.workflow("scout", flow(...block("0 * * * *")));
  w.workflow("ghost", flow(...block("0 * * * *")));
  w.workflow("broken", flow(...block("0 * * * *")));
  w.workflow("audit", flow(...block("30 2 * * 1")));
  for (const name of ["scout", "ghost", "broken"]) ok(await w.sous("schedule", "on", name));
  rmSync(join(w.projectDir, ".sous", "workflows", "ghost.md"));
  w.workflow("broken", "No frontmatter here.\n");
  const skip = { at: "2026-12-06T07:00:12.000Z", minute: "2026-12-06T07:00:00.000Z", reason: SKIP_REASON };
  edit(w, (all) => Object.assign(all.find((e) => e.workflow === "scout")!, { lastRun: "20261206-150000-gone", skips: [skip] }));
  const file = (name: string) => join(w.projectDir, ".sous", "workflows", `${name}.md`);
  const { result, before, after } = await listed(w, "--json");
  const shown = JSON.parse(result.stdout) as { awake: unknown; schedules: Array<Record<string, unknown>> };
  assert.equal(shown.awake, null);
  const next = shown.schedules[0]?.next;
  assert.ok([before, after].map((ms) => new Date(nextStep(ms, HOUR)).toISOString()).includes(next as string), String(next));
  const held = (name: string) => shown.schedules.find((s) => s.workflow === name)?.held;
  assert.deepEqual(shown.schedules, [
    { project: w.projectDir, workflow: "scout", file: file("scout"), cron: "0 * * * *", state: "on", next, lastRun: { id: "20261206-150000-gone", status: "gone" }, lastSkip: skip },
    { project: w.projectDir, workflow: "ghost", state: "held", held: held("ghost") },
    { project: w.projectDir, workflow: "broken", file: file("broken"), state: "held", held: held("broken") },
    { project: w.projectDir, workflow: "audit", file: file("audit"), cron: "30 2 * * 1", state: "off" },
  ]);
  assert.match(String(held("ghost")), /^No workflow ghost in /);
  assert.match(String(held("broken")), /^The frontmatter of broken cannot be read/);
  assert.doesNotMatch(result.stdout, /Nothing fires schedules now/, "the notice is never printed under --json");
});

test("the hold, worked out from the files: a gone project, a gone file, unreadable frontmatter, a gone or changed block", async (t) => {
  const { w, tilde } = listWorld(t);
  const here = tilde(w.projectDir);
  const gone = join(w.dir, "gone");
  mkdirSync(join(gone, ".sous", "workflows"), { recursive: true });
  writeFileSync(join(gone, ".sous", "workflows", "scout.md"), flow(...block("0 * * * *")));
  ok(await w.sousWith({ cwd: gone }, "schedule", "on", "scout"));
  rmSync(gone, { recursive: true });
  for (const name of ["ghost", "broken", "moved", "shape", "dropped"]) {
    w.workflow(name, flow(...block("0 * * * *")));
    ok(await w.sous("schedule", "on", name));
  }
  rmSync(join(w.projectDir, ".sous", "workflows", "ghost.md"));
  w.workflow("broken", "No frontmatter here.\n");
  w.workflow("moved", flow(...block("5 * * * *")));
  w.workflow("shape", flow(...block("0 * * * *"), "  hands_off: maybe"));
  w.workflow("dropped", flow());
  const { result } = await listed(w);
  const changed = (name: string) => `The on: block of ${name} changed since it was turned on. Run sous schedule on ${name} in ${here} to accept it.`;
  assert.equal(
    result.stdout,
    [
      `scout in ${tilde(gone)}: held. The project folder ${tilde(gone)} is gone.`,
      `ghost in ${here}: held. No workflow ghost in ${here} or in ${tilde(join(w.home, "workflows"))}.`,
      `broken in ${here}: held. The frontmatter of broken cannot be read, so neither can its schedule. The file has no frontmatter. It must start with a line \`---\`, the team, and another \`---\`.`,
      `moved in ${here}, 5 * * * *: held. ${changed("moved")}`,
      `shape in ${here}: held. ${changed("shape")}`,
      `dropped in ${here}: held. ${changed("dropped")}`,
      NOTICE,
      "",
    ].join("\n"),
  );
});

test("a comment or spacing change in the block, or a problem elsewhere in the file, is not a hold", async (t) => {
  const { w, tilde } = listWorld(t);
  const here = tilde(w.projectDir);
  w.workflow("spaced", flow(...block("0 * * * *")));
  w.workflow("elsewhere", flow(...block("0 * * * *")));
  for (const name of ["spaced", "elsewhere"]) ok(await w.sous("schedule", "on", name));
  w.workflow("spaced", flow("on:   # every hour", '  schedule:    "0 * * * *"   # on the hour', "  hands_off: false"));
  w.workflow("elsewhere", flow(...block("0 * * * *")).replace("Look for", "Look for {{nothing}} and"));
  assert.equal(entries(w)[0]!.hash, hashOf({ schedule: "0 * * * *", inputs: {}, handsOff: false }));
  const { result, before, after } = await listed(w);
  const expected = (now: number) =>
    [`spaced in ${here}, 0 * * * *: on, next at ${local(nextStep(now, HOUR))}.`, `elsewhere in ${here}, 0 * * * *: on, next at ${local(nextStep(now, HOUR))}.`, NOTICE, ""].join("\n");
  assert.ok([expected(before), expected(after)].includes(result.stdout), result.stdout);
});

test("an entry of another project is listed, and the current project's workflow of that name too, as off", async (t) => {
  const { w, tilde } = listWorld(t);
  const other = join(w.dir, "other");
  mkdirSync(join(other, ".sous", "workflows"), { recursive: true });
  writeFileSync(join(other, ".sous", "workflows", "scout.md"), flow(...block("0 9 * * *")));
  ok(await w.sousWith({ cwd: other }, "schedule", "on", "scout"));
  ok(await w.sousWith({ cwd: other }, "schedule", "off", "scout"));
  w.workflow("scout", flow(...block("0 * * * *")));
  const { result } = await listed(w);
  assert.equal(result.stdout, `scout in ${tilde(other)}, 0 9 * * *: off.\nscout in ${tilde(w.projectDir)}, 0 * * * *: off.\n`, "no entry is on, so no notice");
});

test("with the person's home at /, the list shows each path as it is", async (t) => {
  const w = tokyo(t);
  w.env.HOME = "/";
  w.workflow("scout", flow(...block("0 * * * *")));
  ok(await w.sous("schedule", "on", "scout"));
  rmSync(join(w.projectDir, ".sous", "workflows", "scout.md"));
  const { result } = await listed(w);
  assert.equal(result.stdout, `scout in ${w.projectDir}: held. No workflow scout in ${w.projectDir} or in ${join(w.home, "workflows")}.\n${NOTICE}\n`);
});

test("the awake notice shows when an entry is on and serve.json has no beat from the last 90 seconds", async (t) => {
  const { w } = listWorld(t);
  w.workflow("scout", flow(...block("0 * * * *")));
  ok(await w.sous("schedule", "on", "scout"));
  const fresh = beat(w, 10);
  const awake = await listed(w);
  assert.doesNotMatch(awake.result.stdout, /Nothing fires schedules now/);
  const json = await listed(w, "--json");
  assert.deepEqual((JSON.parse(json.result.stdout) as { awake: unknown }).awake, { at: fresh, url: "http://127.0.0.1:4318" });
  beat(w, 120);
  const asleep = await listed(w);
  assert.ok(asleep.result.stdout.endsWith(`\n${NOTICE}\n`), asleep.result.stdout);
  const stale = await listed(w, "--json");
  assert.equal((JSON.parse(stale.result.stdout) as { awake: unknown }).awake, null);
  assert.doesNotMatch(stale.result.stdout, /Nothing fires schedules now/);
});

test("a schedule-state.json that cannot be read stops the list, and stays as it is", async (t) => {
  const { w } = listWorld(t);
  for (const text of ["{ not json", JSON.stringify({ schedules: [{ project: "/x", workflow: "scout" }] })]) {
    writeFileSync(stateFile(w), text);
    for (const args of [[], ["--json"]]) {
      const result = await w.sous("schedule", ...args);
      assert.equal(result.code, 1);
      assert.ok(result.stderr.startsWith(`sous: ${stateFile(w)} cannot be read: `), result.stderr);
      assert.equal(readFileSync(stateFile(w), "utf8"), text);
    }
  }
});

test("workflowNames gives the .md files of the project's workflows and the home's, each name once", (t) => {
  const root = mkdtempSync(join(tmpdir(), "sous-names-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, "project");
  const home = join(root, "home", "workflows");
  assert.deepEqual(workflowNames(project, home), []);
  mkdirSync(join(project, ".sous", "workflows", "folder.md"), { recursive: true });
  mkdirSync(home, { recursive: true });
  for (const name of ["b.md", "a.md", "notes.txt"]) writeFileSync(join(project, ".sous", "workflows", name), "");
  for (const name of ["a.md", "c.md"]) writeFileSync(join(home, name), "");
  assert.deepEqual(workflowNames(project, home), ["a", "b", "c"]);
});
