// The worker of a run, in a process of its own that a test kills while the run waits on a
// question. Each step reports "B done". It prints READY once its modules have loaded.

import { homePaths } from "../../src/runs/home.js";
import { runWorker } from "../../src/runs/worker.js";
import { reporting } from "../helpers/runners.js";

const [home, runId] = process.argv.slice(2);
if (!home || !runId) throw new Error("ask-worker-child takes the home folder and the run id");
process.stdout.write("READY\n");
await runWorker(runId, "start", { paths: homePaths(home), inner: reporting({ run: async () => "B done" }), pollMs: 20, log: () => {}, handleSignals: true });
