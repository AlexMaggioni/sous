// Runs sous stop on a run in its own process, so it waits for the claim's lock as a person's stop
// does. The lock lets the process that holds it take it again, so the test cannot stop in its own.
import { writeFileSync } from "node:fs";
import { homePaths } from "../../src/runs/home.js";
import { stopRun } from "../../src/runs/run.js";
import { PERSON } from "../../src/testing.js";

const [home, runId, started, out] = process.argv.slice(2);
if (!home || !runId || !started || !out) throw new Error("stop-child requires home, runId, started and out");
const paths = homePaths(home);
writeFileSync(started, "go");
writeFileSync(out, JSON.stringify(stopRun(paths, runId, PERSON)));
