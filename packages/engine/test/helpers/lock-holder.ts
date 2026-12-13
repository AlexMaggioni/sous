// A process that adds one to the count of a folder once under its lock, or holds the lock, for the
// lock tests. Usage: lock-holder.ts <dir> stall|hold|until [file].
//
// - stall: the first file this process writes whose name starts with the lock's stalls for 1.5
//   seconds once the file exists, before its text is in. It prints "stalled" then. Its change adds
//   one to the count.
// - hold: it prints "holding" inside its change and waits there for a minute.
// - until: it takes the lock, prints "holding", and lets go once `file` exists, or after 8
//   seconds, before the lock would count as left behind. It changes nothing.

import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { locked } from "../../src/lock.js";
import { lockOf, readCount, writeCount } from "./count.js";

const [dir, mode, file] = process.argv.slice(2);
const lock = lockOf(dir!);
const pause = new Int32Array(new SharedArrayBuffer(4));
// The parent reads these lines while this process waits, so they skip the stream's buffer.
const say = (line: string) => fs.writeSync(1, `${line}\n`);

if (mode === "stall") {
  const write = fs.writeFileSync;
  let stalled = false;
  const slow = (file: fs.PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, options?: fs.WriteFileOptions) => {
    if (stalled || typeof file !== "string" || !file.startsWith(lock)) return write(file, data, options);
    stalled = true;
    const flag = typeof options === "object" && options?.flag !== undefined ? options.flag : "w";
    const fd = fs.openSync(file, flag);
    say("stalled");
    Atomics.wait(pause, 0, 0, 1500);
    fs.writeSync(fd, typeof data === "string" ? Buffer.from(data) : Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    fs.closeSync(fd);
  };
  // The named imports of node:fs in lock.ts follow its exports once they are synced.
  Object.assign(fs, { writeFileSync: slow });
  syncBuiltinESMExports();
}

if (mode === "until") {
  locked(lock, "the count", () => {
    say("holding");
    const end = Date.now() + 8000;
    while (!fs.existsSync(file!) && Date.now() < end) Atomics.wait(pause, 0, 0, 20);
  });
  process.exit(0);
}

locked(lock, "the count", () => {
  if (mode === "hold") {
    say("holding");
    Atomics.wait(pause, 0, 0, 60_000);
  }
  writeCount(dir!, readCount(dir!) + 1);
});
