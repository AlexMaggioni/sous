// Two sous2 resume at once on one run: one of them starts the worker and the other refuses, so the
// run has one worker, and sous2 stop ends it.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { readMessages, updateMember } from "../src/store.js";
import { alive, processes, recordOf, runOf, start, world } from "./helpers/world.js";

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
 * A process, in a group of its own, that lives through SIGTERM. As a route's command that a dead
 * worker left, it keeps each sous2 resume in its cleanup for 3 seconds, so two resumes overlap.
 */
async function stubborn(t: { after(fn: () => void): void }): Promise<number> {
  const child = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); process.stdout.write('ready\\n');"], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  t.after(() => kill(-child.pid!));
  await new Promise((ready) => child.stdout!.once("data", ready));
  child.stdout!.destroy();
  child.unref();
  return child.pid!;
}

test("two sous2 resume at once on an interrupted run start one worker, and sous2 stop ends it", async (t) => {
  const w = world(t, [
    { match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." },
    { match: "^Continue the task\\.$", hold: "never-made-2", calls: [], answer: "Working." },
  ]);
  const id = await start(w, "Port the parser.");
  t.after(() => {
    for (const pid of workers(id)) [-pid, pid].forEach(kill);
  });
  const run = runOf(w, id);
  await w.until("the first turn to read the message", () => readMessages(run)[0]?.read === true);
  const worker = recordOf(w, id).pid!;
  process.kill(worker, "SIGKILL");
  await w.until("the worker to end", () => !alive(worker), 10_000);
  const left = await stubborn(t);
  updateMember(run, recordOf(w, id).team.start, (s) => (s.commandPid = left));

  const both = await Promise.all([w.sous2("resume", id), w.sous2("resume", id)]);
  const went = both.filter((r) => r.code === 0);
  const refused = both.filter((r) => r.code !== 0);
  assert.equal(went.length, 1, `one resume goes on, not ${went.length}:\n${both.map((r) => `${r.code} ${r.stdout}${r.stderr}`).join("\n")}`);
  assert.equal(went[0]!.stdout.trim(), `Run ${id} goes on.`);
  assert.equal(refused[0]!.code, 1);
  assert.equal(refused[0]!.stderr.trim(), `sous2: Run ${id} runs already.`);

  await w.until("the member to go on", () => w.turns().some((line) => line.prompt === "Continue the task."));
  assert.deepEqual(workers(id), [recordOf(w, id).pid]);

  const stopped = await w.sous2("stop", id);
  assert.equal(stopped.stdout.trim(), `Run ${id} is stopped.`);
  await w.until("no worker of the run to live", () => workers(id).length === 0, 15_000);
});
