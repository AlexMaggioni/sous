// The worker process's entry: `node worker-entry.js <run id>`, which startWorker in dispatch.ts
// starts detached. SOUS_HOME names the home the run is in.

import { homePaths, pinHome } from "./home.js";
import { runWorker } from "./worker.js";

pinHome();
await runWorker(homePaths(), process.argv[2]!);
