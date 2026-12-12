// A process that ends a run as its worker does, while another process looks at the run. Usage:
// done-holder.ts <home> <id> <waiter pid> <result>.
//
// It takes the run's lock and writes the root frame's status event `done`, as the worker's end
// does first. Then it prints "holding" and waits until process <waiter pid> waits for the lock,
// which its file <lock>.<pid>.tmp shows, or 8 seconds, before the lock would count as left behind.
// Then it writes the record done with <result>, prints "done" and lets go of the lock.

import { existsSync, writeSync } from "node:fs";
import { appendEvents } from "../../src/events.js";
import { homePaths } from "../../src/home.js";
import { runPaths, updateRecord, withRun } from "../../src/store.js";

const [home, id, waiter, result] = process.argv.slice(2);
const run = runPaths(homePaths(home!), id!);
const pause = new Int32Array(new SharedArrayBuffer(4));
// The parent reads these lines while this process waits, so they skip the stream's buffer.
const say = (line: string) => writeSync(1, `${line}\n`);

withRun(run, () => {
  appendEvents(run, [{ kind: "status", frame: "", status: "done" }]);
  say("holding");
  const end = Date.now() + 8000;
  while (!existsSync(`${run.lock}.${waiter}.tmp`) && Date.now() < end) Atomics.wait(pause, 0, 0, 20);
  updateRecord(run, (record) => {
    record.status = "done";
    record.endedAt = new Date().toISOString();
    record.result = result!;
  });
  say("done");
});
