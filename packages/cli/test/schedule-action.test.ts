// The page's schedule action: POST /schedules with { project, workflow, on } turns a schedule on
// or off as sous schedule on and off do with --json, so a refusal's lines come back as the
// action's error. Most tests run sous serve as a process in a world, so the post reaches main.ts's
// pageAction. The test of the service flag runs serve() in this process with its option.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import type { Answer, Home, ScheduleRequest } from "@sous-run/view";
import { ensureHome, homePaths } from "../src/home.js";
import { schedule } from "../src/schedules.js";
import { serve } from "../src/serve.js";
import { block, flow, projectFlow } from "./helpers/page-schedules.js";
import { world, type World } from "./helpers/world.js";

/** A line that fires only at 09:00 on 1 January, so the serve's round never fires it during a test. */
const RARE = "0 9 1 1 *";

/** What the server answered a post: the status and the body as JSON. */
interface Posted {
  status: number;
  json: Answer;
}

/** Posts `body` to the server at `path`, as JSON. A string body goes as it is. */
async function post(url: string, path: string, body: unknown): Promise<Posted> {
  const response = await fetch(new URL(path, url), { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: response.status, json: (await response.json()) as Answer };
}

/** GET /api/home. */
async function home(url: string): Promise<Home> {
  const response = await fetch(new URL("/api/home", url));
  assert.equal(response.status, 200);
  return (await response.json()) as Home;
}

/** The rows sous schedule --json lists from `project`, by project, workflow and state. */
function listed(w: World, project: string): Array<{ project: string; workflow: string; state: string }> {
  const lines: string[] = [];
  assert.equal(schedule(homePaths(w.home), [], true, project, (line) => lines.push(line)), 0);
  const { schedules } = JSON.parse(lines.join("\n")) as { schedules: Array<{ project: string; workflow: string; state: string }> };
  return schedules.map(({ project: dir, workflow, state }) => ({ project: dir, workflow, state }));
}

/** The world's schedule-state.json. */
const stateFile = (w: World) => join(w.home, "schedule-state.json");

/** A world with the workflow triager, whose on: block has the line `cron`, served from its project. */
async function served(t: { after(fn: () => void): void }, cron = RARE): Promise<{ w: World; url: string }> {
  const w = world(t);
  w.workflow("triager", flow(...block(cron)));
  return { w, url: await w.serve() };
}

/** Posts a schedule request and checks that it worked. */
async function turned(url: string, request: ScheduleRequest): Promise<Answer> {
  const { status, json } = await post(url, "/schedules", request);
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.code, 0, json.err);
  return json;
}

test("on gives 200, the entry is on, and /api/home lists its row", async (t) => {
  const { w, url } = await served(t);
  await turned(url, { project: w.projectDir, workflow: "triager", on: true });
  assert.deepEqual(listed(w, w.projectDir), [{ project: w.projectDir, workflow: "triager", state: "on" }]);
  const rows = (await home(url)).schedules;
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.workflow, "triager");
  assert.equal(rows[0]!.state, "on");
  assert.equal(rows[0]!.cron, RARE);
  assert.equal(rows[0]!.project.dir, w.projectDir);
});

test("off gives 200, the entry is off, and /api/home no longer lists it", async (t) => {
  const { w, url } = await served(t);
  await turned(url, { project: w.projectDir, workflow: "triager", on: true });
  await turned(url, { project: w.projectDir, workflow: "triager", on: false });
  assert.deepEqual(listed(w, w.projectDir), [{ project: w.projectDir, workflow: "triager", state: "off" }]);
  assert.deepEqual((await home(url)).schedules, []);
});

test("a workflow with no on: block is refused with the Problem's text in err", async (t) => {
  const w = world(t);
  w.workflow("triager", flow());
  const url = await w.serve();
  const { status, json } = await post(url, "/schedules", { project: w.projectDir, workflow: "triager", on: true });
  assert.equal(json.code, 1, JSON.stringify(json));
  assert.equal(status, 409);
  assert.equal(json.err, "sous: triager has no on: block, so it has no schedule.");
  assert.equal(existsSync(stateFile(w)), false, "nothing was written");
});

test("a block that fails the check is refused with the check's lines in err", async (t) => {
  // 31 February never comes, so the line matches no time.
  const { w, url } = await served(t, "0 9 31 2 *");
  const file = join(w.projectDir, ".sous", "workflows", "triager.md");
  const { status, json } = await post(url, "/schedules", { project: w.projectDir, workflow: "triager", on: true });
  assert.equal(json.code, 1, JSON.stringify(json));
  assert.equal(status, 409);
  assert.deepEqual(json.err.split("\n"), [`sous: ${file} has a problem:`, "- on.schedule matches no time in the next five years."]);
  assert.equal(existsSync(stateFile(w)), false, "nothing was written");
});

test("a name that resolves nowhere gives 400 with No workflow and the folders looked in", async (t) => {
  const { w, url } = await served(t);
  const { status, json } = await post(url, "/schedules", { project: w.projectDir, workflow: "ghost", on: true });
  assert.equal(status, 400, JSON.stringify(json));
  assert.equal(json.code, 2);
  assert.equal(json.err, `sous: No workflow ghost in ${w.projectDir} or in ${join(w.home, "workflows")}.`);
  assert.equal(existsSync(stateFile(w)), false, "nothing was written");
});

test("a bad body gives 400 and changes nothing", async (t) => {
  const { w, url } = await served(t);
  const bodies: unknown[] = [
    "not json",
    "[]",
    {},
    { workflow: "triager", on: true },
    { project: "", workflow: "triager", on: true },
    { project: 7, workflow: "triager", on: true },
    { project: w.projectDir, on: true },
    { project: w.projectDir, workflow: "", on: true },
    { project: w.projectDir, workflow: "a/b", on: true },
    { project: w.projectDir, workflow: ["triager"], on: true },
    { project: w.projectDir, workflow: "triager" },
    { project: w.projectDir, workflow: "triager", on: "true" },
    { project: w.projectDir, workflow: "triager", on: 1 },
  ];
  for (const body of bodies) {
    const { status, json } = await post(url, "/schedules", body);
    assert.equal(status, 400, `${JSON.stringify(body)} gives ${JSON.stringify(json)}`);
    assert.equal(json.code, 2, JSON.stringify(body));
    assert.ok(json.err.length > 0, `${JSON.stringify(body)} says why`);
  }
  assert.equal(existsSync(stateFile(w)), false, "nothing was written");
});

test("a project the page does not know, with no entry, is refused and changes nothing", async (t) => {
  const { w, url } = await served(t);
  const other = join(w.dir, "other");
  projectFlow(other, "triager", flow(...block(RARE)));
  const { status, json } = await post(url, "/schedules", { project: other, workflow: "triager", on: true });
  assert.equal(status, 400, JSON.stringify(json));
  assert.equal(json.code, 2);
  // The same words as a start in a project the page does not know.
  assert.equal(json.err, `sous: There is no known project at ${other}.`);
  assert.equal(existsSync(stateFile(w)), false, "nothing was written");
});

test("turning off an entry whose folder is gone gives 200, and the entry is off", async (t) => {
  const { w, url } = await served(t);
  const gone = join(w.dir, "gone");
  mkdirSync(gone);
  projectFlow(gone, "triager", flow(...block(RARE)));
  const lines: string[] = [];
  assert.equal(schedule(homePaths(w.home), ["on", "triager"], true, gone, (line) => lines.push(line)), 0, lines.join("\n"));
  rmSync(gone, { recursive: true, force: true });

  await turned(url, { project: gone, workflow: "triager", on: false });
  assert.deepEqual(
    listed(w, w.projectDir).filter((row) => row.project === gone),
    [{ project: gone, workflow: "triager", state: "off" }],
  );
});

test("serve's service option shows as Home's service flag", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sous-schedule-action-"));
  const sousHome = ensureHome(homePaths(join(dir, "home")));
  const controller = new AbortController();
  let address: (port: number) => void = () => {};
  const listening = new Promise<number>((resolve) => (address = resolve));
  const lines: string[] = [];
  const io = {
    out(text: string) {
      lines.push(text);
      const port = /127\.0\.0\.1:(\d+)/.exec(text);
      if (port) address(Number(port[1]));
    },
    err: (text: string) => lines.push(text),
  };
  const done = serve(sousHome, { port: 0, open: false, cwd: dir, view: join(dir, "no-view"), signal: controller.signal, service: () => true }, async () => ({ code: 0, out: "", err: "" }), io);
  t.after(async () => {
    controller.abort();
    const ended = await Promise.race([done, wait(5000, "still serving", { ref: false })]);
    rmSync(dir, { recursive: true, force: true });
    assert.equal(ended, 0, `serve() did not end when its signal aborted.\n${lines.join("\n")}`);
  });
  const url = `http://127.0.0.1:${await listening}/`;
  assert.equal((await home(url)).service, true);
});

test("a post to another path still gives 404", async (t) => {
  const { w, url } = await served(t);
  for (const path of ["/schedules/triager", "/schedule", "/api/schedules"]) {
    const { status, json } = await post(url, path, { project: w.projectDir, workflow: "triager", on: true });
    assert.equal(status, 404, path);
    assert.equal(json.err, "There is no such action.", path);
  }
  assert.equal(existsSync(stateFile(w)), false, "nothing was written");
});
