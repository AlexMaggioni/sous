// A worker process that dies between a child's line and its launch (ACCEPTANCE's crash matrix). It
// runs a run's worker on the programs config.json names, the fake programs in test/fakes. Once a
// start has written a child's line, it prints LINE_WRITTEN and the child's name, and kills itself
// before the child launches.

import { writeSync } from "node:fs";
import { homePaths } from "@sous-run/engine";
import { inProcess, onChildLine } from "@sous-run/engine/testing";

const [home, runId] = process.argv.slice(2);
if (!home || !runId) throw new Error("child-line-crash needs a home and a run id");

onChildLine((line) => {
  writeSync(1, `LINE_WRITTEN ${line.name}\n`);
  process.kill(process.pid, "SIGKILL");
});
inProcess({}).launch(homePaths(home), runId, "start");
