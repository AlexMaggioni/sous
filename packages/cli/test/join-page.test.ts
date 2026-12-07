// B6 in docs/features/view/DESIGN.md: Join from the page. POST /runs/<id>/join opens an app on the
// line that runs sous join for the member, and GET /api/join-apps lists the apps. Each test sets
// SOUS_JOIN_LOG before it starts sous serve, so the server lists all four apps and
// writes each open as a JSON line to that file instead of opening an app.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Answer, AppId, JoinApps, JoinRequest, MemberView, Run } from "@sous-run/view";
import { readMembers, updateMember } from "../src/store.js";
import { handoff, recordOf, runOf, runToEnd, start, world, type World } from "./helpers/world.js";

/** One line SOUS_JOIN_LOG got. */
interface Logged {
  app: AppId;
  folder: string;
  line: string;
}

/** A world with a writer and an editor agent, served with sous serve and a join log of its own. */
async function served(t: { after(fn: () => void): void }): Promise<{ w: World; url: string; logFile: string }> {
  const w = world(t, [
    { match: "^Write the notes\\.$", hold: "never-made", calls: [], answer: "Working." },
    { match: "^Finish it\\.$", calls: [handoff("Finished.")], answer: "Done." },
    { match: "^Ask me\\.$", calls: [handoff("Which topic?", "person")], answer: "Asked." },
    { system: "You are agent,", match: "^Get help\\.$", calls: [{ tool: "start", args: { name: "reader", prompt: "Read the notes." } }], answer: "Started a reader." },
    { system: "You are reader,", match: "^Read the notes\\.$", hold: "never-made", calls: [], answer: "Reading." },
  ]);
  w.agent("writer", "You write the notes.\n");
  w.agent("editor", "You edit the notes.\n");
  w.agent("reader", "You read the notes.\n");
  const logFile = join(w.dir, "join.log");
  process.env.SOUS_JOIN_LOG = logFile;
  const url = await w.serve();
  return { w, url, logFile };
}

/** The lines the join log got so far. */
const logged = (logFile: string): Logged[] =>
  existsSync(logFile)
    ? readFileSync(logFile, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((text) => JSON.parse(text) as Logged)
    : [];

/** Posts a join of `member` in run `id` with `app`. */
async function postJoin(url: string, id: string, body: JoinRequest | Record<string, unknown>): Promise<{ status: number; json: Answer }> {
  const response = await fetch(new URL(`/runs/${id}/join`, url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, json: (await response.json()) as Answer };
}

/** GETs JSON from the server. */
async function get<T>(url: string, path: string): Promise<T> {
  const response = await fetch(new URL(path, url));
  assert.equal(response.status, 200, `GET ${path}`);
  return (await response.json()) as T;
}

/** A member as GET /api/runs/<id> shows it. */
async function memberOf(url: string, id: string, name: string): Promise<MemberView> {
  const run = await get<Run>(url, `/api/runs/${id}`);
  const found = run.members.find((m) => m.name === name);
  assert.ok(found, `run ${id} shows ${name}`);
  return found;
}

/** Waits until the member has a session in the run. */
const hasSession = (w: World, id: string, member: string) => w.until(`${member} to have a session`, () => readMembers(runOf(w, id))[member]?.sessionId !== undefined);

/** Single-quotes a word for sh, as the join line does. */
const quoted = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

/** Checks that a join of `member` was refused with an answer that names `why`, and that nothing opened. */
async function refused(url: string, logFile: string, id: string, member: string, why: RegExp): Promise<void> {
  const { status, json } = await postJoin(url, id, { member, app: "terminal" });
  assert.notEqual(status, 200, JSON.stringify(json));
  assert.notEqual(json.code, 0);
  assert.match(json.err, why);
  assert.deepEqual(logged(logFile), [], "no app opened");
}

test("GET /api/join-apps lists all four apps with SOUS_JOIN_LOG set", async (t) => {
  const { url } = await served(t);
  const { apps } = await get<JoinApps>(url, "/api/join-apps");
  assert.deepEqual(apps.map((app) => app.id).sort(), ["ghostty", "iterm", "paradev", "terminal"]);
  for (const app of apps) assert.ok(app.name.trim(), `${app.id} has a name`);
});

test("a join with Terminal answers 200 and logs the member's folder and a line that runs sous join with SOUS_HOME set", async (t) => {
  const { w, url, logFile } = await served(t);
  const id = await start(w, "Ask me.");
  assert.equal((await w.sous("wait", id)).code, 3);
  const agent = await memberOf(url, id, "agent");
  assert.equal(agent.join.can, true, agent.join.why);
  assert.equal(agent.join.why, undefined);
  assert.equal(agent.join.run, id);
  assert.equal(agent.join.member, "agent");
  assert.equal(agent.join.command, `sous join ${id} agent`);

  const { status, json } = await postJoin(url, id, { member: "agent", app: "terminal" });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.code, 0, json.err);
  const lines = logged(logFile);
  assert.equal(lines.length, 1, "one app opened");
  const [opened] = lines as [Logged];
  assert.equal(opened.app, "terminal");
  assert.equal(opened.folder, agent.folder);
  assert.ok(opened.line.startsWith(`SOUS_HOME=${quoted(w.home)} ${quoted(process.execPath)}`), opened.line);
  assert.ok(opened.line.endsWith(`join ${id} agent`), opened.line);
});

test("the logged line runs this sous: with the member swapped for nobody, sh -c exits 2 with has no member nobody", async (t) => {
  const { w, url, logFile } = await served(t);
  const id = await start(w, "Ask me.");
  assert.equal((await w.sous("wait", id)).code, 3);
  assert.equal((await postJoin(url, id, { member: "agent", app: "ghostty" })).status, 200);
  const [opened] = logged(logFile) as [Logged];
  assert.ok(opened.line.endsWith(" agent"), opened.line);
  const line = `${opened.line.slice(0, -" agent".length)} nobody`;
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.SOUS_HOME;
  const ran = spawnSync("/bin/sh", ["-c", line], { cwd: w.dir, env, encoding: "utf8", timeout: 60_000 });
  assert.equal(ran.status, 2, ran.stdout + ran.stderr);
  assert.match(ran.stderr, /has no member nobody/);
});

test("a working member can be joined", async (t) => {
  const { w, url, logFile } = await served(t);
  const id = await start(w, "Write the notes.");
  await hasSession(w, id, "agent");
  const agent = await memberOf(url, id, "agent");
  assert.equal(agent.state, "working");
  assert.equal(agent.join.can, true, agent.join.why);

  const { status, json } = await postJoin(url, id, { member: "agent", app: "iterm" });
  assert.equal(status, 200, JSON.stringify(json));
  const [opened] = logged(logFile) as [Logged];
  assert.equal(opened.app, "iterm");
  assert.ok(opened.line.endsWith(`join ${id} agent`), opened.line);
});

test("a join of a member the run does not have is refused and opens nothing", async (t) => {
  const { w, url, logFile } = await served(t);
  const id = await start(w, "Write the notes.");
  await refused(url, logFile, id, "nobody", /has no member nobody/);
});

test("a done run's member cannot be joined, and the API says why", async (t) => {
  const { w, url, logFile } = await served(t);
  const { id } = await runToEnd(w, "Finish it.");
  const agent = await memberOf(url, id, "agent");
  assert.ok(agent.session, "the member had a session");
  assert.equal(agent.join.can, false);
  assert.match(agent.join.why ?? "", /is done/);
  await refused(url, logFile, id, "agent", /is done/);
});

test("a member with no session yet cannot be joined, and the API says why", async (t) => {
  const { w, url, logFile } = await served(t);
  const id = await start(w, "--team", "writer,editor", "Write the notes.");
  await hasSession(w, id, "writer");
  const editor = await memberOf(url, id, "editor");
  assert.equal(editor.join.can, false);
  assert.match(editor.join.why ?? "", /has no session/);
  await refused(url, logFile, id, "editor", /has no session/);
});

test("a member a live join holds cannot be joined again, and the API says why", async (t) => {
  const { w, url, logFile } = await served(t);
  const id = await start(w, "Ask me.");
  assert.equal((await w.sous("wait", id)).code, 3);
  updateMember(runOf(w, id), "agent", (s) => (s.hold = { pid: process.pid, given: true }));
  const agent = await memberOf(url, id, "agent");
  assert.equal(agent.join.can, false);
  assert.match(agent.join.why ?? "", new RegExp(`Process ${process.pid} holds the session of agent`));
  await refused(url, logFile, id, "agent", new RegExp(`Process ${process.pid} holds the session of agent`));
});

test("a helper's join names the helper run and its start member, and opens that member's folder", async (t) => {
  const { w, url, logFile } = await served(t);
  const id = await start(w, "Get help.");
  await w.until("the helper to start", () => (recordOf(w, id).helpers ?? []).length === 1);
  const helperId = recordOf(w, id).helpers![0]!.id;
  // The parent lists the helper before the helper's record is written, so wait for the record too.
  await w.until("the helper's record", () => existsSync(runOf(w, helperId).record));
  const helper = recordOf(w, helperId);
  await hasSession(w, helperId, helper.team.start);

  const row = (await get<Run>(url, `/api/runs/${id}`)).helpers[0]!;
  assert.equal(row.join.run, helperId);
  assert.equal(row.join.member, helper.team.start);
  assert.equal(row.join.can, true, row.join.why);
  assert.equal(row.join.command, `sous join ${helperId} ${helper.team.start}`);

  const { status, json } = await postJoin(url, row.join.run, { member: row.join.member, app: "paradev" });
  assert.equal(status, 200, JSON.stringify(json));
  const [opened] = logged(logFile) as [Logged];
  assert.equal(opened.app, "paradev");
  assert.equal(opened.folder, (await memberOf(url, helperId, helper.team.start)).folder);
  assert.ok(opened.line.endsWith(`join ${helperId} ${helper.team.start}`), opened.line);
});

test("a join with an app that is not one of the four answers 400 with No app <name>.", async (t) => {
  const { w, url, logFile } = await served(t);
  const id = await start(w, "Ask me.");
  assert.equal((await w.sous("wait", id)).code, 3);
  const { status, json } = await postJoin(url, id, { member: "agent", app: "notepad" });
  assert.equal(status, 400, JSON.stringify(json));
  assert.match(json.err, /No app notepad\./);
  assert.deepEqual(logged(logFile), [], "no app opened");
});
