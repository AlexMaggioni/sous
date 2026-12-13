// runConnector starts a connector program once, by the process rules of design 6.1, and answers
// what happened. The fixture run/program.mjs behaves the way its MODE variable says.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkAnswer, connectorEnv, runConnector } from "../src/index.js";
import type { ProgramCall } from "../src/index.js";
import { tempFolder } from "./helpers/kit.js";

const ENTRY = fileURLToPath(new URL("./fixtures/run/program.mjs", import.meta.url));

/** The four names a connector gets, from the test's own environment. */
const base = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "", LANG: "C" };

const poll = { settings: {}, cursor: null };

/** One call of the fixture in a mode, with more names in its environment and more of the call. */
function run(mode: string, more: Record<string, string> = {}, call: Partial<ProgramCall> = {}) {
  return runConnector({ entry: ENTRY, verb: "poll", request: poll, env: { ...base, MODE: mode, ...more }, ...call });
}

/** Whether a process with this id is still alive. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("connectorEnv keeps PATH, HOME, TMPDIR and LANG of the base and adds the secrets", () => {
  const env = connectorEnv({ PATH: "/bin", HOME: "/home/a", TMPDIR: "/tmp/a", LANG: undefined, SOUS_TOKEN: "server", OTHER: "x" }, { TRACKER_TOKEN: "t" });
  assert.deepEqual(env, { PATH: "/bin", HOME: "/home/a", TMPDIR: "/tmp/a", TRACKER_TOKEN: "t" });
});

test("a program that answers well gives its answer, with the verb in its arguments and the request on stdin", async () => {
  const ran = await runConnector({ entry: ENTRY, verb: "poll", request: { settings: {}, cursor: "c7" }, env: { ...base, MODE: "answer" } });
  assert.deepEqual(ran, { outcome: "answer", answer: { deliveries: [], cursor: "poll c7 true" } });
});

test("the program gets exactly the environment it is given, and runs in the folder it is given", async () => {
  process.env.SOUS_RUN_TEST_ONLY = "not for the program";
  const folder = tempFolder();
  try {
    const ran = await run("env", { EXTRA: "given" }, { cwd: folder });
    assert.equal(ran.outcome, "answer", JSON.stringify(ran));
    const seen = JSON.parse((ran as { answer: { cursor: string } }).answer.cursor) as { names: string[]; cwd: string; extra: string };
    // macOS adds __CF_USER_TEXT_ENCODING to every node process as it starts, even under `env -i`.
    const names = seen.names.filter((name) => !(process.platform === "darwin" && name === "__CF_USER_TEXT_ENCODING"));
    assert.deepEqual(names.sort(), ["EXTRA", "HOME", "LANG", "MODE", "PATH", "TMPDIR"]);
    assert.equal(seen.extra, "given");
    assert.equal(seen.cwd.replace(/^\/private\//, "/"), folder.replace(/^\/private\//, "/"));
  } finally {
    delete process.env.SOUS_RUN_TEST_ONLY;
  }
});

test("at the time limit the call answers time and kills the program with the process it started", async () => {
  const pidFile = join(tempFolder(), "child.pid");
  const started = Date.now();
  const ran = await run("hang", { PID_FILE: pidFile }, { timeoutMs: 1500 });
  assert.deepEqual(ran, { outcome: "time", limitMs: 1500 });
  assert.ok(Date.now() - started < 10_000, `the call took ${Date.now() - started} ms`);
  assert.ok(existsSync(pidFile), "the program wrote its child's id");
  const child = Number(readFileSync(pidFile, "utf8"));
  const until = Date.now() + 5000;
  while (alive(child) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(alive(child), false, "the program's child still runs");
});

test("stdout past 8 MB answers cap and stops the program", async () => {
  const started = Date.now();
  const ran = await run("flood", {}, { timeoutMs: 20_000 });
  assert.deepEqual(ran, { outcome: "cap", capBytes: 8 * 1024 * 1024 });
  assert.ok(Date.now() - started < 15_000, `the call took ${Date.now() - started} ms`);
});

test("an exit code other than 0 with no error answer gives the code, stdout and the last 2048 characters of stderr", async () => {
  const stderr = `HEAD${"y".repeat(3000)}END`;
  const ran = await run("exit", { STDERR: stderr });
  assert.deepEqual(ran, { outcome: "exit", code: 3, signal: null, stdout: "partial", stderr: { text: stderr.slice(-2048), cut: true } });
});

test("the call keeps as much of stderr as it is asked, and says whether stderr was longer", async () => {
  const stderr = `HEAD${"y".repeat(300)}END`;
  const short = await run("exit", { STDERR: stderr }, { stderrChars: 100 });
  assert.deepEqual(short, { outcome: "exit", code: 3, signal: null, stdout: "partial", stderr: { text: stderr.slice(-100), cut: true } });
  const whole = await run("exit", { STDERR: stderr }, { stderrChars: 1000 });
  assert.deepEqual(whole, { outcome: "exit", code: 3, signal: null, stdout: "partial", stderr: { text: stderr, cut: false } });
});

test("stderr split inside a character reads as UTF-8", async () => {
  const ran = await run("split");
  assert.deepEqual(ran, { outcome: "exit", code: 2, signal: null, stdout: "", stderr: { text: "café", cut: false } });
});

test("a program stopped by a signal gives the signal and the end of stderr", async () => {
  const ran = await run("signal");
  assert.deepEqual(ran, { outcome: "exit", code: null, signal: "SIGKILL", stdout: "", stderr: { text: "dying now\n", cut: false } });
});

test("an error answer with an exit code other than 0 gives the error, without stderr", async () => {
  assert.deepEqual(await run("error"), { outcome: "error", error: "The token is wrong.", code: 1, signal: null });
});

test("an error answer from a program stopped by a signal gives the error", async () => {
  assert.deepEqual(await run("error-signal"), { outcome: "error", error: "The token is wrong.", code: null, signal: "SIGKILL" });
});

test("an error that is not text is no error answer", async () => {
  const ran = await run("error-number");
  assert.deepEqual(ran, { outcome: "exit", code: 1, signal: null, stdout: JSON.stringify({ error: 5 }), stderr: { text: "", cut: false } });
});

test("stdout that is not one JSON value with exit code 0 answers not-json, and so does no stdout", async () => {
  assert.deepEqual(await run("not-json"), { outcome: "not-json", stdout: "hello there\n", stderr: { text: "", cut: false } });
  assert.deepEqual(await run("empty"), { outcome: "not-json", stdout: "", stderr: { text: "nothing to say\n", cut: false } });
});

test("a JSON answer that fails checkAnswer answers wrong, with its problems", async () => {
  const answer = { deliveries: "none", cursor: "1" };
  const problems = checkAnswer("poll", answer);
  assert.ok(problems.length > 0);
  assert.deepEqual(await run("wrong"), { outcome: "wrong", answer, problems });
});

test("a program that exits before it reads a large request still gives its answer", async () => {
  const request = { settings: { pad: "x".repeat(4 * 1024 * 1024) }, cursor: null };
  const ran = await runConnector({ entry: ENTRY, verb: "poll", request, env: { ...base, MODE: "early" } });
  assert.deepEqual(ran, { outcome: "answer", answer: { deliveries: [], cursor: "early" } });
});

test("a program that cannot start answers no-start with the reason", async () => {
  const ran = await run("answer", {}, { cwd: join(dirname(ENTRY), "no-such-folder") });
  assert.equal(ran.outcome, "no-start", JSON.stringify(ran));
  assert.match((ran as { why: string }).why, /ENOENT/);
});
