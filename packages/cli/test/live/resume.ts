// The live stories where the run is cut and goes on: 8, 9, 10 and 14. stories.test.ts runs them.
// Their fake twins are in test/resume.test.ts and test/join.test.ts. Story 9 is the one live story
// whose event is faked. A proxy, limit-proxy.ts, answers the member's requests with the API's usage
// limit until its reset.

import assert from "node:assert/strict";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { limitProxy } from "./limit-proxy.js";
import { CONTINUE_TASK, ONLY, addWaitScript, assertHaiku, called, liveWorld, onHaiku, readMarks, recordOf, report, runOf, sessionById, sessionOf, sousLine, statusOf, turnsOf, type LiveWorld } from "./world.js";
import { alive, readMembers, readMessages } from "../../src/store.js";

/** A brief that runs wait.sh for this long, then hands the code word to done. */
const waitThenHand = (seconds: number, word: string) =>
  [
    `Step 1: run the shell command ./wait.sh ${seconds} with the Bash tool, in the current folder, and wait for it to finish.`,
    `Step 2: call the tool mcp__sous__handoff with to "done" and message "${word}", then end your turn.`,
    "If your prompt is later \"Continue the task.\", go on from where you were: do the step you had not finished, then the next.",
    "Do nothing else.",
  ].join("\n");

/** Starts the brief, and waits until the agent read it and runs wait.sh. */
async function startWaiting(w: LiveWorld, brief: string): Promise<string> {
  const id = await w.start(...onHaiku("agent"), brief);
  await w.until("the agent to run the script", () => readMessages(runOf(w, id))[0]?.read === true && called(w, id, "agent", /wait\.sh/));
  return id;
}

/** Checks that the agent's turn after the cut is Continue the task, in the same session, and the brief reached the session once. */
function wentOn(w: LiveWorld, id: string, sessionId: string, brief: string): void {
  const turns = turnsOf(w, id, "agent");
  assert.equal(turns.length, 2, "the cut turn and the one that went on");
  assert.equal(turns[0]!.prompt, brief);
  assert.equal(turns[1]!.prompt, CONTINUE_TASK, "the cut turn goes on with Continue the task");
  assert.equal(sessionOf(w, id, "agent"), sessionId, "the agent went on in the same session");
  const texts = sessionById(w, sessionId).texts;
  assert.equal(texts.filter((text) => text.includes(brief)).length, 1, "the brief reached claude once");
  assert.ok(texts.includes(CONTINUE_TASK), "claude's own session holds Continue the task");
  for (const [seq, count] of readMarks(w, id)) assert.equal(count, 1, `message ${seq} was read once`);
}

export async function story8(t: TestContext) {
  const w = liveWorld(t);
  addWaitScript(w);
  const brief = waitThenHand(30, "PORTED-8");
  const id = await startWaiting(w, brief);
  const sessionId = sessionOf(w, id, "agent");
  const folder = recordOf(w, id).folder;
  const worker = recordOf(w, id).pid!;
  process.kill(worker, "SIGKILL");
  await w.until("the worker to end", () => !alive(worker), 10_000);
  assert.equal((await statusOf(w, id)).status, "interrupted");
  assert.match((await w.sous("status", id)).stdout, /^interrupted: /m);

  const resumed = await w.sous("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  assert.equal(resumed.stdout.trim(), `Run ${id} goes on.`);
  const ended = await w.wait(id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = ended.stdout.trim();
  assert.match(result, /PORTED-8/);
  report(t, id, result);

  wentOn(w, id, sessionId, brief);
  assert.equal(recordOf(w, id).folder, folder, "the run goes on in the same folder");
  assertHaiku(t, w, id);
}

/** Polls sous status <id> until what it prints matches, for three minutes at most, and gives that text and when it matched. */
async function shownUntil(w: LiveWorld, id: string, pattern: RegExp): Promise<{ shown: string; at: number }> {
  let shown = "";
  for (const end = Date.now() + 180_000; Date.now() < end; await new Promise((done) => setTimeout(done, 500))) {
    shown = (await w.sous("status", id)).stdout;
    if (pattern.test(shown)) return { shown, at: Date.now() };
  }
  assert.fail(`sous status never matched ${pattern}:\n${shown}`);
}

/** How far ahead of the start of the proxy's limit its reset is. */
const RESET_IN_S = 15;

export async function story9(t: TestContext) {
  const w = liveWorld(t);
  // The member's claude talks to the API through the proxy, whose limit starts at the first request
  // that carries the brief. The run's --env-file gives each turn the proxy's address.
  const proxy = await limitProxy(t, "PORTED-9", RESET_IN_S);
  const seen = () => proxy.lines().join("\n");
  const envFile = join(w.dir, "limit.env");
  writeFileSync(envFile, `ANTHROPIC_BASE_URL=${proxy.url}\n`);
  const brief = [
    'Call the tool mcp__sous__handoff once, with to "done" and message "PORTED-9", then end your turn.',
    'If your prompt is later "Continue the task.", call it now, unless you called it already.',
    ONLY,
  ].join("\n");
  const id = await w.start(...onHaiku("agent"), "--env-file", envFile, brief);

  // The member's turn meets the limit, and the run waits for its reset, still running.
  const { shown, at: shownAt } = await shownUntil(w, id, /waiting for the usage limit until \S+/).catch((error: Error) =>
    assert.fail(`${error.message}\nThe proxy rejected ${proxy.rejected()} and forwarded ${proxy.forwarded()}:\n${seen()}`),
  );
  const resetAt = proxy.resetAt();
  assert.ok(resetAt, "the proxy's limit started");
  const time = /waiting for the usage limit until (\S+)/.exec(shown)![1]!;
  assert.ok(Date.parse(time) >= resetAt * 1000, `${time} is not before the reset ${new Date(resetAt * 1000).toISOString()}`);
  assert.match(shown, /^agent: waiting for the usage limit until /m, "status names the member that waits");
  t.diagnostic(`status while it waits: ${/^agent: waiting for the usage limit until \S+$/m.exec(shown)?.[0]}`);
  assert.equal((await statusOf(w, id)).status, "running", "a usage limit does not fail the run");
  const sessionId = sessionOf(w, id, "agent");

  // After the reset the member goes on in its session, and hands the code word to done.
  const ended = await w.wait(id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = ended.stdout.trim();
  assert.match(result, /PORTED-9/);
  report(t, id, result);
  wentOn(w, id, sessionId, brief);
  const [, after] = turnsOf(w, id, "agent");
  const nextTurn = after!.lines[0]!.at;
  assert.ok(nextTurn >= resetAt * 1000, "the member's next turn started after the reset");
  assert.doesNotMatch((await w.sous("status", id)).stdout, /usage limit/);

  // What the proxy saw: each POST /v1/messages, with its model and effort.
  const messages = proxy.messages();
  t.diagnostic(
    `proxy: reset at ${new Date(resetAt * 1000).toISOString()}; ${messages
      .map((m) => `${m.at < nextTurn ? "limited turn" : "next turn"} ${m.rejected ? "rejected" : "forwarded"} ${m.model ?? "no model"} ${m.effort ?? "no effort"}`)
      .join(", ")}`,
  );
  const before = messages.filter((m) => m.at < nextTurn);
  assert.ok(before.length > 0 && before.every((m) => m.rejected), `every POST /v1/messages before the member's next turn met the limit, so none reached the API:\n${seen()}`);
  assert.deepEqual(
    messages.filter((m) => m.at >= shownAt && m.at < nextTurn),
    [],
    "the run sent no POST /v1/messages from the time status showed the wait until the member's next turn",
  );
  const forwarded = messages.filter((m) => !m.rejected);
  assert.ok(forwarded.length > 0, "the member's next turn reached the API through the proxy");
  assert.ok(forwarded.every((m) => m.at >= nextTurn), "every POST /v1/messages the proxy forwarded came in the member's next turn");
  assert.ok(
    forwarded.every((m) => /haiku/.test(m.model ?? "") && m.effort === "low"),
    "every POST /v1/messages the proxy forwarded asked for a haiku model at low effort",
  );
  assert.ok(messages.every((m) => /haiku/.test(m.model ?? "")), "every POST /v1/messages, rejected or forwarded, named a haiku model");
  assertHaiku(t, w, id);
}

export async function story14(t: TestContext) {
  const w = liveWorld(t);
  addWaitScript(w);
  const brief = waitThenHand(30, "PORTED-14");
  const id = await startWaiting(w, brief);
  const sessionId = sessionOf(w, id, "agent");

  const stopped = await w.sous("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  assert.equal(stopped.stdout.trim(), `Run ${id} is stopped.`);
  const shown = await statusOf(w, id);
  assert.equal(shown.status, "stopped");
  assert.equal(shown.members.agent?.sessionId, sessionId);

  const resumed = await w.sous("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  const ended = await w.wait(id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = ended.stdout.trim();
  assert.match(result, /PORTED-14/);
  report(t, id, result);

  wentOn(w, id, sessionId, brief);
  assert.equal(realpathSync(recordOf(w, id).folder), realpathSync(join(w.home, "worktrees", id)), "the run goes on in its own worktree");
  assert.equal((await statusOf(w, id)).members.agent?.sessionId, sessionId);
  const again = await w.sous("resume", id);
  assert.equal(again.code, 1, "a run that ended is not resumed");
  assert.match(again.stderr, /is done, so there is nothing to resume/);
  assertHaiku(t, w, id);
}

/** The lines of the file after the first line that holds the word. */
function linesAfter(file: string, word: string): string[] {
  const lines = readFileSync(file, "utf8").split("\n");
  const at = lines.findIndex((line) => line.includes(word));
  return at < 0 ? [] : lines.slice(at + 1);
}

export async function story10(t: TestContext) {
  const w = liveWorld(t);
  addWaitScript(w);
  const brief = [
    "Step 1: run the shell command ./wait.sh 40 with the Bash tool, in the current folder, and wait for it to finish.",
    'Step 2: call the tool mcp__sous__handoff with to "done" and message "JOINED <the code word>", with the code word the person told you in place of the brackets, then end your turn.',
    'If your prompt is later "Continue the task.", go on from where you were: do the step you had not finished, then the next.',
    "Do nothing else.",
  ].join("\n");
  const id = await startWaiting(w, brief);
  const sessionId = sessionOf(w, id, "agent");
  const file = sessionById(w, sessionId).file;

  // The person opens the member's session in their own terminal, mid-turn.
  const person = w.terminal();
  person.start(w.projectDir, `${sousLine("join", id, "agent")}; echo "JOIN EXIT $?"; sleep 600`);
  // A folder claude has never seen shows the trust question first, and the person answers yes once.
  // Claude Code puts the cursor on "No, exit" above "Yes". The question can show before it takes
  // keys, so the person moves to Yes and confirms from what the screen shows, two seconds apart.
  let keyedAt = 0;
  await w.until(
    "the session's history on the person's screen",
    () => {
      const screen = person.screen();
      if (/wait\.sh/.test(screen) && !/trust/i.test(screen)) return true;
      if (!/trust/i.test(screen) || Date.now() - keyedAt < 2_000) return false;
      const numbered = /(\d)\.\s*Yes/m.exec(screen);
      if (numbered) person.keys(numbered[1]!, "Enter");
      else if (/❯\s*Yes/.test(screen)) person.keys("Enter");
      else if (/❯\s*No\b/.test(screen)) person.keys("Down");
      else return false;
      keyedAt = Date.now();
      return false;
    },
    120_000,
  ).catch((error: Error) => assert.fail(`${error.message} The screen:\n${person.screen()}`));
  assert.equal(readMembers(runOf(w, id)).agent?.hold?.given, true, "the worker let go of the session for the person");
  await new Promise((done) => setTimeout(done, 2_000));

  // The person types one line, and claude answers it in the same session.
  await person.type("The code word is HERON. Reply only OK.");
  await w
    .until("claude to answer the person's line", () => linesAfter(file, "The code word is HERON.").some((line) => line.includes('"type":"assistant"')), 120_000)
    .catch((error: Error) => assert.fail(`${error.message} The screen:\n${person.screen()}`));

  // The person leaves, and the run goes on.
  await person.type("/exit");
  await w
    .until("the join to end", () => /JOIN EXIT \d+/.test(person.screen()), 60_000)
    .catch((error: Error) => assert.fail(`${error.message} The screen:\n${person.screen()}`));
  assert.match(person.screen(), /JOIN EXIT 0/);
  person.stop();

  const ended = await w.wait(id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = ended.stdout.trim();
  assert.match(result, /JOINED/);
  assert.match(result, /HERON/, "the member knows what the person said in its session");
  report(t, id, result);

  const turns = turnsOf(w, id, "agent");
  assert.equal(turns.length, 2, "the cut turn and the one after the person left");
  assert.equal(turns[1]!.prompt, CONTINUE_TASK);
  assert.equal(sessionOf(w, id, "agent"), sessionId, "the member went on in the session the person joined");
  const texts = sessionById(w, sessionId).texts;
  const told = texts.findIndex((text) => text.includes("The code word is HERON."));
  assert.ok(told >= 0, "the person's line is in claude's session");
  assert.ok(texts.lastIndexOf(CONTINUE_TASK) > told, "Continue the task came after the person's line, in the same session");
  assert.equal(readMembers(runOf(w, id)).agent?.hold, undefined, "the join let go of its hold");
  assertHaiku(t, w, id);
}
