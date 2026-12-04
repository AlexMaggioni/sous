// sous2 stop and sous2 resume at the same moment, and a worker that cannot start. The run's record
// and its worker processes must agree: a stopped run has no worker. Of a stop and a resume at once,
// the stop ends last, so the run ends stopped: a resume that went first is stopped, and one that
// finds the run changed meanwhile goes away.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readMessages } from "../src/store.js";
import { alive, processes, recordOf, runOf, start, world, type World } from "./helpers/world.js";

const HOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "helpers/lock-holder.ts");
const TSX = import.meta.resolve("tsx");

/** The ids of the live processes that run the worker of run `id`. */
const workers = (id: string) => processes((command) => command.includes(`_worker ${id}`));

function kill(target: number): void {
  try {
    process.kill(target, "SIGKILL");
  } catch {
    // It has ended.
  }
}

/**
 * Takes the run's lock in a process of its own and gives a function that lets go of it. Each
 * process that waits for the lock meanwhile has its lock.<pid>.tmp file in the run's folder.
 */
async function holdLock(t: { after(fn: () => void): void }, w: World, id: string): Promise<() => void> {
  const release = join(w.dir, `release-${id}`);
  const child = spawn(process.execPath, ["--import", TSX, HOLDER, w.home, id, "until", release], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill("SIGKILL"));
  let out = "";
  await new Promise<void>((ready, failed) => {
    child.stdout!.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      if (out.includes("holding\n")) ready();
    });
    child.on("close", (code) => failed(new Error(`The lock holder ended with code ${code} before it took the lock.`)));
  });
  return () => writeFileSync(release, "");
}

for (const round of [1, 2, 3, 4]) {
  test(`sous2 stop and sous2 resume at once on an interrupted run agree, round ${round}`, async (t) => {
    const w = world(t, [
      { match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." },
      { match: "^Continue the task\\.$", hold: "never-made-2", calls: [], answer: "Working." },
    ]);
    const id = await start(w, "Port the parser.");
    t.after(() => {
      for (const pid of workers(id)) [-pid, pid].forEach(kill);
    });
    await w.until("the program to read the brief", () => readMessages(runOf(w, id))[0]?.read === true);
    const worker = recordOf(w, id).pid!;
    process.kill(worker, "SIGKILL");
    await w.until("the worker to end", () => !alive(worker), 10_000);

    // Both commands read the run as interrupted before either changes it: each waits for the
    // lock the test holds, and the test lets go only once both wait.
    const letGo = await holdLock(t, w, id);
    const both = Promise.all([w.sous2("resume", id), w.sous2("stop", id)]);
    const waiters = () => readdirSync(runOf(w, id).dir).filter((name) => /^lock\.\d+\.tmp$/.test(name)).length;
    await w.until("sous2 resume and sous2 stop to wait for the run's lock", () => waiters() === 2, 7_000);
    letGo();
    const [resumed, stopped] = await both;
    const said = `resume: ${resumed.code} ${resumed.stdout}${resumed.stderr}\nstop: ${stopped.code} ${stopped.stdout}${stopped.stderr}`;
    assert.equal(stopped.code, 0, said);
    assert.equal(stopped.stdout.trim(), `Run ${id} is stopped.`, said);
    await w.until(`no worker of the run to live\n${said}`, () => workers(id).length === 0, 20_000);
    // A moment later the run is still stopped: no worker went on under the stop.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(recordOf(w, id).status, "stopped", said);
    assert.deepEqual(workers(id), [], said);
    if (resumed.code !== 0) assert.match(resumed.stderr, new RegExp(`Run ${id} .*meanwhile`), said);
  });
}

test("a worker that cannot start leaves the run failed with the reason, not running forever", async (t) => {
  const w = world(t, [{ match: "^Pick the date format\\.$", calls: [{ tool: "handoff", args: { to: "person", message: "ISO or US?" } }], answer: "Asked." }]);
  const id = await start(w, "Pick the date format.");
  const waited = await w.sous2("wait", id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  // The worker starts in the project folder, so with the folder gone it cannot start.
  rmSync(w.projectDir, { recursive: true, force: true });

  const told = await w.sous2With({ cwd: w.dir }, "tell", id, "Use ISO.");
  assert.equal(told.code, 1, told.stdout + told.stderr);
  assert.match(told.stderr, /worker/);
  const shown = await w.sous2With({ cwd: w.dir }, "status", id, "--json");
  const status = JSON.parse(shown.stdout) as { status: string; reason?: string };
  assert.equal(status.status, "failed");
  assert.match(status.reason ?? "", new RegExp(`worker.*${w.projectDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
});
