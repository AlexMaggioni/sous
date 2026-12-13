// A process that stands in for sous stop while another process waits for a run's lock. Usage:
// stop-holder.ts <home> <id> <waiter pid>.
//
// It takes the run's lock and prints "holding". Once process <waiter pid> waits for the lock, which
// its file <lock>.<pid>.tmp shows, or after 8 seconds, before the lock would count as left behind,
// it writes the run stopped as sous stop does on a run whose worker ended. Then it prints "stopped"
// and lets go of the lock.

import { existsSync, writeSync } from "node:fs";
import { appendEvents } from "../../src/events.js";
import { homePaths } from "../../src/home.js";
import { runPaths, updateRecord, withRun } from "../../src/store.js";

const [home, id, waiter] = process.argv.slice(2);
const run = runPaths(homePaths(home!), id!);
const pause = new Int32Array(new SharedArrayBuffer(4));
// The parent reads these lines while this process waits, so they skip the stream's buffer.
const say = (line: string) => writeSync(1, `${line}\n`);

withRun(run, () => {
  say("holding");
  const end = Date.now() + 8000;
  while (!existsSync(`${run.lock}.${waiter}.tmp`) && Date.now() < end) Atomics.wait(pause, 0, 0, 20);
  const reason = "Stopped after its worker had ended. sous stop ended the programs it left.";
  appendEvents(run, [{ kind: "status", frame: "", status: "stopped", reason }]);
  updateRecord(run, (record) => {
    record.status = "stopped";
    record.endedAt = new Date().toISOString();
    record.reason = reason;
    delete record.limit;
  });
  say("stopped");
});
