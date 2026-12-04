// A process that adds one to a run's inputs.count, many times, through updateRecord. The lock
// test starts several at once. Usage: bump.ts <home> <run id> <start at, epoch ms> <times>.

import { homePaths } from "../../src/home.js";
import { runPaths, updateRecord } from "../../src/store.js";

const [home, id, startAt, times] = process.argv.slice(2);
const run = runPaths(homePaths(home), id!);
// Each process waits for the same moment, so the updates overlap.
while (Date.now() < Number(startAt));
for (let i = 0; i < Number(times); i++) {
  updateRecord(run, (record) => {
    record.inputs.count = String(Number(record.inputs.count ?? "0") + 1);
  });
}
