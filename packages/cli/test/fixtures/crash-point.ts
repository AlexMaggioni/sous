// A worker process that kills itself at a crash point of ACCEPTANCE's crash matrix. It runs a run's
// worker on the programs config.json names, the fake programs in test/fakes. Its arguments are the
// home, the run id, the point and the target `<label>:<n>`: the worker dies at the nth time the
// engine reaches the point for the call or child with that label, and n is 1 when left out.
//
// - journal: a call settled with a result, before its journal row is written.
// - delivery: a turn whose note carried messages ended, before the row that records them is kept.
// - child-line: a start wrote the child's line, before the child launches.
// - held: no hook. The test kills the worker by its pid, while a stand-in holds a turn or while
//   the person is in a session. The target is then any word, such as "-".
//
// Just before it dies it prints `CRASH <point> <label> <n>`, and at "delivery" the ids of the
// messages, so the test knows where it died.

import { writeSync } from "node:fs";
import { homePaths } from "@sous-run/engine";
import { inProcess, onChildLine, onCrashPoint } from "@sous-run/engine/testing";

const [home, runId, point, target] = process.argv.slice(2);
if (!home || !runId || !point || !target) throw new Error("crash-point needs a home, a run id, a point and a target");
const [label, nth = "1"] = target.split(":");
const wanted = Number(nth);
let seen = 0;

/** Counts a time the engine reached the point for `at`, and dies at the wanted one. */
function reached(at: string, extra = ""): void {
  if (at !== label || ++seen !== wanted) return;
  writeSync(1, `CRASH ${point} ${label} ${wanted}${extra}\n`);
  process.kill(process.pid, "SIGKILL");
}

if (point === "child-line") onChildLine((line) => reached(line.name));
else if (point !== "held") onCrashPoint((name, detail) => name === point && reached(detail.label, detail.ids ? ` ${detail.ids.join(" ")}` : ""));
// As a worker process does, it takes the signals of sous join, pause and stop.
inProcess({ handleSignals: true }).launch(homePaths(home), runId, "start");
