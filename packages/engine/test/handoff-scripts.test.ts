// Handoff scripts on the fakes with a real worker process (design 5.2, 5.3 and 6.4): a script that
// fails refuses the handoff in the same turn, the copy sous saved runs and not the working folder's
// file, a script the last commit lacks, what a script gets, the forms of a script, and a stop or a
// kill while a script runs. The worker records each script's process under the run's lock before
// the script may start, so a stop can end it once the worker is gone.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { resumeRun, stopRun } from "../src/control.js";
import { entryDir, readTranscript } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import { alive } from "../src/lock.js";
import type { Script } from "../src/plan.js";
import { startRun } from "../src/dispatch.js";
import { shownStatus } from "../src/runs.js";
import { agent, plan } from "./helpers/plan.js";
import { git, handoff, promptOf, release, repliesOf, world, type FakeLine, type World } from "./helpers/world.js";

const HELPERS = resolve(dirname(fileURLToPath(import.meta.url)), "helpers");
const TSX = import.meta.resolve("tsx");

const TESTS = ".sous/scripts/tests.sh";
const FAILING = '#!/bin/bash\nif [ -f fixed.txt ]; then echo "14 pass"; else echo "1 failing: fixed.txt is missing"; exit 1; fi\n';
/** The reply of check 8 when the handoff script `script`, named with its args, fails as FAILING does. */
const refused = (script: string) => `The handoff did not go through. The handoff script ${script} failed with exit code 1. Its output:\n\n1 failing: fixed.txt is missing\n\nFix the cause and call handoff again.`;
const REFUSED = refused(TESTS);
const COPY = "sous runs its own copy of .sous/scripts/tests.sh, saved when the run started. Changes to that file do not change what runs.";
const LAST = "Handed off. This was the last step, so the run ends with your message as its result. End your turn now.";

/** Writes these files into the project and commits them, also those under .sous, which the world's git ignores. */
function commit(w: World, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(w.projectDir, path)), { recursive: true });
    writeFileSync(join(w.projectDir, path), text);
    git(w.projectDir, "add", "-f", path);
  }
  git(w.projectDir, "commit", "--quiet", "-m", "Add scripts");
}

/** A plan of one step, build, with these handoff scripts. */
const build = (scripts: Script[]) => plan("build", [agent("build", "Build the parser.", { handoff: scripts })]);

/** The lines of an entry's scripts.jsonl. */
function scriptLines(w: World, id: string, entry: string): Array<Record<string, unknown>> {
  const file = join(entryDir(w.run(id), entry), "scripts.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The handoff replies of a turn, each [accepted, text]. */
const handoffReplies = (line: FakeLine) => repliesOf(line.calls?.filter((call) => call.tool === "handoff"));

/** The process ids whose command line `match` takes. */
function processes(match: (command: string) => boolean): number[] {
  const listed = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" });
  return listed.split("\n").flatMap((line) => {
    const found = /^\s*(\d+)\s+(.*)$/.exec(line);
    return found && match(found[2]!) ? [Number(found[1])] : [];
  });
}

test("a handoff script that fails refuses the handoff with its output, the turn goes on, and a second call passes once the agent fixed the cause", async (t) => {
  const w = world(t, [
    {
      match: "Build the parser",
      calls: [handoff("Ready."), { tool: "Write", args: { file_path: "fixed.txt", content: "fixed\n" } }, handoff("Ready, with fixed.txt.")],
    },
  ]);
  commit(w, { [TESTS]: FAILING });
  const { id } = startRun(w.home, build([{ script: TESTS, args: [] }]), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Ready, with fixed.txt.");

  const turns = w.turns();
  assert.equal(turns.length, 1, "the refusal came back in the same turn");
  assert.deepEqual(handoffReplies(turns[0]!), [
    [false, REFUSED],
    [true, LAST],
  ]);
  assert.ok(
    turns[0]!.prompt!.includes(
      "It ends the run, as its result.\nWhen you call handoff, sous runs .sous/scripts/tests.sh first. If it fails, you get its output and go on in this turn.\n\nThe task of this step follows.",
    ),
    turns[0]!.prompt,
  );

  const lines = scriptLines(w, id, "build.1");
  assert.deepEqual(
    lines.map((line) => [line.phase, line.command, line.code, line.output, line.changed]),
    [
      ["handoff", TESTS, 1, "1 failing: fixed.txt is missing", undefined],
      ["handoff", TESTS, 0, "14 pass", undefined],
    ],
  );
  for (const line of lines) {
    assert.equal(typeof line.ms, "number");
    assert.equal(typeof line.at, "string");
  }
  const events = readEvents(w.run(id));
  assert.deepEqual(
    events.flatMap((event) => (event.kind === "script" ? [[event.entry, event.phase, event.command, event.code]] : [])),
    [
      ["build.1", "handoff", TESTS, 1],
      ["build.1", "handoff", TESTS, 0],
    ],
  );
  assert.deepEqual(
    events.flatMap((event) => (event.kind === "refused" ? [[event.entry, event.why]] : [])),
    [["build.1", "script"]],
  );
});

test("an agent that overwrites its handoff script in its folder still runs sous's copy, and the reply names the script with its args and the copy by its file", async (t) => {
  const w = world(t, [
    {
      match: "Build the parser",
      calls: [{ tool: "Write", args: { file_path: TESTS, content: "exit 0\n" } }, handoff("Ready."), { tool: "Write", args: { file_path: "fixed.txt", content: "fixed\n" } }, handoff("Ready, with fixed.txt.")],
    },
  ]);
  commit(w, { [TESTS]: FAILING });
  const { id } = startRun(w.home, build([{ script: TESTS, args: ["--strict"] }]), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  assert.equal(readFileSync(join(w.record(id).folder, TESTS), "utf8"), "exit 0\n", "the agent did overwrite the file");
  assert.deepEqual(handoffReplies(w.turns()[0]!), [
    [false, `${refused(`${TESTS} --strict`)}\n\n${COPY}`],
    [true, LAST],
  ]);
  const lines = scriptLines(w, id, "build.1");
  assert.deepEqual(
    lines.map((line) => [line.command, line.code, line.changed]),
    [
      [`${TESTS} --strict`, 1, true],
      [`${TESTS} --strict`, 0, true],
    ],
  );
  const scripts = readEvents(w.run(id)).flatMap((event) => (event.kind === "script" ? [event.changed] : []));
  assert.deepEqual(scripts, [true, true]);
  assert.equal(readFileSync(join(w.run(id).dir, "scripts", TESTS), "utf8"), FAILING, "the copy is the commit's file");
});

test("a script the last commit lacks is copied from the project folder with a note, and a script the project lacks starts nothing", async (t) => {
  const w = world(t, [{ match: "Build the parser", calls: [handoff("Ready.")] }]);
  mkdirSync(join(w.projectDir, "tools"));
  writeFileSync(join(w.projectDir, "tools", "check.sh"), "echo checked > checked.txt\n");
  const { id } = startRun(w.home, build([{ script: "tools/check.sh", args: [] }]), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const record = w.record(id);
  assert.equal(record.startCommit, git(w.projectDir, "rev-parse", "HEAD"));
  assert.ok(!existsSync(join(record.folder, "tools", "check.sh")), "the worktree has no such file");
  assert.ok(existsSync(join(record.folder, "checked.txt")), "the copy ran in the step's folder");
  const notes = readEvents(w.run(id)).flatMap((event) => (event.kind === "note" ? [event.text] : []));
  assert.deepEqual(notes, ["The last commit lacks the script tools/check.sh, so sous copies it from the project folder."]);

  const runs = readdirSync(w.home.runs);
  assert.throws(() => startRun(w.home, build([{ script: "tools/gone.sh", args: [] }]), { project: w.projectDir }), {
    message: "The script tools/gone.sh is not in the project, so the run cannot start. Add it, or take it out of the workflow.",
  });
  assert.deepEqual(readdirSync(w.home.runs), runs, "no run was made");
  assert.deepEqual(readdirSync(w.home.worktrees), [id], "and no worktree");
});

test("a handoff script reads the message on stdin, SOUS_OUT, SOUS_ENTRY, SOUS_RUN_ID, the inputs, the --env-file and .sous/secrets.env, and the session gets no secret", async (t) => {
  const w = world(t, [{ match: "Build the parser", calls: [handoff("Ready for review.")], run: `printf '%s|%s' "\${SECRET_TOKEN-unset}" "\${FROM_FILE-unset}" > turn.txt` }]);
  commit(w, {
    "probe.sh": 'cat > "$SOUS_OUT/stdin.txt"\nprintf \'%s|%s|%s|%s|%s|%s\' "$SOUS_OUT" "$SOUS_ENTRY" "$SOUS_RUN_ID" "$SOUS_INPUT_TICKET_ID" "$FROM_FILE" "$SECRET_TOKEN" > vars.txt\n',
  });
  mkdirSync(join(w.projectDir, ".sous"), { recursive: true });
  writeFileSync(join(w.projectDir, ".sous", "secrets.env"), "SECRET_TOKEN=s3cret-value\n");
  const envFile = join(w.dir, "run.env");
  writeFileSync(envFile, "FROM_FILE=from-the-file\n");
  const { id } = startRun(w.home, build([{ script: "probe.sh", args: [] }]), { project: w.projectDir, envFile, inputs: { "ticket-id": "T-7" } });
  assert.equal(await w.settled(id), "done");

  const folder = w.record(id).folder;
  const out = join(folder, ".sous", "out", id, "build.1");
  assert.equal(readFileSync(join(folder, "vars.txt"), "utf8"), `${out}|build.1|${id}|T-7|from-the-file|s3cret-value`);
  // The accepted handoff moves the files of the output folder into the entry's out folder (7.2).
  assert.equal(readFileSync(join(entryDir(w.run(id), "build.1"), "out", "stdin.txt"), "utf8"), "Ready for review.");
  assert.equal(readFileSync(join(folder, "turn.txt"), "utf8"), "unset|from-the-file", "the session gets the --env-file and not the secrets");
  assert.ok(!readFileSync(w.run(id).record, "utf8").includes("s3cret-value"));
});

test("a { run } line runs with bash in the step's folder, a script takes its args, a #! copy runs directly, and the note names them in order", async (t) => {
  const w = world(t, [{ match: "Build the parser", calls: [handoff("Ready.")] }]);
  commit(w, {
    "args.sh": "printf '%s\\n' \"$@\" > args.txt\n",
    "node.js": `#!${process.execPath}\nrequire("node:fs").writeFileSync("node.txt", process.argv.slice(2).join(","));\n`,
  });
  const scripts: Script[] = [{ run: "pwd -P > run.txt && echo ran" }, { script: "args.sh", args: ["one", "two words"] }, { script: "node.js", args: ["x", "y"] }];
  const { id } = startRun(w.home, build(scripts), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const folder = w.record(id).folder;
  assert.equal(readFileSync(join(folder, "run.txt"), "utf8").trim(), execFileSync("pwd", ["-P"], { cwd: folder, encoding: "utf8" }).trim());
  assert.equal(readFileSync(join(folder, "args.txt"), "utf8"), "one\ntwo words\n");
  assert.equal(readFileSync(join(folder, "node.txt"), "utf8"), "x,y");
  assert.deepEqual(
    scriptLines(w, id, "build.1").map((line) => [line.command, line.code, line.output]),
    [
      ["pwd -P > run.txt && echo ran", 0, "ran"],
      ["args.sh one 'two words'", 0, ""],
      ["node.js x y", 0, ""],
    ],
  );
  assert.ok(
    w.turns()[0]!.prompt!.includes("When you call handoff, sous first runs pwd -P > run.txt && echo ran, then args.sh one 'two words', then node.js x y. If one fails, you get its output and go on in this turn."),
    w.turns()[0]!.prompt,
  );
});

test("a stop during a handoff script neither passes nor fails it, and after a resume the agent calls handoff again and the script runs again", async (t) => {
  const w = world(t, [
    { match: "Build the parser", calls: [handoff("Ready.")] },
    { match: "^Continue the task\\.$", calls: [handoff("Ready again.")] },
  ]);
  commit(w, { "slow.sh": "if [ -f go.txt ]; then echo passed; else touch started.txt; sleep 30; fi\n" });
  const { id } = startRun(w.home, build([{ script: "slow.sh", args: [] }]), { project: w.projectDir });
  const folder = w.record(id).folder;
  await w.until("the script to start", () => existsSync(join(folder, "started.txt")));
  assert.equal((await stopRun(w.home, id)).status, "stopped");
  assert.deepEqual(scriptLines(w, id, "build.1"), [], "the cut script is no run of it");
  assert.deepEqual(
    readEvents(w.run(id)).filter((event) => event.kind === "script" || event.kind === "refused"),
    [],
  );

  writeFileSync(join(folder, "go.txt"), "");
  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Ready again.");
  // The fake logs a turn that makes calls once its calls return, so the cut turn may have no line.
  const prompts = w.turns().map(promptOf);
  assert.ok(
    [["Build the parser.", "Continue the task."], ["Continue the task."]].some((one) => isDeepStrictEqual(prompts, one)),
    JSON.stringify(prompts),
  );
  assert.deepEqual(
    scriptLines(w, id, "build.1").map((line) => [line.code, line.output]),
    [[0, "passed"]],
  );
});

test("a worker killed during a handoff script leaves the script to the resume, which ends it, and the agent calls handoff again and the script runs again", async (t) => {
  const w = world(t, [
    { match: "Build the parser", calls: [handoff("Ready.")] },
    { match: "^Continue the task\\.$", calls: [handoff("Ready again.")] },
  ]);
  commit(w, { "slow.sh": "echo $$ >> pids.txt\nif [ -f go.txt ]; then echo passed; else sleep 300; fi\n" });
  const { id } = startRun(w.home, build([{ script: "slow.sh", args: [] }]), { project: w.projectDir });
  const folder = w.record(id).folder;
  const pids = () => (existsSync(join(folder, "pids.txt")) ? readFileSync(join(folder, "pids.txt"), "utf8").trim().split("\n").map(Number) : []);
  await w.until("the script to start", () => pids().length === 1);
  const script = pids()[0]!;
  t.after(() => {
    try {
      process.kill(-script, "SIGKILL");
    } catch {
      // It ended.
    }
  });
  assert.deepEqual(w.record(id).scriptPids, [script]);
  const worker = w.record(id).pid!;
  process.kill(worker, "SIGKILL");
  await w.until("the worker to end", () => !alive(worker), 15_000);
  assert.equal(shownStatus(w.record(id)), "interrupted");
  assert.ok(alive(script), "the script outlived its worker, in a process group of its own");

  writeFileSync(join(folder, "go.txt"), "");
  await resumeRun(w.home, id);
  assert.ok(!alive(script), "the resume ended the script the worker left");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Ready again.");
  assert.equal(w.record(id).scriptPids, undefined);
  assert.equal(pids().length, 2, "the script ran again");
  // The fake logs a turn that makes calls once its calls return, so the cut turn may have no line.
  const prompts = w.turns().map(promptOf);
  assert.ok(
    [["Build the parser.", "Continue the task."], ["Continue the task."]].some((one) => isDeepStrictEqual(prompts, one)),
    JSON.stringify(prompts),
  );
  assert.deepEqual(
    scriptLines(w, id, "build.1").map((line) => [line.code, line.output]),
    [[0, "passed"]],
  );
});

test("a worker killed before it records its handoff script leaves no script running after sous stop", async (t) => {
  // The marker names the script's processes in ps. The line keeps its shell, so its marker shows.
  const marker = `ship-${process.pid}-${Date.now()}`;
  const w = world(t, [{ match: "Build the parser", tool: "touch at-hold.txt", hold: "go", calls: [handoff("Ready.")] }]);
  t.after(() => {
    for (const pid of processes((command) => command.includes(marker))) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        process.kill(pid, "SIGKILL");
      }
    }
  });
  const { id } = startRun(w.home, build([{ run: `: ${marker}; echo $$ > cmd.pid; sleep 300; true` }]), { project: w.projectDir });
  // The fake runs no tool command, but the worker writes the tool call in the transcript before the hold.
  await w.until("the turn to wait at its hold", () => JSON.stringify(readTranscript(w.run(id), "build.1")).includes("at-hold.txt"));

  // With the run's lock held, the worker starts the script's process and then waits to record it.
  const free = join(w.dir, "free");
  const holder = spawn(process.execPath, ["--import", TSX, join(HELPERS, "lock-holder.ts"), w.run(id).dir, "until", free], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => holder.kill("SIGKILL"));
  await new Promise<void>((done) => holder.stdout.on("data", (chunk: Buffer) => chunk.toString().includes("holding") && done()));
  release(w, "go");
  await w.until("the script's process to start", () => processes((command) => command.includes(marker)).length > 0, 8000);
  const worker = w.record(id).pid!;
  process.kill(worker, "SIGKILL");
  await w.until("the worker to end", () => !alive(worker), 10_000);
  writeFileSync(free, "");
  await new Promise((done) => holder.on("exit", done));
  assert.equal(w.record(id).scriptPids, undefined, "the worker died before it recorded the script");

  assert.equal((await stopRun(w.home, id)).status, "stopped");
  await w.until("no process of the script to be left", () => processes((command) => command.includes(marker)).length === 0, 10_000);
  const pidFile = join(w.record(id).folder, "cmd.pid");
  assert.ok(!existsSync(pidFile), "the script never ran, since its process was not on record");
});

test("sous stop on an interrupted run ends the handoff script its worker left", async (t) => {
  const w = world(t, [{ match: "Build the parser", calls: [handoff("Ready.")] }]);
  const { id } = startRun(w.home, build([{ run: "echo $$ > cmd.pid; exec sleep 300" }]), { project: w.projectDir });
  const pidFile = join(w.record(id).folder, "cmd.pid");
  await w.until("the script to start", () => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "");
  const script = Number(readFileSync(pidFile, "utf8"));
  t.after(() => {
    try {
      process.kill(-script, "SIGKILL");
    } catch {
      // It ended.
    }
  });
  const worker = w.record(id).pid!;
  process.kill(worker, "SIGKILL");
  await w.until("the worker to end", () => !alive(worker), 15_000);
  assert.ok(alive(script), "the script outlived its worker");

  assert.equal((await stopRun(w.home, id)).status, "stopped");
  assert.ok(!alive(script), "sous stop ended it");
  assert.equal(w.record(id).scriptPids, undefined);
});
