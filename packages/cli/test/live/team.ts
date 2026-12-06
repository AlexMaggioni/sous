// The live stories of helpers, setup and the page's JSON: 12, 13 and 15. stories.test.ts runs them.
// Their fake twins are in test/helper-runs.test.ts, test/setup.test.ts and test/page-actions.test.ts.

import assert from "node:assert/strict";
import { copyFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Home, Run } from "@sous-run/view";
import { api, apiWhen } from "../helpers/api.js";
import { CONTINUE, GATED_IMPLEMENTER, ONLY, addWaitScript, assertHaiku, gated, haikuAgent, liveWorld, onHaiku, recordOf, report, runOf, sessionById, sessionOf, thread, turnsOf } from "./world.js";
import { readMessages, readTranscript } from "../../src/store.js";

/** The code word of each part of story 12. Only the reader's agent file holds them. */
const PARTS: Record<string, string> = { "Part A.": "ALPHA-12", "Part B.": "BETA-12" };

/**
 * Whether the member's session took in the message from this helper: as a turn's prompt after the
 * note that says who it is from, or inside a note as an earlier message from it. On Claude Code the
 * note ends with a blank line.
 */
function tookIn(texts: string[], from: string, text: string): boolean {
  const asPrompt = texts.some((one, at) => one === text && (texts[at - 1] ?? "").endsWith(`The message below is from ${from}.\n\n`));
  return asPrompt || texts.some((one) => one.includes(`An earlier message to you, from ${from}:\n\n${text}`));
}

export async function story12(t: TestContext) {
  const w = liveWorld(t);
  w.agent(
    "reader",
    haikuAgent(
      "reader",
      [
        "You are a reader. Your prompt names one part, A or B. The code word of part A is ALPHA-12, and the code word of part B is BETA-12.",
        `Call the tool mcp__sous__handoff once, with to "done" and the code word of your part alone as the message, then end your turn. ${ONLY}`,
      ].join("\n"),
    ),
  );
  // The brief names no code word, so the member learns them only from its helpers' messages.
  const brief = [
    "You lead two readers. Each reader sends you back a code word in capitals with a number, such as WORD-99, and the whole text of its message is that code word. Do these steps in order.",
    'Step 1: call the tool mcp__sous__start with name "reader" and prompt "Part A."',
    'Step 2: call the tool mcp__sous__start with name "reader" and prompt "Part B."',
    "Step 3: end your turn without calling any other tool. Each code word comes back to you in a later prompt, as a message from reader or from reader-2.",
    'Step 4: once you have the code words of both readers, call the tool mcp__sous__handoff with to "done" and message "BOTH <the code word from reader> <the code word from reader-2>", with the two code words in place of the brackets. While you have only one of them, end your turn without calling any tool, and the other comes.',
    "Read no files and run no commands.",
  ].join("\n");
  assert.doesNotMatch(brief, /ALPHA|BETA/);

  const id = await w.start(...onHaiku("agent"), brief);
  const ended = await w.wait(id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = ended.stdout.trim();
  assert.match(result, /ALPHA-12/);
  assert.match(result, /BETA-12/);
  report(t, id, result);

  // Each helper is a run of its own, done, in the starter's folder, and its result is the code word of its part.
  const record = recordOf(w, id);
  assert.deepEqual(
    record.helpers?.map((helper) => [helper.name, helper.member]),
    [
      ["reader", "agent"],
      ["reader-2", "agent"],
    ],
  );
  const parts = new Set<string>();
  for (const helper of record.helpers!) {
    const child = recordOf(w, helper.id);
    assert.equal(child.status, "done");
    assert.deepEqual(child.parent, { run: id, member: "agent", name: helper.name });
    assert.equal(realpathSync(child.folder), realpathSync(record.folder), "a helper works in its starter's folder");
    const [first] = readMessages(runOf(w, helper.id));
    const word = PARTS[first!.text];
    assert.ok(word, `the brief of ${helper.name} names a part: ${first!.text}`);
    parts.add(first!.text);
    assert.match(child.result ?? "", new RegExp(word), `${helper.name} handed the code word of its part`);
  }
  assert.equal(parts.size, 2, "the two helpers got the two parts");

  // Both results came back as messages, and the member waited for them rather than being told to go on.
  const rows = thread(w, id);
  assert.equal(rows.length, 4, JSON.stringify(rows));
  assert.deepEqual(rows[0]!.slice(0, 3), [1, "person", "agent"]);
  assert.deepEqual(new Set([rows[1]![1], rows[2]![1]]), new Set(["reader", "reader-2"]));
  assert.deepEqual([rows[1]![2], rows[2]![2]], ["agent", "agent"]);
  assert.deepEqual(rows[3]!.slice(1, 3), ["agent", "done"]);
  assert.ok(!turnsOf(w, id, "agent").some((turn) => turn.prompt === CONTINUE), "the member waits for its helpers rather than being told to continue");

  // The member's session took in each helper's message, as sous wrote it, with who it is from.
  const texts = sessionById(w, sessionOf(w, id, "agent")).texts;
  for (const [, from, , text] of [rows[1]!, rows[2]!]) {
    assert.ok(tookIn(texts, from, text), `the member's session holds the message from ${from}: ${JSON.stringify(texts)}`);
  }
  // It learned the code words from those messages alone: its only tools were start and handoff.
  const tools = readTranscript(runOf(w, id), "agent").filter((line) => line.kind === "toolCall").map((line) => line.toolName);
  assert.deepEqual([...new Set(tools)].sort(), ["mcp__sous__handoff", "mcp__sous__start"]);

  // sous status lists the helpers under their run.
  const [readerId, reader2Id] = record.helpers!.map((helper) => helper.id);
  const lines = (await w.sous("status")).stdout.trimEnd().split("\n");
  assert.equal(lines.length, 3, lines.join("\n"));
  assert.match(lines[0]!, new RegExp(`^${id}\\s+done\\s+.*ALPHA-12`));
  assert.match(lines[1]!, new RegExp(`^  ${readerId}\\s+done\\s+reader: `));
  assert.match(lines[2]!, new RegExp(`^  ${reader2Id}\\s+done\\s+reader-2: `));
  assert.match((await w.sous("status", id)).stdout, new RegExp(`helpers:\\n  reader  ${readerId}  done\\n  reader-2  ${reader2Id}  done`));
  assertHaiku(t, w, id);
}

export async function story13(t: TestContext) {
  const w = liveWorld(t);
  w.write(".gitignore", ".env\n");
  w.git(w.projectDir, "add", ".gitignore");
  w.git(w.projectDir, "commit", "--quiet", "-m", "Ignore .env");
  w.write(".env", "DATABASE_URL=postgres://localhost/app\n");
  w.agent(
    "setup",
    haikuAgent(
      "setup",
      [
        "You check that a worktree has its .env file. Each time you get a prompt, do only this:",
        "1. Run the shell command `test -f .env && echo present || echo absent` with the Bash tool, in the current folder.",
        '2. If it printed absent, call the tool mcp__sous__handoff with to "person" and message "MISSING .env", then end your turn.',
        '3. If it printed present, call the tool mcp__sous__handoff with to "agent" and message "READY-13", then end your turn.',
        "Never make, copy or change a file, and never make a .env yourself: only the person puts it there. Read no files, run no other command, and skip any other step your prompt asks for.",
      ].join("\n"),
    ),
  );
  const brief = 'Call the tool mcp__sous__handoff once, with to "done" and message "PORTED-13". Do nothing else.';

  const id = await w.start(...onHaiku("agent"), brief);
  const asked = await w.wait(id);
  assert.equal(asked.code, 3, asked.stdout + asked.stderr);
  assert.match(asked.stdout, /MISSING \.env/);
  const folder = recordOf(w, id).folder;
  assert.equal(realpathSync(folder), realpathSync(join(w.home, "worktrees", id)), "the run has a new worktree");
  assert.ok(!existsSync(join(folder, ".env")), "the new worktree has no .env");
  const [first] = turnsOf(w, id, "setup");
  assert.match(first!.prompt, /^Get this new worktree ready for the team\./);
  assert.match(first!.prompt, /read the project's own instructions/i);
  assert.match(first!.prompt, /tests/);
  assert.match(first!.prompt, /person/);
  assert.ok(!first!.prompt.includes(brief), "setup readies the worktree and does not get the brief");

  copyFileSync(join(w.projectDir, ".env"), join(folder, ".env"));
  const told = await w.sous("tell", id, "The .env is there now.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  assert.equal(told.stdout.trim(), "Sent to setup.");
  const ended = await w.wait(id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = ended.stdout.trim();
  assert.match(result, /PORTED-13/);
  report(t, id, result);

  const rows = thread(w, id);
  assert.deepEqual(
    rows.map(([seq, from, to]) => [seq, from, to]),
    [
      [1, "person", "setup"],
      [2, "setup", "person"],
      [3, "person", "setup"],
      [4, "setup", "agent"],
      [5, "person", "agent"],
      [6, "agent", "done"],
    ],
  );
  assert.match(rows[3]![3], /READY-13/);
  assert.equal(rows[4]![3], brief);
  const setupTurns = turnsOf(w, id, "setup");
  assert.equal(setupTurns.length, 2);
  assert.equal(setupTurns[1]!.prompt, "The .env is there now.");
  const setupTexts = sessionById(w, sessionOf(w, id, "setup")).texts;
  assert.ok(setupTexts.some((text) => text.startsWith("Get this new worktree ready")), "setup's first prompt is in its session");
  assert.ok(setupTexts.includes("The .env is there now."), "setup goes on in its session with the person's answer");
  const [team, ...more] = turnsOf(w, id, "agent");
  assert.equal(more.length, 0);
  assert.equal(team!.prompt, brief, "the start member's first turn gets the brief as its exact prompt");
  const teamTexts = sessionById(w, sessionOf(w, id, "agent")).texts;
  assert.ok(
    teamTexts.some((text) => /from setup:/.test(text) && /READY-13/.test(text)),
    `setup's message reaches the start member in the note: ${JSON.stringify(teamTexts)}`,
  );
  assert.equal(readFileSync(join(folder, ".env"), "utf8"), "DATABASE_URL=postgres://localhost/app\n", "setup left the .env as the person put it");
  assertHaiku(t, w, id);
}

export async function story15(t: TestContext) {
  const w = liveWorld(t);
  addWaitScript(w);
  w.agent("implementer", haikuAgent("implementer", GATED_IMPLEMENTER));
  w.agent(
    "reviewer",
    haikuAgent(
      "reviewer",
      [
        "You are the reviewer of a test team. When a message comes, do these two steps and nothing else.",
        "1. Run the shell command ./wait.sh 20 with the Bash tool, in the current folder, and wait for it to finish.",
        '2. Call the tool mcp__sous__handoff with to "done" and message "APPROVED-15", then end your turn.',
      ].join("\n"),
    ),
  );
  w.workflow("gated", gated());
  const id = await w.start("gated");
  const url = await w.serve();

  // While the reviewer's turn runs, its member has a now line that says what it does, and it is lit.
  const member = (run: Run, name: string) => run.members.find((one) => one.name === name);
  const running = await apiWhen<Run>(url, `/api/runs/${id}`, "the reviewer's now line", (run) => /wait\.sh/.test(member(run, "reviewer")?.now ?? ""), 240_000);
  assert.equal(member(running, "reviewer")!.lit, true, "the reviewer holds the work while its turn runs");
  assert.equal(member(running, "implementer")!.now, undefined, "the implementer's turn has ended, so it has no now line");
  assert.equal(member(running, "implementer")!.lit, false);

  // Each handoff is an entry with who, to whom and the text. The route's command shows on it: the
  // run that failed as an entry of its own, then the one that passed on the handoff, each with its
  // command, its time and its output.
  const [brief, failed, handed, ...rest] = running.thread;
  assert.equal(rest.length, 0, JSON.stringify(running.thread, null, 2));
  assert.ok(brief!.kind === "brief", JSON.stringify(brief));
  assert.equal(brief.from, "person");
  assert.deepEqual(brief.to, ["implementer"]);
  assert.match(brief.text, /Follow your own instructions exactly\.$/);
  assert.ok(failed!.kind === "failed", JSON.stringify(failed));
  assert.deepEqual([failed.from, failed.to], ["implementer", "reviewer"]);
  assert.ok(handed!.kind === "message", JSON.stringify(handed));
  assert.equal(handed.from, "implementer");
  assert.deepEqual(handed.to, ["reviewer"]);
  assert.match(handed.text, /READY-WITH-FILE/);
  assert.ok(handed.check, "the handoff carries the command that passed");
  for (const check of [failed.check, handed.check]) {
    assert.match(check.command, /test -f fixed\.txt/, "the entry names the command");
    assert.ok(Number.isInteger(check.ms) && check.ms >= 0, `the entry gives the command's time: ${check.ms}`);
  }
  assert.equal(failed.check.code, 1, "the first command failed with exit code 1");
  assert.match(failed.check.output, /fixed\.txt is missing/);
  assert.equal(handed.check.code, 0, "the second command passed");
  assert.match(handed.check.output, /checks passed: 12 tests/);

  // The team's graph has the workflow's two routes.
  assert.deepEqual(
    running.team?.routes.map((route) => [route.from, route.to]),
    [
      ["implementer", "reviewer"],
      ["reviewer", "done"],
    ],
  );

  // The turn ends: no member has a now line or is lit, the thread ends with the handoff to done,
  // and the result is the run's.
  const done = await apiWhen<Run>(url, `/api/runs/${id}`, "the run to end", (run) => run.status === "done", 240_000);
  assert.deepEqual(
    done.members.filter((one) => one.now !== undefined || one.lit).map((one) => one.name),
    [],
    "no member holds the work of a run that is done",
  );
  const last = done.thread.at(-1)!;
  assert.ok(last.kind === "result", JSON.stringify(last));
  assert.deepEqual([last.from, last.to], ["reviewer", ["done"]]);
  assert.match(last.text, /APPROVED-15/);
  assert.match(done.result ?? "", /APPROVED-15/, "the run has the result");
  const home = await api<Home>(url, "/api/home");
  const row = home.runs.find((one) => one.id === id);
  assert.ok(row, `/api/home lists run ${id}`);
  assert.equal(row.status, "done", "/api/home lists the run as done");
  assert.equal(row.needsYou, false);
  report(t, id, recordOf(w, id).result ?? "");
  assertHaiku(t, w, id);
}
