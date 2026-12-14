// The artifacts in the views and how one is read (design 7.3 and 17.4): an entry's files, the run's,
// those shown with an approval, the read of one file that never leaves its entry's out folder or
// the runs folder, the artifacts of a workflow step's entry and a parallel step's entry, which the
// nested frames' last entries saved, and the inputs a branch's first step reads.

import assert from "node:assert/strict";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { entryArtifactViews, filesToRead, readArtifact, runArtifacts } from "../src/artifacts.js";
import { createEntry, entryDir, readEntry, recordEndedWith, type EntryFile } from "../src/entries.js";
import { homePaths } from "../src/home.js";
import type { Plan } from "../src/plan.js";
import { startRun } from "../src/dispatch.js";
import { runPaths, type RunPaths } from "../src/store.js";
import { runView } from "../src/views.js";
import { folder, write } from "./helpers/files.js";
import { agent, approval, exit, plan } from "./helpers/plan.js";
import { handoff, save, world } from "./helpers/world.js";

const PLAN = "1. Add the test.\n";

test("the entry, the run and the approval that reads it show a saved file, and a read of it stays in the entry's out folder", async (t) => {
  const w = world(t, [{ match: "Write the plan", calls: [save("plan.1", "plan.md", PLAN), handoff("The plan is saved.")] }]);
  const p = plan("ticket", [
    agent("plan", "Write the plan.", { exits: [exit("approve")], outputs: [{ file: "plan.md" }] }),
    approval("approve", "Read the plan.", [exit("ship", "done")], ["plan/plan.md"]),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir, handsOff: true });
  assert.equal(await w.settled(id), "waiting");

  const view = runView(w.home, id);
  const at = view.artifacts[0]?.at ?? "";
  assert.match(at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  const artifact = { entry: "plan.1", file: "plan.md", path: join(w.run(id).dir, "steps", "plan", "1", "out", "plan.md"), bytes: Buffer.byteLength(PLAN), at };
  assert.deepEqual(view.artifacts, [artifact]);
  assert.deepEqual(runArtifacts(w.home, id), [artifact]);
  assert.deepEqual(view.frame.steps[0]!.entries[0]!.artifacts, [artifact]);
  assert.deepEqual(view.frame.steps[1]!.entries[0]!.artifacts, []);
  assert.deepEqual(view.waits, [{ kind: "approval", entry: "approve.1", text: "Read the plan.", since: readEntry(w.run(id), "approve.1")!.startedAt, exits: [{ name: "ship", to: "done", taken: 0 }], artifacts: [artifact] }]);

  const read = readArtifact(w.home, id, { entry: "plan.1", file: "plan.md" });
  assert.deepEqual([read.path, read.data.toString("utf8")], [artifact.path, PLAN]);
  const entryJson = join(entryDir(w.run(id), "plan.1"), "entry.json");
  assert.throws(() => readArtifact(w.home, id, { entry: "plan.1", file: "../entry.json" }), { message: `The entry plan.1 of run ${id} saved no file ../entry.json.` });
  assert.throws(() => readArtifact(w.home, id, { entry: "plan.1", file: entryJson }), { message: `The entry plan.1 of run ${id} saved no file ${entryJson}.` });
  assert.throws(() => readArtifact(w.home, id, { entry: "plan.1", file: "out/../../entry.json" }), { message: `The entry plan.1 of run ${id} saved no file out/../../entry.json.` });
  assert.throws(() => readArtifact(w.home, id, { entry: "../../plan.1", file: "plan.md" }), { message: `Run ${id} has no entry ../../plan.1.` });
  assert.throws(() => readArtifact(w.home, id, { entry: "plan.1", file: "missing.md" }), { message: `The entry plan.1 of run ${id} saved no file missing.md.` });
  assert.throws(() => readArtifact(w.home, "20990101-000000-0000", { entry: "plan.1", file: "plan.md" }), { message: "There is no run 20990101-000000-0000." });

  // A run's folder outside runs/, which a run id with .. would reach.
  cpSync(w.run(id).dir, join(w.home.runs, "..", "x"), { recursive: true });
  assert.throws(() => runArtifacts(w.home, "../x"), { message: "There is no run ../x." });
  assert.throws(() => readArtifact(w.home, "../x", { entry: "plan.1", file: "plan.md" }), { message: "There is no run ../x." });
  assert.throws(() => runView(w.home, "../x"), { message: "There is no run ../x." });
  assert.throws(() => runPaths(w.home, "../x"), { message: "There is no run ../x." });
});

/** Makes the folder of an entry, with these files in its out folder. */
function entryWith(run: RunPaths, path: string, kind: EntryFile["kind"], files: Record<string, string> = {}, from?: string): void {
  createEntry(run, path, { kind, startedAt: "2026-12-11T10:00:00.000Z", turns: 0, ...(from ? { from } : {}) });
  write(join(entryDir(run, path), "out"), files);
}

test("a workflow step's entry has its nested frame's last files, a parallel step's entry each branch's as <branch>/<file>, and a nested step reads the inputs of the frame above", (t) => {
  const run = runPaths(homePaths(folder(t)), "20261211-100000-abcd");
  const p: Plan = plan("ticket", [
    agent("plan", "Write the plan.", { exits: [exit("wrap-up")], outputs: [{ file: "plan.md", description: "The plan." }] }),
    { kind: "workflow", id: "wrap-up", exits: [exit("review")], inputs: ["plan/plan.md"], plan: plan("wrap", [agent("summary", "Sum it up.", { outputs: [{ file: "summary.md", description: "The summary." }] })]) },
    {
      kind: "parallel",
      id: "review",
      exits: [exit("final")],
      inputs: [],
      branches: [{ id: "tests", plan: plan("tests", [agent("tests", "Review the tests.", { inputs: ["plan/plan.md"], outputs: [{ file: "findings.md", description: "Each missing test." }] })]) }],
    },
    agent("final", "Decide.", { inputs: ["wrap-up/summary.md", "plan/plan.md", "review/tests/findings.md"] }),
  ]);
  entryWith(run, "plan.1", "agent", { "plan.md": PLAN });
  entryWith(run, "wrap-up.1", "workflow", {}, "plan.1");
  entryWith(run, "wrap-up.1/summary.1", "agent", { "summary.md": "All done.\n" });
  recordEndedWith(run, "wrap-up.1", ["wrap-up.1/summary.1"]);
  entryWith(run, "review.1", "parallel", {}, "wrap-up.1");
  entryWith(run, "review.1/tests/tests.1", "agent", { "findings.md": "None.\n" });
  recordEndedWith(run, "review.1", ["review.1/tests/tests.1"]);
  entryWith(run, "final.1", "agent", {}, "review.1");
  const out = (entry: string, file: string) => join(entryDir(run, entry), "out", file);

  assert.deepEqual(
    entryArtifactViews(run, "wrap-up.1").map((one) => [one.entry, one.file, one.path, one.bytes]),
    [["wrap-up.1/summary.1", "summary.md", out("wrap-up.1/summary.1", "summary.md"), 10]],
  );
  assert.deepEqual(
    entryArtifactViews(run, "review.1").map((one) => [one.entry, one.file, one.path, one.bytes]),
    [["review.1/tests/tests.1", "findings.md", out("review.1/tests/tests.1", "findings.md"), 6]],
  );
  // A note names a parallel step's artifact as <step>/<branch>/<file>, and a workflow step's as <step>/<file>.
  assert.deepEqual(filesToRead(run, p, "final.1"), [
    { name: "review/tests/findings.md", path: out("review.1/tests/tests.1", "findings.md"), description: "Each missing test." },
    { name: "wrap-up/summary.md", path: out("wrap-up.1/summary.1", "summary.md"), description: "The summary." },
    { name: "plan/plan.md", path: out("plan.1", "plan.md"), description: "The plan." },
  ]);
  assert.deepEqual(filesToRead(run, p, "wrap-up.1/summary.1"), [{ name: "plan/plan.md", path: out("plan.1", "plan.md"), description: "The plan." }]);
  // A branch's first step gets what the parallel step received (8.2), so it also reads the files the step that sent to the parallel step saved.
  assert.deepEqual(filesToRead(run, p, "review.1/tests/tests.1"), [
    { name: "wrap-up/summary.md", path: out("wrap-up.1/summary.1", "summary.md"), description: "The summary." },
    { name: "plan/plan.md", path: out("plan.1", "plan.md"), description: "The plan." },
  ]);
});

test("the first step of a branch reads its own inputs, then those of the parallel step", (t) => {
  const run = runPaths(homePaths(folder(t)), "20261211-100000-abcd");
  const p: Plan = plan("ticket", [
    agent("plan", "Write the plan.", { exits: [exit("triage")], outputs: [{ file: "plan.md", description: "The plan." }, { file: "risks.md", description: "The risks." }] }),
    // The step that sends to the parallel step saves neither file, so only the inputs name them, in their order (decision 68).
    agent("triage", "Triage the plan.", { exits: [exit("review")] }),
    {
      kind: "parallel",
      id: "review",
      exits: [exit("done")],
      inputs: ["plan/risks.md"],
      branches: [{ id: "tests", plan: plan("tests", [agent("tests", "Review the tests.", { inputs: ["plan/plan.md"] })]) }],
    },
  ]);
  entryWith(run, "plan.1", "agent", { "plan.md": PLAN, "risks.md": "None.\n" });
  entryWith(run, "triage.1", "agent", {}, "plan.1");
  entryWith(run, "review.1", "parallel", {}, "triage.1");
  entryWith(run, "review.1/tests/tests.1", "agent");
  const out = (file: string) => join(entryDir(run, "plan.1"), "out", file);

  assert.deepEqual(filesToRead(run, p, "review.1/tests/tests.1"), [
    { name: "plan/plan.md", path: out("plan.md"), description: "The plan." },
    { name: "plan/risks.md", path: out("risks.md"), description: "The risks." },
  ]);
});

test("the first step of a branch reads the files the step that sent to the parallel step saved, then its own inputs, then those of the parallel step", (t) => {
  const run = runPaths(homePaths(folder(t)), "20261211-100000-abcd");
  const p: Plan = plan("ticket", [
    agent("plan", "Write the plan.", { exits: [exit("triage")], outputs: [{ file: "plan.md", description: "The plan." }, { file: "risks.md", description: "The risks." }] }),
    agent("triage", "Triage the plan.", { exits: [exit("review")], outputs: [{ file: "notes.md", description: "The triage notes." }] }),
    {
      kind: "parallel",
      id: "review",
      exits: [exit("done")],
      inputs: ["plan/risks.md"],
      branches: [{ id: "tests", plan: plan("tests", [agent("tests", "Review the tests.", { inputs: ["plan/plan.md"] })]) }],
    },
  ]);
  entryWith(run, "plan.1", "agent", { "plan.md": PLAN, "risks.md": "None.\n" });
  entryWith(run, "triage.1", "agent", { "notes.md": "Small change.\n" }, "plan.1");
  entryWith(run, "review.1", "parallel", {}, "triage.1");
  entryWith(run, "review.1/tests/tests.1", "agent");
  const out = (entry: string, file: string) => join(entryDir(run, entry), "out", file);

  // Decision 121: the sender's files first, then the branch's inputs, then the parallel step's.
  assert.deepEqual(filesToRead(run, p, "review.1/tests/tests.1"), [
    { name: "triage/notes.md", path: out("triage.1", "notes.md"), description: "The triage notes." },
    { name: "plan/plan.md", path: out("plan.1", "plan.md"), description: "The plan." },
    { name: "plan/risks.md", path: out("plan.1", "risks.md"), description: "The risks." },
  ]);
});
