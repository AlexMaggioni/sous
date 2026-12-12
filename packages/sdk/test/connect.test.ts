// connect from @sous-run/sdk/node, against a fake server that starts as `sous serve` would: it
// starts a server when none answers, reuses one that answers with its version, replaces one of
// another version, and two processes that connect at once end with one server. A lock of
// server.lock holds until its holder dies or its time is up.

import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { connect } from "../src/node.js";

const HELPERS = resolve(dirname(fileURLToPath(import.meta.url)), "helpers");
const FAKE = join(HELPERS, "fake-server.mjs");
const TSX = import.meta.resolve("tsx");
const VERSION = (JSON.parse(readFileSync(resolve(HELPERS, "../../package.json"), "utf8")) as { version: string }).version;
const run = promisify(execFile);

/** The command that starts the fake server with `version`, after waiting `delay` ms. */
const fake = (version: string, delay = 0) => [process.execPath, FAKE, version, String(delay)];

/** Whether process `pid` lives. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** A new home, whose server the test stops by its process id when it ends. */
function home(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "sous-connect-"));
  t.after(() => {
    for (const pid of starts(dir)) if (alive(pid)) process.kill(pid, "SIGTERM");
  });
  return dir;
}

/** The process ids of the servers started on `dir`, in order. */
function starts(dir: string): number[] {
  const file = join(dir, "starts.log");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(Number) : [];
}

test("connect starts a server when none answers, and gives a client of it", async (t) => {
  const dir = home(t);
  const sous = await connect({ home: dir, command: fake(VERSION) });
  const health = await sous.health();
  assert.deepEqual(health, { name: "sous", version: VERSION, home: dir, pid: health.pid });
  assert.deepEqual(starts(dir), [health.pid]);
  const file = JSON.parse(readFileSync(join(dir, "server.json"), "utf8")) as { pid: number };
  assert.equal(file.pid, health.pid);
  assert.ok(statSync(join(dir, "server.log")).isFile(), "the server's output goes to server.log");
  assert.equal(existsSync(join(dir, "server.lock")), false, "connect lets go of the lock");
});

test("connect reuses the server that answers with its version", async (t) => {
  const dir = home(t);
  const first = await (await connect({ home: dir, command: fake("1.0.0"), version: "1.0.0" })).health();
  const second = await (await connect({ home: dir, command: fake("1.0.0"), version: "1.0.0" })).health();
  assert.equal(second.pid, first.pid);
  assert.deepEqual(starts(dir), [first.pid]);
});

test("connect stops a server of another version and starts its own", async (t) => {
  const dir = home(t);
  const old = await (await connect({ home: dir, command: fake("0.9.0"), version: "0.9.0" })).health();
  const now = await (await connect({ home: dir, command: fake("1.0.0"), version: "1.0.0" })).health();
  assert.equal(now.version, "1.0.0");
  assert.notEqual(now.pid, old.pid);
  assert.equal(alive(old.pid), false, "the server of the other version ended");
  assert.deepEqual(starts(dir), [old.pid, now.pid]);
});

test("two processes that connect at once end with one server", async (t) => {
  const dir = home(t);
  // The fake waits 500 ms before it answers, so both processes find no server at first.
  const once = () => run(process.execPath, ["--import", TSX, join(HELPERS, "connect-once.ts"), dir, ...fake("1.0.0", 500)], { timeout: 30_000 });
  const [a, b] = await Promise.all([once(), once()]);
  const pids = starts(dir);
  assert.equal(pids.length, 1, `one server started, not ${pids.length}`);
  assert.equal(Number(a.stdout.trim()), pids[0]);
  assert.equal(Number(b.stdout.trim()), pids[0]);
});

test("connect takes a lock left by a process that ended", async (t) => {
  const dir = home(t);
  const ended = spawnSync(process.execPath, ["-e", ""]).pid;
  writeFileSync(join(dir, "server.lock"), String(ended));
  const health = await (await connect({ home: dir, command: fake("1.0.0"), version: "1.0.0" })).health();
  assert.deepEqual(starts(dir), [health.pid]);
});

test("connect waits for a lock whose holder lives and whose time is not up, however old its file, and goes on once it is let go", async (t) => {
  const dir = home(t);
  const file = join(dir, "server.lock");
  // A holder that started a server with a timeout of a minute: its file is 40 seconds old.
  const text = `${process.pid} ${Date.now() + 60_000}`;
  writeFileSync(file, text);
  const old = new Date(Date.now() - 40_000);
  utimesSync(file, old, old);
  const connecting = connect({ home: dir, command: fake("1.0.0"), version: "1.0.0", timeout: 60_000 });
  await new Promise((done) => setTimeout(done, 500));
  assert.deepEqual(starts(dir), [], "no server starts while the lock is held");
  assert.equal(readFileSync(file, "utf8"), text, "the lock stays");
  rmSync(file);
  const health = await (await connecting).health();
  assert.deepEqual(starts(dir), [health.pid]);
});

test("connect takes a lock whose holder lives but whose time is up", { timeout: 15_000 }, async (t) => {
  const dir = home(t);
  writeFileSync(join(dir, "server.lock"), `${process.pid} ${Date.now() - 1000}`);
  const health = await (await connect({ home: dir, command: fake("1.0.0"), version: "1.0.0" })).health();
  assert.deepEqual(starts(dir), [health.pid]);
  assert.equal(existsSync(join(dir, "server.lock")), false, "connect lets go of the lock it took");
});

test("connect says why when the server does not start", async (t) => {
  const dir = home(t);
  await assert.rejects(connect({ home: dir, command: [process.execPath, "-e", "console.error('no port'); process.exit(3)"], version: "1.0.0", timeout: 10_000 }), (error: Error) => {
    assert.match(error.message, /^The sous server did not start with .* serve\. It exited with code 3\./);
    assert.match(error.message, /server\.log ends with:\nno port$/);
    return true;
  });
});
