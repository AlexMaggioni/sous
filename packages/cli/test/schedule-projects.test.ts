// The projects the page knows through schedule-state.json (decision 71): a project with an entry,
// whose folder still exists, is known as a project with a run is. One list serves Home's
// projects, the catalog's places, so Next's link reaches the workflow's page, and the known
// projects of a post, so a start or a schedule there is not refused for its project.

import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Answer, Home } from "@sous-run/view";
import { homeOf } from "../src/api.js";
import { workflowRows, workflowView } from "../src/catalog.js";
import { homePaths } from "../src/home.js";
import { schedule } from "../src/schedules.js";
import { block, flow, place, projectFlow, turn } from "./helpers/page-schedules.js";
import { world, type World } from "./helpers/world.js";

/** A line that fires only at 09:00 on 1 January, so the serve's round never fires it during a test. */
const RARE = "0 9 1 1 *";

/** The dirs of Home's projects, in order. */
const dirsOf = (home: Home) => home.projects.map((project) => project.dir);

test("a project with an entry and no run is one of Home's projects, after the serve folder", (t) => {
  const { home, billing, web } = place(t);
  projectFlow(web, "triager", flow(...block("0 9 * * *")));
  turn(home, "on", "triager", web);

  const answer = homeOf(home, billing);
  assert.deepEqual(dirsOf(answer), [billing, web]);
  assert.deepEqual(
    answer.schedules.map((row) => [row.workflow, row.project.dir]),
    [["triager", web]],
  );
});

test("an entry that is off still makes its project known", (t) => {
  const { home, billing, web } = place(t);
  projectFlow(web, "triager", flow(...block("0 9 * * *")));
  turn(home, "on", "triager", web);
  turn(home, "off", "triager", web);

  assert.deepEqual(dirsOf(homeOf(home, billing)), [billing, web]);
});

test("an entry whose folder is gone adds no project", (t) => {
  const { home, billing, dir } = place(t);
  const gone = join(dir, "gone");
  projectFlow(gone, "triager", flow(...block("0 9 * * *")));
  turn(home, "on", "triager", gone);
  rmSync(gone, { recursive: true, force: true });

  const answer = homeOf(home, billing);
  assert.deepEqual(dirsOf(answer), [billing]);
  // Next still lists the entry, held, so the page can turn it off.
  assert.deepEqual(
    answer.schedules.map((row) => [row.project.dir, row.state]),
    [[gone, "held"]],
  );
});

test("a schedule-state.json that cannot be read adds no project and never throws", (t) => {
  const { home, billing } = place(t);
  writeFileSync(join(home.home, "schedule-state.json"), "{ not json");

  const answer = homeOf(home, billing);
  assert.deepEqual(dirsOf(answer), [billing]);
  assert.ok(answer.schedulesProblem, "Home carries the problem");
  assert.deepEqual(
    workflowRows(home, billing).map((row) => row.project?.dir),
    [],
  );
});

test("Next's link finds the workflow's page, with its schedule, in a project with no run", (t) => {
  const { home, billing, web } = place(t);
  const file = projectFlow(web, "triager", flow(...block("0 9 * * *")));
  turn(home, "on", "triager", web);

  assert.deepEqual(
    workflowRows(home, billing).map((row) => [row.name, row.project?.dir]),
    [["triager", web]],
  );
  const view = workflowView(home, billing, "triager", web);
  assert.ok(view, "the workflow's page is found");
  assert.equal(view.file, file);
  assert.deepEqual(view.project, { name: "web", dir: web });
  assert.deepEqual(
    view.schedule?.rows.map((row) => [row.project.dir, row.state]),
    [[web, "on"]],
  );
});

/** What the server answered a post: the status and the body as JSON. */
interface Posted {
  status: number;
  json: Answer;
}

/** Posts `body` to the server at `path`, as JSON. */
async function post(url: string, path: string, body: unknown): Promise<Posted> {
  const response = await fetch(new URL(path, url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, json: (await response.json()) as Answer };
}

/** A served world, and a folder `web` beside its project with the workflow triager, turned on then off there by hand. */
async function servedWithEntry(t: { after(fn: () => void): void }): Promise<{ w: World; url: string; web: string }> {
  const w = world(t);
  const web = join(w.dir, "web");
  mkdirSync(web);
  projectFlow(web, "triager", flow(...block(RARE)));
  for (const word of ["on", "off"]) {
    const lines: string[] = [];
    assert.equal(schedule(homePaths(w.home), [word, "triager"], true, web, (line) => lines.push(line)), 0, lines.join("\n"));
  }
  return { w, url: await w.serve(), web };
}

test("a start posted for a project known only by its entry passes the project check", async (t) => {
  const { w, url, web } = await servedWithEntry(t);
  const { status, json } = await post(url, "/runs", { project: web, size: "workflow", workflow: "ghost", inputs: {} });
  assert.equal(status, 400, JSON.stringify(json));
  // Refused for its workflow, not for its project.
  assert.equal(json.err, `sous: No workflow ghost in ${web} or in ${join(w.home, "workflows")}.`);
});

test("a schedule posted for a project known only by its entry turns on", async (t) => {
  const { url, web } = await servedWithEntry(t);
  const { status, json } = await post(url, "/schedules", { project: web, workflow: "triager", on: true });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.code, 0, json.err);
  const home = (await (await fetch(new URL("/api/home", url))).json()) as Home;
  assert.ok(dirsOf(home).includes(web), `Home knows ${web}: ${dirsOf(home).join(", ")}`);
  assert.deepEqual(
    home.schedules.map((row) => [row.project.dir, row.state]),
    [[web, "on"]],
  );
});
