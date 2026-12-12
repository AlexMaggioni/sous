// sous2 join while the worker takes longer to give the hold than one hold call waits. Node's fetch
// gives up on an answer after 300 s, so the server's hold call answers { given: false } after
// SOUS_HOLD_MS and join asks again until the hold is given. Here SOUS_HOLD_MS is 200 and the
// worker is stopped for several calls' time. Ctrl-C while join waits lets the hold go.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { COMMANDS } from "../src/main.js";
import { handoff, idOf, world } from "./helpers/world.js";

const CONTINUE = "Continue the task.";

test("join asks for the hold again while the worker has not given it, and opens the session once it is given", { timeout: 60_000 }, async (t) => {
  assert.ok(COMMANDS.includes("join"));
  const w = await world(t, [
    { match: "Fix the bug\\.$", hold: "never-made", calls: [] },
    { match: `^${CONTINUE.replace(".", "\\.")}$`, calls: [handoff("Fixed the bug.")] },
  ]);
  w.write(".sous/workflows/fix.yaml", "steps:\n  - id: fix\n    prompt: Fix the bug.\n");
  w.start({ env: { SOUS_HOLD_MS: "200" } }, "serve", "--no-open");
  await w.until("the server to write server.json", () => existsSync(join(w.home, "server.json")));
  const id = idOf(await w.sous("run", "fix", "--place", "folder"));
  await w.until(`fix.1 of ${id} to have its session`, async () => (await w.client().runs.get(id)).frame.steps[0]!.entries[0]?.sessionId !== undefined);

  // A stopped worker gives no hold, so the server's hold call answers { given: false } after 200 ms.
  const worker = (JSON.parse(readFileSync(join(w.runDir(id), "run.json"), "utf8")) as { pid: number }).pid;
  process.kill(worker, "SIGSTOP");
  // When the test fails, the person leaves a session that join opened, so its program ends too.
  t.after(() => {
    writeFileSync(join(w.dir, "left"), "");
    try {
      process.kill(worker, "SIGCONT");
    } catch {
      // The worker has ended.
    }
  });
  const holdFile = join(w.runDir(id), "hold.json");
  const hold = () => (existsSync(holdFile) ? (JSON.parse(readFileSync(holdFile, "utf8")) as { entry: string; pid: number; given?: boolean }) : undefined);
  assert.deepEqual(await w.client().runs.hold(id, { entry: "fix.1", pid: process.pid }), { given: false });
  await w.client().runs.release(id, { entry: "fix.1" });

  const joining = w.start({ env: { FAKE_PERSON: "Name it importer2.", FAKE_PERSON_WAIT: "left" } }, "join", id);
  let err = "";
  joining.stderr!.setEncoding("utf8").on("data", (chunk: string) => (err += chunk));
  const closed = new Promise<number | null>((done) => joining.on("close", done));
  await w.until("join to mark the hold", () => hold()?.pid === joining.pid);
  await new Promise((done) => setTimeout(done, 1000));
  assert.deepEqual(hold(), { entry: "fix.1", pid: joining.pid }, "the hold stays marked and is not given");
  assert.equal(existsSync(join(w.dir, "left.in")), false, "join opened the session before the hold was given");
  assert.equal(joining.exitCode, null, err);

  process.kill(worker, "SIGCONT");
  await w.until("the person to be in the session", () => existsSync(join(w.dir, "left.in")));
  assert.deepEqual(hold(), { entry: "fix.1", pid: joining.pid, given: true });
  writeFileSync(join(w.dir, "left"), "");
  assert.equal(await closed, 0, err);
  assert.equal(err, `Opening the session of fix.1. When you leave it, fix.1 goes on with "${CONTINUE}"\n`);
  assert.equal(hold(), undefined, "join let the hold go");
  assert.deepEqual(Object.values(await w.sous("wait", id)), [0, "Fixed the bug.\n", ""]);
});

test("Ctrl-C while join waits for the hold lets the hold go before join exits", { timeout: 60_000 }, async (t) => {
  const w = await world(t, [{ match: "Fix the bug\\.$", hold: "never-made", calls: [] }]);
  w.write(".sous/workflows/fix.yaml", "steps:\n  - id: fix\n    prompt: Fix the bug.\n");
  w.start({ env: { SOUS_HOLD_MS: "200" } }, "serve", "--no-open");
  await w.until("the server to write server.json", () => existsSync(join(w.home, "server.json")));
  const id = idOf(await w.sous("run", "fix", "--place", "folder"));
  await w.until(`fix.1 of ${id} to have its session`, async () => (await w.client().runs.get(id)).frame.steps[0]!.entries[0]?.sessionId !== undefined);

  // A stopped worker gives no hold, so join waits for it.
  const worker = (JSON.parse(readFileSync(join(w.runDir(id), "run.json"), "utf8")) as { pid: number }).pid;
  process.kill(worker, "SIGSTOP");
  t.after(() => {
    try {
      process.kill(worker, "SIGCONT");
    } catch {
      // The worker has ended.
    }
  });
  const holdFile = join(w.runDir(id), "hold.json");
  const hold = () => (existsSync(holdFile) ? (JSON.parse(readFileSync(holdFile, "utf8")) as { entry: string; pid: number; given?: boolean }) : undefined);
  const joining = w.start({}, "join", id);
  let err = "";
  joining.stderr!.setEncoding("utf8").on("data", (chunk: string) => (err += chunk));
  const closed = new Promise<number | null>((done) => joining.on("close", done));
  await w.until("join to mark the hold", () => hold()?.pid === joining.pid);

  joining.kill("SIGINT");
  assert.equal(await closed, 130, err);
  assert.equal(hold(), undefined, "join let the hold go");
  assert.equal(err, "");
});
