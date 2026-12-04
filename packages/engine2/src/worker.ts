// The worker: `sous2 _worker <run>`, started detached by `sous2 run`. It runs the loop and writes
// how the run ended. SIGTERM or SIGINT stop it: the turns stop, the programs close, and the run is
// stopped with its folder and its sessions kept. A program failure ends the run as failed, with the
// reason.

import { createHarness, type Harness } from "@sous-run/harnesses";
import { openEndpoint, type Endpoint } from "./endpoint.js";
import { readConfig, type HomePaths } from "./home.js";
import { runLoop, type Outcome } from "./loop.js";
import { runPaths, updateRecord } from "./store.js";

/** The longest the worker waits for the programs to close at the end. */
const RELEASE_MS = 10_000;

export async function runWorker(home: HomePaths, id: string): Promise<void> {
  const run = runPaths(home, id);
  const controller = new AbortController();
  let signalName = "SIGTERM";
  const stop = (name: NodeJS.Signals) => {
    signalName = name;
    controller.abort();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  updateRecord(run, (record) => {
    record.pid = process.pid;
    record.status = "running";
  });
  const harnesses = new Map<"claude" | "codex", Harness>();
  let endpoint: Endpoint | undefined;
  let outcome: Outcome;
  try {
    const config = readConfig(home);
    endpoint = await openEndpoint();
    const harness = (program: "claude" | "codex") => {
      let made = harnesses.get(program);
      if (!made) {
        const path = program === "claude" ? config.claudePath : config.codexPath;
        made = createHarness(program, path ? { path, setting: `${program}Path in ${home.config}` } : {});
        harnesses.set(program, made);
      }
      return made;
    };
    outcome = await runLoop({ run, endpoint, harness, signal: controller.signal });
  } catch (error) {
    outcome = controller.signal.aborted ? { status: "stopped" } : { status: "failed", reason: error instanceof Error ? error.message : String(error) };
  }
  await Promise.race([Promise.allSettled([...harnesses.values()].map((harness) => harness.release())), new Promise((resolve) => setTimeout(resolve, RELEASE_MS).unref())]);
  await endpoint?.close();
  updateRecord(run, (record) => {
    record.status = outcome.status;
    if (outcome.status !== "waiting") record.endedAt = new Date().toISOString();
    if (outcome.status === "done") record.result = outcome.result;
    if (outcome.status === "failed") record.reason = outcome.reason;
    if (outcome.status === "stopped") record.reason = `The worker got ${signalName}, from sous2 stop or by hand.`;
  });
}
