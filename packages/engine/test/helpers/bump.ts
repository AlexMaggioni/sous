// A process that adds one to the count of a folder, many times, each under the folder's lock. The
// lock test starts several at once. Usage: bump.ts <dir> <start at, epoch ms> <times>.

import { locked } from "../../src/lock.js";
import { lockOf, readCount, writeCount } from "./count.js";

const [dir, startAt, times] = process.argv.slice(2);
// Each process waits for the same moment, so the changes overlap.
while (Date.now() < Number(startAt));
for (let i = 0; i < Number(times); i++) {
  locked(lockOf(dir!), "the count", () => writeCount(dir!, readCount(dir!) + 1));
}
