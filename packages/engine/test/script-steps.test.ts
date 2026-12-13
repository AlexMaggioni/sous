// Script steps on the fakes with a real worker process (design 5.2, 6.2, 6.4 and 6.8): exit 0 takes
// the step's exit, another code takes on_fail, a failure with no on_fail blocks the run until a
// resume runs the script again, the next step's note, what the script reads, a stop while it runs,
// and a tell while it runs.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { resumeRun, stopRun, tellRun } from "../src/control.js";
import { entryDir, readEntry } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/dispatch.js";
import { agent, exit, plan, script } from "./helpers/plan.js";
import { git, handoff, world, type World } from "./helpers/world.js";

/** Writes these files into the project and commits them. */
function commit(w: World, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(w.projectDir, path)), { recursive: true });
    writeFileSync(join(w.projectDir, path), text);
    git(w.projectDir, "add", "-f", path);
  }
  git(w.projectDir, "commit", "--quiet", "-m", "Add scripts");
}

/** The lines of an entry's scripts.jsonl. */
function scriptLines(w: World, id: string, entry: string): Array<Record<string, unknown>> {
  const file = join(entryDir(w.run(id), entry), "scripts.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The entered events of a run, as [entry, from, exit]. */
const entered = (w: World, id: string) => readEvents(w.run(id)).flatMap((event) => (event.kind === "entered" ? [[event.entry, event.from, event.exit]] : []));

test("a script step that exits 0 takes its exit, reads the message it received on stdin, and the next step's note holds its code and output", async (t) => {
  const w = world(t, [
    { match: "Write the draft", calls: [handoff("The draft is in draft.md.")] },
    { match: "Review the draft", calls: [handoff("The draft reads well.")] },
  ]);
  commit(w, { "check.sh": 'cat > "$SOUS_OUT/stdin.txt"\nprintf "%s" "$SOUS_ENTRY" > entry.txt\necho "14 pass"\necho "no warnings" >&2\n' });
  const p = plan("w", [
    agent("draft", "Write the draft.", { exits: [exit("check")] }),
    script("check", { script: "check.sh", args: [] }, { exits: [exit("review")] }),
    agent("review", "Review the draft."),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "The draft reads well.");

  const folder = w.record(id).folder;
  // At the script's exit sous moves the files of its output folder into the entry's out folder (7.2).
  const stdin = join(entryDir(w.run(id), "check.1"), "out", "stdin.txt");
  assert.equal(readFileSync(stdin, "utf8"), "The draft is in draft.md.");
  assert.equal(readFileSync(join(folder, "entry.txt"), "utf8"), "check.1");
  const note = [
    "You are in the step review of the workflow w. This is entry 1.",
    "",
    "The script step check exited with code 0. Its output:",
    "",
    "14 pass",
    "no warnings",
    "",
    "Files you can read:",
    `- check/stdin.txt: ${stdin}`,
    "",
    "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
    "",
    "The task of this step follows.",
  ].join("\n");
  // The Claude adapter ends a note with a blank line, since the model gets its texts with nothing between them.
  assert.deepEqual(w.turns()[1]!.texts, [`${note}\n\n`, "Review the draft."]);

  assert.deepEqual(entered(w, id), [
    ["draft.1", undefined, undefined],
    ["check.1", "draft.1", "check"],
    ["review.1", "check.1", "review"],
  ]);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "script" ? [[event.entry, event.phase, event.command, event.code]] : [])),
    [["check.1", "step", "check.sh", 0]],
  );
  assert.deepEqual(
    scriptLines(w, id, "check.1").map((line) => [line.phase, line.command, line.code, line.output]),
    [["step", "check.sh", 0, "14 pass\nno warnings"]],
  );
  assert.equal(readFileSync(join(entryDir(w.run(id), "check.1"), "message.md"), "utf8"), "14 pass\nno warnings");
  const file = readEntry(w.run(id), "check.1")!;
  assert.deepEqual([file.kind, file.exit, file.to, typeof file.endedAt], ["script", "review", "review", "string"]);
});

test("a script step that exits with another code takes on_fail, and the step there gets the code and the output", async (t) => {
  const w = world(t, [{ match: "Fix the tests", calls: [{ tool: "Write", args: { file_path: "fixed.txt", content: "fixed\n" } }, handoff("Fixed test 3.")] }]);
  const p = plan("w", [
    script("check", { run: "if [ -f fixed.txt ]; then echo ok; else echo 'test 3 failed'; exit 3; fi" }, { onFail: "fix" }),
    agent("fix", "Fix the tests.", { exits: [exit("check")] }),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "ok", "the result is the last step's message, a script step's output");

  const note = [
    "You are in the step fix of the workflow w. This is entry 1.",
    "",
    "The script step check exited with code 3. Its output:",
    "",
    "test 3 failed",
    "",
    "When the work of this step is done, call the tool handoff with your message. It goes to the step check.",
    "",
    "The task of this step follows.",
  ].join("\n");
  // The Claude adapter ends a note with a blank line, since the model gets its texts with nothing between them.
  assert.deepEqual(w.turns()[0]!.texts, [`${note}\n\n`, "Fix the tests."]);
  assert.deepEqual(entered(w, id), [
    ["check.1", undefined, undefined],
    ["fix.1", "check.1", "on_fail"],
    ["check.2", "fix.1", "check"],
  ]);
  assert.deepEqual(
    scriptLines(w, id, "check.1").map((line) => [line.code, line.output]),
    [[3, "test 3 failed"]],
  );
  assert.deepEqual(readEntry(w.run(id), "check.1")!.to, "fix");
  assert.equal(readEntry(w.run(id), "check.1")!.exit, "on_fail", "the failed step took the exit named on_fail");
});

test("a script step that fails with no on_fail blocks the run, and a resume runs it again in the same entry", async (t) => {
  const w = world(t);
  const p = plan("w", [script("check", { run: "if [ -f go.txt ]; then echo passed; else echo 'not yet'; exit 3; fi" })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "blocked");
  const reason = "The script step check exited with code 3 and has no on_fail. sous resume runs it again.";
  assert.equal(w.record(id).reason, reason);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "blocked" ? [[event.entry, event.reason]] : [])),
    [["check.1", reason]],
  );

  writeFileSync(join(w.record(id).folder, "go.txt"), "");
  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "passed");
  assert.deepEqual(entered(w, id), [["check.1", undefined, undefined]]);
  assert.deepEqual(
    scriptLines(w, id, "check.1").map((line) => [line.code, line.output]),
    [
      [3, "not yet"],
      [0, "passed"],
    ],
  );
});

test("a stop during a script step neither passes nor fails it, and a resume runs it again", async (t) => {
  const w = world(t);
  const p = plan("w", [script("slow", { run: "echo $$ >> pids.txt; if [ -f go.txt ]; then echo passed; else sleep 30; fi" })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  const pids = join(w.record(id).folder, "pids.txt");
  await w.until("the script to start", () => existsSync(pids));
  assert.equal((await stopRun(w.home, id)).status, "stopped");
  assert.deepEqual(scriptLines(w, id, "slow.1"), []);
  assert.deepEqual(
    readEvents(w.run(id)).filter((event) => event.kind === "script" || event.kind === "blocked"),
    [],
  );

  writeFileSync(join(w.record(id).folder, "go.txt"), "");
  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "passed");
  assert.equal(readFileSync(pids, "utf8").trim().split("\n").length, 2, "the cut script ran again");
  assert.deepEqual(
    scriptLines(w, id, "slow.1").map((line) => [line.code, line.output]),
    [[0, "passed"]],
  );
});

test("a tell to a script step that runs is refused with what the run is doing, since no agent reads it", async (t) => {
  const w = world(t);
  const p = plan("w", [script("slow", { run: "touch started.txt; sleep 30" })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  await w.until("the script to start", () => existsSync(join(w.record(id).folder, "started.txt")));

  const doing = `Run ${id} is running, with slow.1 running its script.`;
  assert.throws(() => tellRun(w.home, id, { text: "Hurry up." }), { message: `No step of run ${id} is at work or asking, so no step reads a message. ${doing}` });
  assert.throws(() => tellRun(w.home, id, { entry: "slow", text: "Hurry up." }), { message: `slow is not at work or asking, so it reads no message. ${doing}` });
  assert.deepEqual(
    readEvents(w.run(id)).filter((event) => event.kind === "tell"),
    [],
  );
  assert.equal((await stopRun(w.home, id)).status, "stopped");
});
