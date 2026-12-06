// B4, B5 and B8's discard in docs/features/view/DESIGN.md: POST /runs starts a run in a known
// project in one of three sizes, and POST /runs/<id>/discard deletes a run that ended. Each test
// runs sous serve --new-page as a process of its own, since a start spawns the worker by
// process.argv[1].

import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Answer, Home, Run, StartRequest } from "@sous-run/view";
import { homePaths } from "../src/home.js";
import { listRuns, readMembers } from "../src/store.js";
import { promptTeam, teamOfNames } from "../src/workflow.js";
import { git, handoff, recordOf, runOf, runToEnd, start, world, type World } from "./helpers/world.js";

/** What the server answered a post: the status and the body as JSON. */
interface Posted {
  status: number;
  json: Answer;
}

/** Posts `body` to the server at `path`, as JSON unless `headers` say otherwise. */
async function post(url: string, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Posted> {
  const response = await fetch(new URL(path, url), { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: response.status, json: (await response.json()) as Answer };
}

/** GETs JSON from the server and gives the status and the body. */
async function get<T>(url: string, path: string): Promise<{ status: number; json: T }> {
  const response = await fetch(new URL(path, url));
  return { status: response.status, json: (await response.json()) as T };
}

/** Posts a start and checks that it started a run. Gives the run's id. */
async function started(url: string, request: StartRequest): Promise<string> {
  const { status, json } = await post(url, "/runs", request);
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.code, 0, json.err);
  assert.equal(typeof json.run, "string", "the answer names the run");
  assert.equal(json.out, `Started run ${json.run}.`);
  return json.run!;
}

/** The run as GET /api/runs/<id> gives it. */
async function apiRun(url: string, id: string): Promise<Run> {
  const { status, json } = await get<Run>(url, `/api/runs/${id}`);
  assert.equal(status, 200, `run ${id} has an API view`);
  return json;
}

/** A world with a writer and an editor agent, and a workflow notes with an input topic, served with --new-page. */
async function served(t: { after(fn: () => void): void }): Promise<{ w: World; url: string }> {
  const w = world(t, [
    { match: "^Finish it\\.$", calls: [handoff("Finished.")], answer: "Done." },
    { match: "^Keep going\\.$", hold: "release", answer: "Done." },
  ]);
  w.agent("writer", "You write the notes.\n");
  w.agent("editor", "You edit the notes.\n");
  w.workflow("notes", ["---", "name: notes", "inputs:", "  topic: { type: string, required: true }", "start: writer", "team:", "  writer:", "    to: [done]", "---", "Write about {{topic}}.", ""].join("\n"));
  const url = await w.serve(["--new-page"]);
  return { w, url };
}

/** The ids of the runs in the world's home. */
const runIds = (w: World) => listRuns(homePaths(w.home));

test("a session with no agent answers Started run <id>. with run set, its team equals promptTeam(), and its size is session", async (t) => {
  const { w, url } = await served(t);
  const id = await started(url, { project: w.projectDir, size: "session", prompt: "Write the notes." });
  const record = recordOf(w, id);
  assert.deepEqual(record.team, promptTeam());
  assert.equal(record.brief, "Write the notes.");
  assert.equal(record.projectDir, w.projectDir);
  assert.equal((await apiRun(url, id)).size, "session");
});

test("a session with agent writer has that member", async (t) => {
  const { w, url } = await served(t);
  const id = await started(url, { project: w.projectDir, size: "session", prompt: "Write the notes.", agent: "writer" });
  const record = recordOf(w, id);
  assert.deepEqual(record.team, teamOfNames(["writer"]).team);
  assert.deepEqual(Object.keys(record.team.members), ["writer"]);
  assert.equal(record.brief, "Write the notes.");
  assert.equal((await apiRun(url, id)).size, "session");
});

test("a session whose prompt equals a workflow's name stays a session", async (t) => {
  const { w, url } = await served(t);
  const id = await started(url, { project: w.projectDir, size: "session", prompt: "notes" });
  const record = recordOf(w, id);
  assert.equal(record.workflow, undefined, "no workflow ran");
  assert.equal(record.brief, "notes");
  assert.deepEqual(record.team, promptTeam());
  assert.equal((await apiRun(url, id)).size, "session");
});

test("team [a, b] makes a chain starting at a, with the brief", async (t) => {
  const { w, url } = await served(t);
  const id = await started(url, { project: w.projectDir, size: "team", agents: ["writer", "editor"], brief: "Write and edit the notes." });
  const record = recordOf(w, id);
  assert.deepEqual(record.team, teamOfNames(["writer", "editor"]).team);
  assert.equal(record.team.start, "writer");
  assert.equal(record.team.members.writer!.next, "editor");
  assert.equal(record.brief, "Write and edit the notes.");
  assert.equal((await apiRun(url, id)).size, "team");
});

test("a workflow start binds its inputs, and its size is workflow", async (t) => {
  const { w, url } = await served(t);
  const id = await started(url, { project: w.projectDir, size: "workflow", workflow: "notes", inputs: { topic: "owls" } });
  const record = recordOf(w, id);
  assert.equal(record.workflow?.name, "notes");
  assert.deepEqual(record.inputs, { topic: "owls" });
  assert.equal(record.brief, "Write about owls.");
  assert.equal(record.team.start, "writer");
  assert.equal((await apiRun(url, id)).size, "workflow");
});

test("a second git folder made known by a sous run there shows in /api/home projects after here, and a start with its dir sets projectDir to it", async (t) => {
  const { w, url } = await served(t);
  const other = join(w.dir, "other");
  mkdirSync(other);
  git(other, "init", "--quiet", "--initial-branch=main");
  git(other, "config", "user.name", "Test");
  git(other, "config", "user.email", "test@example.com");
  writeFileSync(join(other, "README.md"), "Another project.\n");
  git(other, "add", "README.md");
  git(other, "commit", "--quiet", "-m", "First commit");
  const ran = await w.sousWith({ cwd: other }, "run", "Hello there.");
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);

  const home = await get<Home>(url, "/api/home");
  assert.equal(home.status, 200);
  assert.deepEqual(home.json.here, { name: "project", dir: w.projectDir });
  assert.deepEqual(home.json.projects, [
    { name: "project", dir: w.projectDir },
    { name: "other", dir: other },
  ]);

  const id = await started(url, { project: other, size: "session", prompt: "Write the notes." });
  assert.equal(recordOf(w, id).projectDir, other);
  assert.deepEqual((await apiRun(url, id)).project, { name: "other", dir: other });
});

test("POST /runs refuses an unknown project dir, a missing workflow, a bad size, an empty prompt and an empty agents list with 400, and starts nothing", async (t) => {
  const { w, url } = await served(t);
  const before = runIds(w);

  const unknown = await post(url, "/runs", { project: join(w.dir, "nowhere"), size: "session", prompt: "Write the notes." });
  assert.equal(unknown.status, 400, JSON.stringify(unknown.json));
  assert.notEqual(unknown.json.code, 0);
  assert.equal(unknown.json.run, undefined);

  const missing = await post(url, "/runs", { project: w.projectDir, size: "workflow", workflow: "nope", inputs: {} });
  assert.equal(missing.status, 400, JSON.stringify(missing.json));
  assert.equal(missing.json.err.replace(/^sous: /, ""), `No workflow nope in ${w.projectDir} or in ${homePaths(w.home).workflows}.`);

  const size = await post(url, "/runs", { project: w.projectDir, size: "huge", prompt: "Write the notes." });
  assert.equal(size.status, 400, JSON.stringify(size.json));

  const prompt = await post(url, "/runs", { project: w.projectDir, size: "session", prompt: "  " });
  assert.equal(prompt.status, 400, JSON.stringify(prompt.json));

  const agents = await post(url, "/runs", { project: w.projectDir, size: "team", agents: [], brief: "Write the notes." });
  assert.equal(agents.status, 400, JSON.stringify(agents.json));

  assert.deepEqual(runIds(w), before, "no refused start made a run");
});

test("POST /runs answers 415 to a body that is not JSON and 403 to a foreign Origin", async (t) => {
  const { w, url } = await served(t);
  const before = runIds(w);
  const request = { project: w.projectDir, size: "session", prompt: "Write the notes." };

  const text = await post(url, "/runs", "Write the notes.", { "content-type": "text/plain" });
  assert.equal(text.status, 415);
  assert.equal(text.json.err, "A post sends JSON.");

  const foreign = await post(url, "/runs", request, { origin: "http://example.com" });
  assert.equal(foreign.status, 403);

  assert.deepEqual(runIds(w), before, "no refused start made a run");
});

test("POST discard answers 409 on a running run and keeps it, and 200 on an ended run, whose folder is then gone and whose API answers 404", async (t) => {
  const { w, url } = await served(t);

  const running = await start(w, "Keep going.");
  await w.until("the held turn to start", () => Boolean(readMembers(runOf(w, running)).agent?.running), 30_000);
  const refused = await post(url, `/runs/${running}/discard`, {});
  assert.equal(refused.status, 409, JSON.stringify(refused.json));
  assert.ok(existsSync(runOf(w, running).dir), "the running run's folder stays");
  writeFileSync(join(w.dir, "release"), "");

  const ended = await runToEnd(w, "Finish it.");
  assert.equal(ended.status, "done");
  const discarded = await post(url, `/runs/${ended.id}/discard`, {});
  assert.equal(discarded.status, 200, JSON.stringify(discarded.json));
  assert.equal(discarded.json.code, 0);
  assert.equal(existsSync(runOf(w, ended.id).dir), false, "the run's folder is gone");
  const gone = await get<{ error: string }>(url, `/api/runs/${ended.id}`);
  assert.equal(gone.status, 404);
});
