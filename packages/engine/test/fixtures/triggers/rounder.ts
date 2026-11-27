// A process that runs one round, for the test of a real kill. It notes each durable file call. Once
// the round has claimed its first item and comes to the second, it prints CLAIMED and the calls so
// far, then blocks, so the test's SIGKILL lands there. A launch appends a line to a file.

import { appendFileSync, fsyncSync, linkSync, renameSync, writeSync } from "node:fs";
import type { DurableIo } from "../../../src/json-file.js";
import { homePaths } from "../../../src/runs/home.js";
import { round } from "../../../src/runs/triggers/round.js";

const [home, launches, clock] = process.argv.slice(2);
if (!home || !launches || !clock) throw new Error("rounder needs a home, a launches file and a clock");

const calls: string[] = [];
const io: DurableIo = {
  fsync: (fd) => {
    fsyncSync(fd);
    calls.push("fsync");
  },
  rename: (from, to) => {
    renameSync(from, to);
    calls.push("rename");
  },
  link: (from, to) => {
    linkSync(from, to);
    calls.push("link");
  },
};

let markers = 0;
await round(homePaths(home), {
  launch: (_paths, runId, mode) => appendFileSync(launches, `${mode} ${runId}\n`),
  tell: () => {},
  log: () => {},
  now: new Date(Number(clock)),
  io,
  cut: (point) => {
    if (point !== "marker" || ++markers < 2) return;
    // A write to the pipe itself, since process.stdout to a pipe may wait for the event loop.
    writeSync(1, `CLAIMED ${calls.join(",")}\n`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000);
  },
});
writeSync(1, "ENDED\n");
