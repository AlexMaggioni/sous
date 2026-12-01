// Serves one run's requests in a process of its own until SIGTERM, so a test can tell a worker
// that hangs from one that answers. Each command it runs prints its words and exits 0. With a
// fourth argument "close", SIGTERM only closes the requests, and the file named by the fifth is
// written once nothing keeps the event loop alive. Node's teardown after that may still close the
// FSEvents watch, which blocks for seconds on a busy Mac, so the file is written on beforeExit,
// which comes before it.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { homePaths } from "../../src/runs/home.js";
import { serveRequests } from "../../src/runs/requests.js";

const [home, runId, token, mode, loopEmpty] = process.argv.slice(2);
if (!home || !runId || !token) throw new Error("serve-requests requires home, runId and token");
const served = serveRequests(homePaths(home), runId, {
  tokens: new Map([[createHash("sha256").update(token).digest("hex"), token]]),
  isStopping: () => false,
  runCli: async (call) => ({ stdout: JSON.stringify(call.argv), stderr: "", exit: 0 }),
  env: {},
  pollMs: 20,
});
if (mode === "close" && loopEmpty) process.once("beforeExit", () => writeFileSync(loopEmpty, ""));
process.on("SIGTERM", () => {
  void Promise.resolve(served.close()).then(() => (mode === "close" ? undefined : process.exit(0)));
});
