// The worker of a run, in a process of its own that a test kills: its step's first turn opens a
// session and runs until a person steps into it (test/helpers/joined.ts sessionRunner). It prints
// READY once its modules have loaded, so the test times its own waits from there.

import { homePaths } from "../../src/runs/home.js";
import { runWorker } from "../../src/runs/worker.js";
import { sessionRunner } from "../helpers/joined.js";

const [home, runId] = process.argv.slice(2);
if (!home || !runId) throw new Error("join-worker-child takes the home folder and the run id");
// sous's own worker polls for its steps' sous commands, which keeps the process up while a person
// holds a session. This one serves no commands, so a timer does that.
const up = setInterval(() => {}, 1000);
process.stdout.write("READY\n");
await runWorker(runId, "start", { paths: homePaths(home), inner: sessionRunner(), pollMs: 20, log: () => {}, handleSignals: true }).finally(() => clearInterval(up));
