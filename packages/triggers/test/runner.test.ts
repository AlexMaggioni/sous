// The connector runner's call layer (design 6.1): one call of a connector program, its
// environment, its limit and its failures, and the lanes that keep one call at a time per key.
// The fixtures in test/fixtures are connector programs that misbehave on purpose.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Lanes, callConnector, connectorEnv } from "../src/runner.js";
import { tempFolder } from "./helpers/stand-in.js";

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}.mjs`, import.meta.url));

/** The four names a connector gets, from the test's own environment. */
const base = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "", LANG: "C" };

const poll = { settings: {}, cursor: null };

/** The message of the error a call fails with. */
async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  assert.fail("the call answered, and it should have failed");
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
  const env = connectorEnv({ PATH: "/bin", HOME: "/home/a", TMPDIR: "/tmp/a", LANG: undefined, SOUS_TOKEN: "server", OTHER: "x" }, { STAND_IN_TOKEN: "t" });
  assert.deepEqual(env, { PATH: "/bin", HOME: "/home/a", TMPDIR: "/tmp/a", STAND_IN_TOKEN: "t" });
});

test("the program's environment holds only the four names and the secrets", async () => {
  const env = connectorEnv({ ...process.env, ...base, SOUS_TOKEN: "server-token", SECRET_OF_THE_SERVER: "x" }, { STAND_IN_TOKEN: "t0k" });
  const answer = await callConnector({ entry: fixture("env"), verb: "poll", request: poll, env });
  const seen = JSON.parse(answer.cursor) as Record<string, string>;
  // macOS adds __CF_USER_TEXT_ENCODING to every node process as it starts, even under `env -i`.
  const names = Object.keys(seen).filter((name) => !(process.platform === "darwin" && name === "__CF_USER_TEXT_ENCODING"));
  assert.deepEqual(names.sort(), ["HOME", "LANG", "PATH", "STAND_IN_TOKEN", "TMPDIR"]);
  assert.equal(seen.STAND_IN_TOKEN, "t0k");
});

test("at the limit the call kills the connector and the process it started", async () => {
  const folder = tempFolder();
  const pidFile = join(folder, "child.pid");
  const started = Date.now();
  const message = await failure(
    callConnector({ entry: fixture("hang"), name: "hanger", verb: "poll", request: poll, env: { ...base, PID_FILE: pidFile }, timeoutMs: 1500 }),
  );
  assert.ok(Date.now() - started < 10_000, `the call took ${Date.now() - started} ms`);
  assert.match(message, /hanger/);
  assert.match(message, /poll/);
  assert.match(message, /1\.5 seconds/);
  assert.ok(existsSync(pidFile), "the connector wrote its child's id");
  const child = Number(readFileSync(pidFile, "utf8"));
  const until = Date.now() + 5000;
  while (alive(child) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
  const left = alive(child);
  // A failing run stops the child itself, so it leaves no process behind.
  if (left) process.kill(child, "SIGKILL");
  assert.equal(left, false, "the connector's child still runs");
});

test("a connector that exits before it reads its stdin still answers", async () => {
  const request = { settings: { pad: "x".repeat(4 * 1024 * 1024) }, cursor: null };
  const answer = await callConnector({ entry: fixture("quick"), verb: "poll", request, env: base });
  assert.deepEqual(answer, { deliveries: [], cursor: "quick" });
});

test("an error answer fails with the connector's sentence, without its stderr", async () => {
  const message = await failure(callConnector({ entry: fixture("error"), name: "erring", verb: "poll", request: poll, env: base }));
  assert.ok(message.includes("The service refused the token."), message);
  assert.match(message, /erring/);
  assert.doesNotMatch(message, /NOISE-ON-STDERR/);
});

test("an exit code other than 0 with no JSON fails with the tail of stderr", async () => {
  const message = await failure(callConnector({ entry: fixture("crash"), name: "crasher", verb: "poll", request: poll, env: base }));
  assert.ok(message.includes("The last line of the crash."), message);
  assert.match(message, /\b3\b/);
  assert.match(message, /crasher/);
  assert.doesNotMatch(message, /FIRST-LINE-OF-STDERR/);
  assert.ok(message.length < 2600, `the message has ${message.length} characters`);
});

test("an answer that fails checkAnswer names its problem", async () => {
  const message = await failure(callConnector({ entry: fixture("wrong"), name: "wrongful", verb: "poll", request: poll, env: base }));
  assert.ok(message.includes("The answer's cursor must be text"), message);
  assert.match(message, /wrongful/);
  assert.doesNotMatch(message, /NOISE-ON-STDERR/);
});

test("stdout that is not JSON fails with a sentence", async () => {
  const message = await failure(callConnector({ entry: fixture("not-json"), name: "talker", verb: "poll", request: poll, env: base }));
  assert.match(message, /talker/);
  assert.match(message, /JSON/);
  assert.doesNotMatch(message, /NOISE-ON-STDERR/);
});

test("the call names the entry when it has no name", async () => {
  const message = await failure(callConnector({ entry: fixture("error"), verb: "poll", request: poll, env: base }));
  assert.ok(message.includes(fixture("error")), message);
});

/** A promise and the functions that settle it. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const turn = () => new Promise((resolve) => setImmediate(resolve));

test("the second call on a key starts only after the first settles, even when it fails", async () => {
  const lanes = new Lanes();
  const first = deferred<string>();
  let secondStarted = false;
  const one = lanes.run("a", () => first.promise);
  const two = lanes.run("a", async () => {
    secondStarted = true;
    return "second";
  });
  await turn();
  assert.equal(secondStarted, false);
  assert.equal(lanes.busy("a"), true);
  first.reject(new Error("the first call failed"));
  await assert.rejects(one, /the first call failed/);
  assert.equal(await two, "second");
  assert.equal(secondStarted, true);
  await turn();
  assert.equal(lanes.busy("a"), false);
});

test("a call that throws before it returns a promise still frees its key", async () => {
  const lanes = new Lanes();
  await assert.rejects(
    lanes.run("a", () => {
      throw new Error("thrown at once");
    }),
    /thrown at once/,
  );
  assert.equal(await lanes.run("a", async () => 2), 2);
});

test("calls on two keys run together", async () => {
  const lanes = new Lanes();
  const first = deferred<void>();
  let otherStarted = false;
  const one = lanes.run("a", () => first.promise);
  const other = lanes.run("b", async () => {
    otherStarted = true;
  });
  await other;
  assert.equal(otherStarted, true);
  assert.equal(lanes.busy("a"), true);
  first.resolve();
  await one;
});
