// A run's worker, killed as a crash would kill it.

import assert from "node:assert/strict";
import { listRecords, type HomePaths } from "@sous-run/engine";

/** Kill the run's worker and the fake programs in its process group, as a crash would, and wait
 *  until the worker has ended. */
export async function killWorker(world: { paths: HomePaths }, runId: string): Promise<void> {
  const pid = listRecords(world.paths).find((record) => record.runId === runId)?.pid;
  assert.ok(pid, "the run has a worker");
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, "SIGKILL");
    } catch {
      // The group or the process has ended already.
    }
  }
  for (let i = 0; i < 200 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(alive(pid), false, "the worker ended");
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
