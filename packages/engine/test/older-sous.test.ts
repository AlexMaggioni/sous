// What this sous does about the sous 0.2.0 that used the same home (design 13, decision 30). A run
// folder of 0.2.0, whose run.json has no "format": "steps-1", is no run of this sous: the API
// neither lists nor shows it, recovery never resumes it, and its files stay as they were. A sous
// serve of 0.2.0 that still runs, found through the serve.json it writes, keeps the server from
// starting and fails the doctor's server check, each with the sentence that says how to stop it.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { SousError } from "@sous-run/sdk";
import { recover } from "../src/recovery.js";
import { serve } from "../src/server.js";
import { listRuns } from "../src/store.js";
import { at, deadPid, MINUTE, stub, T0 } from "./helpers/recovery.js";
import { server } from "./helpers/server.js";
import { world, type World } from "./helpers/world.js";

const OLD_ID = "20261201-090000-0a0b";

/**
 * Puts a run of sous 0.2.0 in the world's home, as that sous wrote it: run.json without a format,
 * running with the pid of a process that ended, so the old engine would take it for interrupted,
 * and the thread, the members, a transcript and the worker's log. Gives each file and its text.
 */
function oldRun(w: World): Map<string, string> {
  const dir = join(w.home.runs, OLD_ID);
  mkdirSync(join(dir, "transcripts"), { recursive: true });
  const record = {
    id: OLD_ID,
    status: "running",
    createdAt: "2026-12-01T09:00:00.000Z",
    pid: deadPid(),
    projectDir: w.projectDir,
    folder: join(w.home.worktrees, OLD_ID),
    place: "worktree",
    branch: `sous/${OLD_ID}`,
    inputs: {},
    brief: "Fix the failing date test.",
    team: { members: [{ name: "builder", agent: "builder" }], start: "builder", routes: [] },
    agents: {},
  };
  const files = new Map<string, string>([
    ["run.json", `${JSON.stringify(record, null, 2)}\n`],
    ["messages.jsonl", `${JSON.stringify({ at: record.createdAt, from: "person", to: "builder", text: record.brief })}\n`],
    ["members.json", `${JSON.stringify({ builder: { session: "old-session", turns: 1 } })}\n`],
    [join("transcripts", "builder.jsonl"), `${JSON.stringify({ type: "assistant", text: "Looking." })}\n`],
    ["worker.log", "sous: the worker started.\n"],
  ]);
  for (const [name, text] of files) writeFileSync(join(dir, name), text);
  return files;
}

/** Each file of the old run's folder and its text, as the folder holds them now. */
function filesOf(w: World): Map<string, string> {
  const dir = join(w.home.runs, OLD_ID);
  const names = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return new Map(names.map((entry) => {
    const name = join(entry.parentPath, entry.name).slice(dir.length + 1);
    return [name, readFileSync(join(dir, name), "utf8")];
  }));
}

/** A process that lives until the test ends, standing in for a sous serve of 0.2.0. */
function liveProcess(t: TestContext): number {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1 << 30)"], { stdio: "ignore" });
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) process.kill(child.pid!, "SIGTERM");
  });
  assert.ok(child.pid);
  return child.pid;
}

/** The sentence of design 13 for a sous serve of an older sous that runs as `pid` at `url`. */
const olderServe = (pid: number, url: string) =>
  `The sous serve of an older sous still runs, as process ${pid} at ${url}, and it would take the runs of this sous for its own. Stop it with \`kill ${pid}\`. If the service of sous 0.2.0 starts it at each login, remove that service with \`npx @sous-run/cli@0.2.0 service uninstall\`.`;

test("a run folder of sous 0.2.0 in the home is no run of this sous: the API neither lists nor shows it, recovery leaves it, and its files stay as they were", async (t) => {
  const w = world(t);
  const before = oldRun(w);
  assert.deepEqual(listRuns(w.home), []);

  const s = await server(t, w);
  assert.deepEqual(await s.client.runs.list(), []);
  assert.deepEqual(await s.client.projects(), [], "the old run's project is no project of this sous");
  await assert.rejects(s.client.runs.get(OLD_ID), (error: unknown) => error instanceof SousError && error.status === 404 && error.message === `There is no run ${OLD_ID}.`);
  await assert.rejects(s.client.runs.resume(OLD_ID), (error: unknown) => error instanceof SousError && error.status === 404);

  // Two looks of recovery a minute apart, the second of which would resume a run it saw running.
  const { resumed, resume } = stub(w.home);
  await recover(w.home, at(T0), resume);
  await recover(w.home, at(T0 + MINUTE), resume);
  assert.deepEqual(resumed, []);
  assert.deepEqual(filesOf(w), before, "the old run's folder holds the same files with the same text");
  assert.ok(!existsSync(join(w.home.worktrees, OLD_ID)));
});

test("the server does not start while a sous serve of 0.2.0 runs on the home, and says how to stop it, and a serve.json whose process ended is no hindrance", async (t) => {
  const w = world(t);
  const pid = liveProcess(t);
  const serveFile = join(w.home.home, "serve.json");
  writeFileSync(serveFile, JSON.stringify({ pid, url: "http://127.0.0.1:4318", beat: new Date().toISOString() }));
  await assert.rejects(serve({ home: w.home, port: 0 }), { message: olderServe(pid, "http://127.0.0.1:4318") });
  assert.ok(!existsSync(w.home.server), "a server that did not start writes no server.json");

  writeFileSync(serveFile, JSON.stringify({ pid: deadPid(), url: "http://127.0.0.1:4318", beat: new Date().toISOString() }));
  const s = await server(t, w);
  assert.equal((await s.client.health()).name, "sous");
});

test("the doctor's server check fails while a sous serve of 0.2.0 runs on the home, with the sentence that says how to stop it", async (t) => {
  const w = world(t);
  const s = await server(t, w);
  const serverCheck = (checks: Array<{ name: string }>) => checks.find((check) => check.name === "Server");
  assert.deepEqual(serverCheck((await s.client.doctor()).checks), { name: "Server", state: "ok", text: "ok" });

  const pid = liveProcess(t);
  writeFileSync(join(w.home.home, "serve.json"), JSON.stringify({ pid, url: "http://127.0.0.1:4400", beat: new Date().toISOString() }));
  const doctor = await s.client.doctor();
  assert.equal(doctor.ok, false);
  assert.deepEqual(serverCheck(doctor.checks), { name: "Server", state: "failed", text: olderServe(pid, "http://127.0.0.1:4400") });
});
