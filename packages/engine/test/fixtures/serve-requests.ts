// Serves one run's requests in a process of its own until SIGTERM, so a test can tell a worker
// that hangs from one that answers. Each command it runs prints its words and exits 0.
import { createHash } from "node:crypto";
import { homePaths } from "../../src/runs/home.js";
import { serveRequests } from "../../src/runs/requests.js";

const [home, runId, token] = process.argv.slice(2);
if (!home || !runId || !token) throw new Error("serve-requests requires home, runId and token");
const served = serveRequests(homePaths(home), runId, {
  tokens: new Map([[createHash("sha256").update(token).digest("hex"), token]]),
  isStopping: () => false,
  runCli: async (call) => ({ stdout: JSON.stringify(call.argv), stderr: "", exit: 0 }),
  env: {},
  pollMs: 20,
});
process.on("SIGTERM", () => {
  void Promise.resolve(served.close()).then(() => process.exit(0));
});
