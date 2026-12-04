// sous2 stop, sous2 resume, and a worker killed mid-turn: stories 8 and 14 in
// docs/features/teams/DESIGN.md, a command cut by a stop, what a crashed worker leaves, and the
// messages that wait while a Codex session drops a note.

import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMessages, readThread } from "../src/store.js";
import { alive, handoff, recordOf, runOf, runToEnd, start, thread, world, type World } from "./helpers/world.js";

const CONTINUE_TASK = "Continue the task.";

/** What sous2 status --json says of a run. */
async function statusOf(w: World, id: string): Promise<{ status: string; reason?: string; members: Record<string, { sessionId?: string }> }> {
  const shown = await w.sous2("status", id, "--json");
  assert.equal(shown.code, 0, shown.stderr);
  return JSON.parse(shown.stdout) as { status: string; reason?: string; members: Record<string, { sessionId?: string }> };
}

/** How many read markers messages.jsonl holds for each seq. */
function readMarks(w: World, id: string): Map<number, number> {
  const marks = new Map<number, number>();
  for (const line of readFileSync(runOf(w, id).messages, "utf8").split("\n").filter(Boolean)) {
    const read = (JSON.parse(line) as { read?: number }).read;
    if (read !== undefined) marks.set(read, (marks.get(read) ?? 0) + 1);
  }
  return marks;
}

test("story 8: the worker is killed mid-turn, and sous2 resume goes on in the same session with Continue the task", async (t) => {
  const w = world(t, [
    { match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." },
    { match: "^Continue the task\\.$", calls: [handoff("Ported the parser.")], answer: "Done." },
  ]);
  const id = await start(w, "Port the parser.");
  await w.until("the turn to start", () => w.turns().length === 1);
  await w.until("the program to read the brief", () => readMessages(runOf(w, id))[0]?.read === true);
  const first = w.turns()[0]!;
  const worker = recordOf(w, id).pid!;
  process.kill(worker, "SIGKILL");
  await w.until("the worker to end", () => !alive(worker), 10_000);
  assert.equal((await statusOf(w, id)).status, "interrupted");

  const resumed = await w.sous2("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported the parser.");

  const turns = w.turns();
  assert.equal(turns.length, 2);
  assert.equal(turns[1]!.prompt, CONTINUE_TASK, "the cut turn goes on with Continue the task, and no note");
  assert.equal(turns[1]!.sessionId, first.sessionId);
  assert.equal(turns[1]!.resume, true);
  assert.equal(realpathSync(turns[1]!.cwd!), realpathSync(first.cwd!));
  assert.equal(turns.filter((turn) => turn.prompt!.includes("Port the parser.")).length, 1, "the brief reached the program once");
  for (const [seq, count] of readMarks(w, id)) assert.equal(count, 1, `message ${seq} was read once`);
});

test("a handoff written before the worker is killed reaches its receiver once after sous2 resume", async (t) => {
  const w = world(t, [
    { system: "You implement", match: "^Port the parser\\.$", calls: [handoff("Ready for review.")], sleep: { ms: 60_000 }, answer: "Done." },
    { system: "You review", calls: [handoff("Approved.")], answer: "Done." },
  ]);
  w.agent("implementer", "You implement what the brief asks.\n");
  w.agent("reviewer", "You review the change.\n");
  const id = await start(w, "--team", "implementer,reviewer", "Port the parser.");
  await w.until("the handoff to be written", () => readMessages(runOf(w, id)).length === 2);
  await w.until("the implementer's turn to sleep", () => w.turns().length === 1);
  assert.equal(w.turns().filter((turn) => /You review/.test(turn.system ?? "")).length, 0, "the reviewer waits for the implementer's turn to end");
  const worker = recordOf(w, id).pid!;
  process.kill(worker, "SIGKILL");
  await w.until("the worker to end", () => !alive(worker), 10_000);

  const resumed = await w.sous2("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Approved.");

  const reviewer = w.turns().filter((turn) => /You review/.test(turn.system ?? ""));
  assert.equal(reviewer.length, 1, "the handoff reached the reviewer once");
  assert.equal(reviewer[0]!.texts?.at(-1), "Ready for review.");
  assert.equal(w.turns().filter((turn) => /You implement/.test(turn.system ?? "")).length, 1, "the implementer had handed off, so it gets no turn");
  for (const [seq, count] of readMarks(w, id)) assert.equal(count, 1, `message ${seq} was read once`);
});

test("story 14: sous2 stop, then sous2 resume, in the same folder with the same session, and the run ends", async (t) => {
  const w = world(t, [
    { match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." },
    { match: "^Continue the task\\.$", calls: [handoff("Ported the parser.")], answer: "Done." },
  ]);
  const id = await start(w, "Port the parser.");
  await w.until("the turn to start", () => w.turns().length === 1);
  await w.until("the program to read the brief", () => readMessages(runOf(w, id))[0]?.read === true);
  const first = w.turns()[0]!;
  assert.equal((await w.sous2("stop", id)).code, 0);
  const stopped = await statusOf(w, id);
  assert.equal(stopped.status, "stopped");
  assert.equal(stopped.members.agent?.sessionId, first.sessionId);

  const resumed = await w.sous2("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported the parser.");
  const second = w.turns()[1]!;
  assert.equal(second.prompt, CONTINUE_TASK);
  assert.equal(second.sessionId, first.sessionId);
  assert.equal(realpathSync(second.cwd!), realpathSync(join(w.home, "worktrees", id)));
  assert.equal((await statusOf(w, id)).members.agent?.sessionId, first.sessionId);
  assert.equal((await w.sous2("resume", id)).code, 1, "a run that ended is not resumed");
});

test("a stop during a route's command is no failed command, and after resume the handoff goes through", async (t) => {
  const command = "if [ -f go.txt ]; then echo passed; else touch started.txt; sleep 30; fi";
  const w = world(t, [{ match: "^Ship the change\\.$|^Continue the task\\.$", calls: [handoff("Shipped.")], answer: "Done." }]);
  w.workflow("ship", ["---", "team:", "  agent:", "    to:", `      done: { run: "${command}" }`, "---", "Ship the change.", ""].join("\n"));
  const id = await start(w, "ship");
  const folder = recordOf(w, id).folder;
  await w.until("the command to start", () => existsSync(join(folder, "started.txt")));
  assert.equal((await w.sous2("stop", id)).code, 0);
  assert.equal((await statusOf(w, id)).status, "stopped");
  assert.deepEqual(
    readThread(runOf(w, id)).filter((item) => !("seq" in item)),
    [],
    "a cut command is not a failed one",
  );
  assert.doesNotMatch((await w.sous2("status", id)).stdout, /failed with exit code/);

  writeFileSync(join(folder, "go.txt"), "");
  assert.equal((await w.sous2("resume", id)).code, 0);
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const last = readMessages(runOf(w, id)).at(-1)!;
  assert.deepEqual([last.from, last.to, last.text, last.command?.code], ["agent", "done", "Shipped.", 0]);
});

test("sous2 stop on an interrupted run ends what its worker left, such as a route's command", async (t) => {
  const w = world(t, [{ match: "^Ship the change\\.$", calls: [handoff("Shipped.")], answer: "Done." }]);
  w.workflow("ship", ["---", "team:", "  agent:", "    to:", '      done: { run: "echo $$ > cmd.pid; exec sleep 300" }', "---", "Ship the change.", ""].join("\n"));
  const id = await start(w, "ship");
  const pidFile = join(recordOf(w, id).folder, "cmd.pid");
  await w.until("the command to start", () => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "");
  const commandPid = Number(readFileSync(pidFile, "utf8").trim());
  t.after(() => {
    if (alive(commandPid)) process.kill(commandPid, "SIGKILL");
  });
  const worker = recordOf(w, id).pid!;
  process.kill(worker, "SIGKILL");
  await w.until("the worker to end", () => !alive(worker), 10_000);
  assert.equal((await statusOf(w, id)).status, "interrupted");
  assert.ok(alive(commandPid), "the command outlived its worker");

  const stopped = await w.sous2("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  assert.equal((await statusOf(w, id)).status, "stopped");
  await w.until("the command to end", () => !alive(commandPid), 10_000);
});

test("each waiting message reaches a Codex session before it is marked read, also when the last one is a slash command that drops the note", async (t) => {
  const w = world(t, [
    { match: "^Pick the date format\\.$", calls: [handoff("Which date format do you want?", "person")], answer: "Asked." },
    { match: "Use ISO dates\\.$", calls: [], answer: "Noted." },
    { match: "^Continue, or hand off", calls: [handoff("ISO dates it is.")], answer: "Done." },
  ]);
  w.agent("agent", 'developer_instructions = "You keep dates tidy."\n', "codex");
  const id = await start(w, "Pick the date format.");
  assert.equal((await w.sous2("wait", id)).code, 3);
  assert.equal((await w.sous2("stop", id)).code, 0);
  const first = await w.sous2("tell", id, "Use ISO dates.");
  assert.equal(first.code, 0, first.stdout + first.stderr);
  assert.match(first.stdout + first.stderr, /resume/, "the message waits for sous2 resume");
  assert.equal((await w.sous2("tell", id, "agent", "/compact")).code, 0);
  assert.equal((await statusOf(w, id)).status, "stopped", "a tell to a stopped run starts nothing");

  assert.equal((await w.sous2("resume", id)).code, 0);
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "ISO dates it is.");
  const log = w.log();
  const told = log.findIndex((line) => line.texts?.at(-1) === "Use ISO dates." || line.prompt === "Use ISO dates.");
  const compact = log.findIndex((line) => line.compact === true);
  assert.ok(told >= 0, "the message before the slash command reached the session");
  assert.ok(compact > told, "the slash command ran after it");
  assert.deepEqual(
    thread(w, id).map(([, from, to, text]) => [from, to, text]),
    [
      ["person", "agent", "Pick the date format."],
      ["agent", "person", "Which date format do you want?"],
      ["person", "agent", "Use ISO dates."],
      ["person", "agent", "/compact"],
      ["agent", "done", "ISO dates it is."],
    ],
  );
});

/** Polls sous2 status <id> until what it prints matches, and gives that text. */
async function shownUntil(w: World, id: string, pattern: RegExp, timeoutMs = 30_000): Promise<string> {
  let shown = "";
  for (const end = Date.now() + timeoutMs; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    shown = (await w.sous2("status", id)).stdout;
    if (pattern.test(shown)) return shown;
  }
  assert.fail(`status never matched ${pattern}:\n${shown}`);
}

test("story 9: a usage limit makes the run wait until the reset, and the member then goes on in its session", async (t) => {
  const resetsAt = Math.floor(Date.now() / 1000) + 2;
  const w = world(t, [
    { match: "^Port the parser\\.$", limit: { resetsAt }, times: 1 },
    { match: "^Continue the task\\.$", calls: [handoff("Ported the parser.")], answer: "Done." },
  ]);
  const id = await start(w, "Port the parser.");
  const shown = await shownUntil(w, id, /waiting for the usage limit until \S+/);
  const time = /waiting for the usage limit until (\S+)/.exec(shown)![1]!;
  assert.ok(Date.parse(time) >= resetsAt * 1000, `${time} is not before the reset`);
  assert.equal((await statusOf(w, id)).status, "running", "a usage limit does not fail the run");

  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported the parser.");
  const turns = w.turns();
  assert.equal(turns.length, 2);
  assert.equal(turns[1]!.prompt, CONTINUE_TASK);
  assert.equal(turns[1]!.sessionId, turns[0]!.sessionId);
  assert.ok(Date.now() >= resetsAt * 1000, "the member went on after the reset");
  assert.doesNotMatch((await w.sous2("status", id)).stdout, /usage limit/);
});

test("sous2 stop during the wait for a usage limit stops the run", async (t) => {
  const w = world(t, [{ match: "^Port the parser\\.$", limit: { resetsAt: Math.floor(Date.now() / 1000) + 3600 } }]);
  const id = await start(w, "Port the parser.");
  await shownUntil(w, id, /waiting for the usage limit until/);
  const stopped = await w.sous2("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  const record = await statusOf(w, id);
  assert.equal(record.status, "stopped");
  assert.match(record.reason ?? "", /SIGTERM/, "the worker ended by itself, before sous2 stop had to kill it");
  assert.equal(w.turns().length, 1);
});

test("a receiver's turn starts only after its sender's turn ends", async (t) => {
  const w = world(t, [
    { system: "You implement", calls: [handoff("Ready for review.")], sleep: { ms: 1500 }, answer: "Done." },
    { system: "You review", calls: [handoff("Approved.")], answer: "Done." },
  ]);
  w.agent("implementer", "You implement what the brief asks.\n");
  w.agent("reviewer", "You review the change.\n");
  const ran = await runToEnd(w, "--team", "implementer,reviewer", "Port the parser.");
  assert.equal(ran.result, "Approved.");
  const log = w.log();
  const slept = log.findIndex((line) => line.sleep !== undefined);
  const reviewed = log.findIndex((line) => typeof line.prompt === "string" && /You review/.test(line.system ?? ""));
  assert.ok(slept >= 0 && reviewed >= 0);
  assert.equal(log[slept]!.sleep, "time", "nothing cut the sender's turn short");
  assert.ok(reviewed > slept, "the reviewer started after the implementer's turn ended");
});

test("--set changes a member's effort or model from its next turn, on run and on resume", async (t) => {
  const w = world(t, [
    { match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." },
    { match: "^Continue the task\\.$", calls: [handoff("Ported the parser.")], answer: "Done." },
  ]);
  const id = await start(w, "--set", "agent.effort=low", "Port the parser.");
  await w.until("the turn to start", () => w.turns().length === 1);
  await w.until("the program to read the brief", () => readMessages(runOf(w, id))[0]?.read === true);
  assert.equal((await w.sous2("stop", id)).code, 0);

  const refused = await w.sous2("resume", id, "--set", "agent.effort=huge");
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /huge/);
  assert.equal((await statusOf(w, id)).status, "stopped", "a refused resume starts nothing");

  const resumed = await w.sous2("resume", id, "--set", "agent.effort=high", "--set", "agent.model=opus");
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  assert.equal((await w.sous2("wait", id)).code, 0);
  const [first, second] = w.turns();
  assert.equal(first!.effort, "low");
  assert.deepEqual([second!.effort, second!.model], ["high", "opus"]);
});

test("--set with an unknown member, key or level is refused before a run starts", async (t) => {
  const w = world(t);
  const wrong: Array<[string, RegExp]> = [
    ["agent.effort=huge", /huge/],
    ["ghost.effort=low", /ghost/],
    ["agent.colour=red", /colour/],
    ["agent", /<member>\.effort=/],
  ];
  for (const [set, named] of wrong) {
    const refused = await w.sous2("run", "--set", set, "Port the parser.");
    assert.equal(refused.code, 2, `--set ${set}: ${refused.stdout}${refused.stderr}`);
    assert.match(refused.stderr, named, `--set ${set} names what is wrong`);
  }
  assert.match((await w.sous2("status")).stdout, /No runs yet/, "no run started");
  assert.equal(w.log().length, 0, "no program started");
});

test("sous2 discard refuses a running run, and after a stop deletes its worktree, branch and folder", async (t) => {
  const w = world(t, [{ match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." }]);
  const id = await start(w, "Port the parser.");
  await w.until("the turn to start", () => w.turns().length === 1);
  const worktree = join(w.home, "worktrees", id);
  const refused = await w.sous2("discard", id);
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /stop/);
  assert.ok(existsSync(worktree));

  assert.equal((await w.sous2("stop", id)).code, 0);
  const discarded = await w.sous2("discard", id);
  assert.equal(discarded.code, 0, discarded.stdout + discarded.stderr);
  assert.ok(!existsSync(worktree), "the worktree is gone");
  assert.equal(w.git(w.projectDir, "branch", "--list", `sous2/${id}`), "", "the branch is gone");
  assert.ok(!existsSync(runOf(w, id).dir), "the run's folder is gone");
  assert.equal((await w.sous2("status", id)).code, 2);
});
