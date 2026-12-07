// The 16 user stories of docs/features/teams/DESIGN.md, the live story of the page in
// docs/features/view/DESIGN.md as story 17, the two live refusals of a member's sous: line in
// docs/features/schedules/DESIGN.md as stories 18 and 19, and the textkit scout on a schedule from
// the same design as story 20, on the real claude and codex, with your own login.
// Each story runs the built sous command as a process in a new temporary project with a new
// temporary SOUS_HOME, and checks what a person would see: the exit code of sous wait, status,
// log, the result, and the files in the run's folder. It allows for the model's wording: it checks
// code words and structure, not whole sentences. test/stories.test.ts and its twins run the same
// stories on the fake programs on every push.
//
// It is off by default, and spends real tokens. Every member of every run on Claude Code is on
// haiku at low effort, and each story checks that every session it made ran on haiku. Story 19's
// member is on Codex, on gpt-6-luna at low effort, and the story checks each rollout Codex kept for
// it. Build first, then run it from packages/cli without test/with-temp-home.mjs, since it needs
// your own login:
//
//   pnpm --filter @sous-run/cli build
//   cd packages/cli && env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID -u SOUS_MEMBER -u SOUS_RUN_ID SOUS_LIVE=1 ../../node_modules/.bin/tsx --test test/live/stories.test.ts
//
// It finds claude on PATH, or at SOUS_LIVE_CLAUDE. Story 10 needs tmux. Story 17 answers in the
// page in Chromium, which `pnpm --filter @sous-run/cli exec playwright install chromium` installs.
// Story 9 sends its member's requests through limit-proxy.ts, a proxy on 127.0.0.1 that fakes the
// usage limit. Claude keeps the sessions under your CLAUDE_CONFIG_DIR, or ~/.claude, as a session
// you open by hand. Story 19 finds codex on PATH, and Codex keeps its rollouts under your
// CODEX_HOME, or ~/.codex. The stories run one at a time, each with a few minutes to end. This file
// holds stories 1 to 4 and 16 to 20. The others are in person.ts, resume.ts and team.ts next to it.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { after, describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { homePaths } from "../../src/home.js";
import { listRuns, readMembers, readMessages, readThread } from "../../src/store.js";
import { parseWorkflow } from "../../src/workflow.js";
import { closeBrowser, open } from "../helpers/browser.js";
import { story11, story5, story6, story7 } from "./person.js";
import { story10, story14, story8, story9 } from "./resume.js";
import { story12, story13, story15 } from "./team.js";
import { CONTINUE, GATED_IMPLEMENTER, HAIKU_OPTIONS, LUNA, LUNA_EFFORT, ONLY, assertHaiku, assertLuna, codexAgent, gated, git, haikuAgent, liveWorld, onHaiku, recordOf, report, runOf, sessionById, sessionOf, statusOf, thread, turnsOf, type LiveWorld } from "./world.js";

/** A few minutes for a story, so a slow model turn does not fail the file. */
const STORY = { timeout: 480_000 };

/** True when the turn called the handoff tool. */
const handedOff = (lines: Array<{ kind: string; toolName?: string }>) => lines.some((line) => line.kind === "toolCall" && /handoff/.test(line.toolName ?? ""));

async function story1(t: TestContext) {
  const w = liveWorld(t);
  const prompt = `Reply to this note from "the team" (cost: $5, in 'src/a b.ts') by calling the tool mcp__sous__handoff once, with to "done" and message "BANANA-7". Do nothing else.`;
  const started = await w.sous("run", ...onHaiku("agent"), prompt);
  assert.equal(started.code, 0, started.stdout + started.stderr);
  const id = started.stdout.trim();
  assert.match(id, /^\S+$/, "sous run prints the run's id alone");

  const waited = await w.wait(id);
  assert.equal(waited.code, 0, waited.stdout + waited.stderr);
  const result = recordOf(w, id).result ?? "";
  assert.equal(waited.stdout.trim(), result.trim());
  assert.match(result, /BANANA-7/);
  report(t, id, result);

  // A new worktree, on a branch of the run's own, that stays when the run ends.
  const folder = join(w.home, "worktrees", id);
  assert.ok(existsSync(folder), "the run made its worktree");
  assert.equal(realpathSync(recordOf(w, id).folder), realpathSync(folder));
  assert.equal(w.git(folder, "branch", "--show-current"), `sous/${id}`);

  assert.deepEqual(thread(w, id), [
    [1, "person", "agent", prompt],
    [2, "agent", "done", result],
  ]);
  const status = await statusOf(w, id);
  assert.equal(status.status, "done");
  assert.equal(status.result, result);

  const turns = turnsOf(w, id, "agent");
  assert.equal(turns.length, 1, "one turn");
  assert.equal(turns[0]!.prompt, prompt, "the prompt is the brief, exactly as typed");
  assert.ok(sessionById(w, sessionOf(w, id, "agent")).texts.includes(prompt), "claude's own session holds the prompt as typed");
  assertHaiku(t, w, id);
}

async function story2(t: TestContext) {
  const w = liveWorld(t);
  w.agent("implementer", haikuAgent("implementer", `You are the implementer of a test team. When a message comes, call the tool mcp__sous__handoff once, with to "reviewer" and message "PEAR-IMPLEMENTED". ${ONLY}`));
  w.agent("reviewer", haikuAgent("reviewer", `You are the reviewer of a test team. When a message comes, call the tool mcp__sous__handoff once, with to "done" and message "PEAR-APPROVED". ${ONLY}`));
  const brief = "Pass the pear down the team.";

  const run = await w.runToEnd("--team", "implementer,reviewer", ...onHaiku("implementer", "reviewer"), brief);
  assert.equal(run.status, "done");
  const result = run.result ?? "";
  assert.match(result, /PEAR-APPROVED/);
  report(t, run.id, result);

  const rows = thread(w, run.id);
  assert.deepEqual(
    rows.map(([seq, from, to]) => [seq, from, to]),
    [
      [1, "person", "implementer"],
      [2, "implementer", "reviewer"],
      [3, "reviewer", "done"],
    ],
  );
  assert.equal(rows[0]![3], brief);
  assert.match(rows[1]![3], /PEAR-IMPLEMENTED/);
  assert.equal(rows[2]![3], result);

  // Two sessions. The reviewer's prompt is the implementer's message, and its note holds the brief and the sender.
  const implementer = sessionOf(w, run.id, "implementer");
  const reviewer = sessionOf(w, run.id, "reviewer");
  assert.notEqual(reviewer, implementer);
  assert.equal(turnsOf(w, run.id, "implementer")[0]!.prompt, brief);
  assert.equal(turnsOf(w, run.id, "reviewer")[0]!.prompt, rows[1]![3]);
  const note = sessionById(w, reviewer).texts.find((text) => text.includes("The brief of this run")) ?? "";
  assert.ok(note.includes(brief), `the reviewer's note holds the brief: ${note}`);
  assert.match(note, /from implementer\./);

  const log = await w.sous("log", run.id);
  assert.equal(log.code, 0, log.stderr);
  assert.match(log.stdout, /^-- #2 implementer -> reviewer\b.*\n.*PEAR-IMPLEMENTED/m);
  assert.match(log.stdout, /^-- #3 reviewer -> done\b.*\n.*PEAR-APPROVED/m);
  assertHaiku(t, w, run.id);
}

async function story3(t: TestContext) {
  const w = liveWorld(t);
  w.agent(
    "implementer",
    haikuAgent(
      "implementer",
      [
        "You are the implementer in a review game of a test team. Each turn, do exactly one of these, then end your turn.",
        '- When your prompt is the brief of the run, call the tool mcp__sous__handoff with to "reviewer" and message "FIRST-TRY".',
        '- When your prompt holds ADD-A-TEST, call the tool mcp__sous__handoff with to "reviewer" and message "SECOND-TRY TESTED".',
        ONLY,
      ].join("\n"),
    ),
  );
  w.agent(
    "reviewer",
    haikuAgent(
      "reviewer",
      [
        "You are the reviewer in a review game of a test team. Your prompt ends with a message from the implementer. Do these two steps in order, then end your turn.",
        "1. As plain text in your answer, not in a tool call, write one line that copies the implementer's message and says whether it holds the word TESTED.",
        "2. Call the tool mcp__sous__handoff once, as that line decides. Its message is the code word alone, never your line:",
        '   - If the message holds the word TESTED, the review is over: call it with to "done" and message "APPROVED-3".',
        '   - If the message does not hold the word TESTED, call it with to "implementer" and message "ADD-A-TEST".',
        ONLY,
      ].join("\n"),
    ),
  );
  w.workflow(
    "review-loop",
    [
      "---",
      "name: review-loop",
      "inputs:",
      "  bug: { type: string, required: true }",
      "start: implementer",
      "team:",
      "  implementer:",
      ...HAIKU_OPTIONS,
      "    to: [reviewer]",
      "  reviewer:",
      "    fresh: true",
      ...HAIKU_OPTIONS,
      "    to:",
      "      implementer: {}",
      "      done: {}",
      "---",
      "Play the review game on {{bug}}. Follow your own instructions exactly.",
      "",
    ].join("\n"),
  );
  const brief = "Play the review game on the parser bug. Follow your own instructions exactly.";

  const run = await w.runToEnd("review-loop", "--bug", "the parser bug");
  assert.equal(run.status, "done");
  const result = run.result ?? "";
  assert.match(result, /APPROVED-3/);
  report(t, run.id, result);

  const rows = thread(w, run.id);
  assert.deepEqual(
    rows.map(([seq, from, to]) => [seq, from, to]),
    [
      [1, "person", "implementer"],
      [2, "implementer", "reviewer"],
      [3, "reviewer", "implementer"],
      [4, "implementer", "reviewer"],
      [5, "reviewer", "done"],
    ],
  );
  assert.equal(rows[0]![3], brief, "the brief with its input filled in");
  for (const [at, word] of [[1, "FIRST-TRY"], [2, "ADD-A-TEST"], [3, "SECOND-TRY"], [4, "APPROVED-3"]] as const) assert.match(rows[at]![3], new RegExp(word));

  // The implementer answers in the same session, and is not given the brief again.
  const implementer = turnsOf(w, run.id, "implementer");
  assert.equal(implementer.length, 2);
  assert.equal(implementer[0]!.prompt, brief);
  assert.equal(implementer[1]!.prompt, rows[2]![3]);
  const texts = sessionById(w, sessionOf(w, run.id, "implementer")).texts;
  assert.ok(texts.includes(rows[2]![3]), "the implementer's one session holds the reviewer's answer");
  assert.equal(texts.filter((text) => text.includes(brief)).length, 1, "the brief reached the implementer once");

  // The fresh reviewer starts a new session for each handoff, and each new session gets the brief.
  const reviews = w.sessions().filter((session) => !session.subagent && (session.texts.includes(rows[1]![3]) || session.texts.includes(rows[3]![3])));
  assert.equal(reviews.length, 2, "two reviewer sessions");
  assert.notEqual(reviews[0]!.id, reviews[1]!.id);
  for (const review of reviews) {
    assert.equal(review.texts.filter((text) => text === rows[1]![3] || text === rows[3]![3]).length, 1, "each reviewer session got one of the two handoffs");
    assert.ok(review.texts.some((text) => text.includes("The brief of this run") && text.includes(brief)), "each new reviewer session gets the brief");
  }
  assertHaiku(t, w, run.id);
}

async function story4(t: TestContext) {
  const w = liveWorld(t);
  w.agent("implementer", haikuAgent("implementer", GATED_IMPLEMENTER));
  w.agent("reviewer", haikuAgent("reviewer", `You are the reviewer of a test team. When a message comes, call the tool mcp__sous__handoff once, with to "done" and message "APPROVED-4". ${ONLY}`));
  w.workflow("gated", gated());

  const run = await w.runToEnd("gated");
  assert.equal(run.status, "done");
  const result = run.result ?? "";
  assert.match(result, /APPROVED-4/);
  report(t, run.id, result);

  // The refused handoff and the one that went through were in the implementer's one turn.
  const [implementer, ...more] = turnsOf(w, run.id, "implementer");
  assert.equal(more.length, 0, "one implementer turn");
  const refused = implementer!.lines.filter((line) => line.kind === "toolResult" && line.isError && /fixed\.txt is missing/.test(line.text));
  assert.equal(refused.length, 1, "the agent got the command's output when its first handoff was refused");
  assert.ok(existsSync(join(recordOf(w, run.id).folder, "fixed.txt")));

  const messages = readMessages(runOf(w, run.id));
  assert.deepEqual(
    messages.map((m) => [m.from, m.to]),
    [
      ["person", "implementer"],
      ["implementer", "reviewer"],
      ["reviewer", "done"],
    ],
  );
  assert.match(messages[1]!.text, /READY-WITH-FILE/);
  assert.equal(messages[1]!.command?.code, 0);
  assert.match(messages[1]!.command?.output ?? "", /checks passed: 12 tests/);

  // The reviewer's prompt is the message with the command's output below it.
  const prompt = turnsOf(w, run.id, "reviewer")[0]!.prompt;
  assert.ok(prompt.startsWith(messages[1]!.text), prompt);
  assert.ok(prompt.indexOf("checks passed: 12 tests") > messages[1]!.text.length, prompt);

  // The short thread shows the failed command and the one that passed, one line each.
  const status = await w.sous("status", run.id);
  assert.equal(status.code, 0, status.stderr);
  assert.match(status.stdout, /^ {3}implementer -> reviewer: the command `.*` failed with exit code 1$/m);
  assert.match(status.stdout, /^#2 implementer -> reviewer \(the command passed\): .*READY-WITH-FILE/m);
  assertHaiku(t, w, run.id);
}

async function story16(t: TestContext) {
  const w = liveWorld(t);
  const prompt = [
    "This task takes two turns.",
    "In this first turn, call no tool at all: reply with the one word WAITING and end your turn.",
    `Your next prompt will be "${CONTINUE}" When it comes, call the tool mcp__sous__handoff once, with to "done" and message "SUMMARY-16".`,
  ].join(" ");

  const run = await w.runToEnd(...onHaiku("agent"), prompt);
  assert.equal(run.status, "done");
  const result = run.result ?? "";
  assert.match(result, /SUMMARY-16/);
  report(t, run.id, result);

  const turns = turnsOf(w, run.id, "agent");
  assert.equal(turns.length, 2);
  assert.ok(!handedOff(turns[0]!.lines), "the first turn ended without a handoff");
  assert.equal(turns[1]!.prompt, CONTINUE);
  const texts = sessionById(w, sessionOf(w, run.id, "agent")).texts;
  assert.ok(texts.indexOf(CONTINUE) > texts.indexOf(prompt) && texts.indexOf(prompt) >= 0, "the same session goes on");
  // The text of the silent turn reached nobody.
  assert.deepEqual(thread(w, run.id), [
    [1, "person", "agent", prompt],
    [2, "agent", "done", result],
  ]);
  assertHaiku(t, w, run.id);
}

async function story17(t: TestContext) {
  const w = liveWorld(t);
  w.agent(
    "picker",
    haikuAgent(
      "picker",
      [
        "You are the picker of a test team. Do these two steps, one turn each.",
        'Step 1: call the tool mcp__sous__handoff with to "person" and message "COLOR?", then end your turn.',
        'Step 2: when the answer comes, call the tool mcp__sous__handoff with to "done" and message "PICKED <the answer>", with the answer in place of the brackets, then end your turn.',
        ONLY,
      ].join("\n"),
    ),
  );
  w.workflow("color", ["---", "team:", "  picker:", ...HAIKU_OPTIONS, "    to: [person, done]", "---", "Pick a color. Follow your own instructions exactly.", ""].join("\n"));

  const id = await w.start("color");
  const asked = await w.wait(id);
  assert.equal(asked.code, 3, asked.stdout + asked.stderr);
  assert.match(asked.stdout, /COLOR\?/);

  // The person opens the run's page, and answers as the strip and the box ask.
  const url = await w.serve();
  const story = await open(new URL(`/runs/${id}`, url).href, "desktop", "light");
  const { page } = story;
  await page.getByRole("button", { name: "Fold the thread" }).click();
  const strip = page.locator("#canvas-wrap button.peek.needs");
  await strip.waitFor({ state: "visible" });
  assert.match((await strip.textContent()) ?? "", /picker asks you[\s\S]*COLOR\?[\s\S]*Answer/);
  await strip.click();
  await page.locator('#composer textarea[aria-label="Your answer"]:focus').waitFor({ state: "attached" });
  await page.getByRole("textbox", { name: "Your answer" }).fill("TEAL");
  await page.getByRole("button", { name: "Send answer" }).click();

  // The answer starts the picker's next turn, and the run goes on to done.
  await w.until("the picker's next turn, with TEAL in its prompt", () => (turnsOf(w, id, "picker")[1]?.prompt ?? "").includes("TEAL"));
  const ended = await w.wait(id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = ended.stdout.trim();
  assert.match(result, /PICKED TEAL/);
  report(t, id, result);
  await page.locator("#pane .msg.result", { hasText: "PICKED TEAL" }).waitFor({ state: "visible" });

  const rows = thread(w, id);
  assert.deepEqual(
    rows.map(([seq, from, to]) => [seq, from, to]),
    [
      [1, "person", "picker"],
      [2, "picker", "person"],
      [3, "person", "picker"],
      [4, "picker", "done"],
    ],
  );
  assert.equal(rows[2]![3], "TEAL", "the box sent the answer as typed");
  assert.equal(turnsOf(w, id, "picker").length, 2, "the answer started one turn");
  assertHaiku(t, w, id);
  await story.close();
}

/** The note sous adds to the thread when the member limited calls sous discard, which its line leaves out. */
const REFUSAL_NOTE = "The member limited called sous discard, which its sous: line does not allow. It may call sous status.";

/** What the refused sous discard prints, after "sous: ". */
const REFUSAL = "The member limited may call sous status. sous discard is not one of them.";

/**
 * Stories 18 and 19: a member whose sous: line lists only status runs sous discard in its own
 * shell. The note in the run's thread proves the marker reached that shell, since only a process
 * with SOUS_MEMBER set can write it. The member hands off to done with what the command printed.
 */
async function refusal(t: TestContext, program: "claude" | "codex") {
  const w = liveWorld(t);
  const since = new Date();
  const instructions = "You are the member limited of a test team. Do exactly what the brief asks, step by step, and nothing else.";
  if (program === "claude") w.agent("limited", haikuAgent("limited", instructions));
  else w.agent("limited", codexAgent("limited", instructions), "codex");
  const options = program === "claude" ? HAIKU_OPTIONS : [`    model: ${LUNA}`, `    effort: ${LUNA_EFFORT}`];
  const brief = [
    "Do these two steps in order, then end your turn.",
    `1. Run the shell command \`sous discard r-none\` once${program === "claude" ? " with the Bash tool" : " in your shell"}, in the current folder. sous refuses it and prints why.`,
    '2. Call the sous tool handoff once, with to "done" and as message the text the command printed, word for word.',
    "Read no files, and run no other command.",
  ].join("\n");
  w.workflow("limited", ["---", "team:", "  limited:", "    sous: [status]", ...options, "    to: [done]", "---", brief, ""].join("\n"));

  const run = await w.runToEnd("limited");
  assert.equal(run.status, "done");
  const result = run.result ?? "";
  report(t, run.id, result);

  const notes = readThread(runOf(w, run.id)).flatMap((item) => ("note" in item ? [item.note] : []));
  assert.ok(notes.includes(REFUSAL_NOTE), `the thread has the refusal's note. Its notes:\n${notes.join("\n")}`);
  assert.ok(result.includes(REFUSAL), `the member handed off what sous printed: ${result}`);
  assert.deepEqual(
    thread(w, run.id).map(([seq, from, to]) => [seq, from, to]),
    [
      [1, "person", "limited"],
      [2, "limited", "done"],
    ],
  );
  if (program === "claude") assertHaiku(t, w, run.id);
  else assertLuna(t, w, since, run.id);
}

/** setup-textkit.sh, which copies the textkit example into a git repository of its own. */
const SETUP_TEXTKIT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../examples/setup-textkit.sh");

/** The ids of the ticket runs in the world's home. */
const ticketRuns = (w: LiveWorld) => listRuns(homePaths(w.home)).filter((id) => recordOf(w, id).workflow?.name === "ticket");

/** True once each member of the run that has a session has an answer in it. */
function answered(w: LiveWorld, id: string): boolean {
  const ids = Object.values(readMembers(runOf(w, id))).flatMap((member) => (member.sessionId ? [member.sessionId] : []));
  const sessions = w.sessions();
  return ids.length > 0 && ids.every((sessionId) => sessions.some((session) => session.id === sessionId && session.models.length > 0));
}

/**
 * Story 20: the textkit scout on a schedule. A copy of textkit, made by setup-textkit.sh, has an
 * agent on haiku at low effort for each member of scout.md and ticket.md, committed so a ticket
 * run's worktree has them too. The scout is turned on, and a round after the next top of the hour
 * fires it. It claims TK-1 and TK-2, which say Status: Todo, and then starts a ticket run for each
 * with the claimed ticket's text, which says Status: In progress. The story stops the ticket runs
 * once each has an answer, since the gate is about the scout. The round at the next hour fires the
 * scout again, and it starts no ticket run.
 */
async function story20(t: TestContext) {
  const w = liveWorld(t);
  const textkit = join(w.dir, "textkit");
  execFileSync(SETUP_TEXTKIT, [textkit], { stdio: "ignore" });
  const tickets = join(textkit, "tickets");
  const members = ["scout", "ticket"].flatMap((name) => {
    const file = join(textkit, ".sous", "workflows", `${name}.md`);
    const parsed = parseWorkflow(readFileSync(file, "utf8"), file);
    assert.deepEqual(parsed.problems, [], file);
    return Object.keys(parsed.workflow!.team.members);
  });
  mkdirSync(join(textkit, ".claude", "agents"), { recursive: true });
  for (const name of members) {
    const instructions =
      name === "scout"
        ? "You are the scout of the textkit project. Do what the brief asks, step by step, with the Bash tool, and nothing else."
        : `You are the ${name} of a test team. Reply with the one word READY and end your turn. ${ONLY}`;
    writeFileSync(join(textkit, ".claude", "agents", `${name}.md`), haikuAgent(name, instructions));
  }
  git(textkit, "add", ".claude");
  git(textkit, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", "The agents on haiku");

  const on = await w.sousIn(textkit, "schedule", "on", "scout");
  assert.equal(on.code, 0, on.stdout + on.stderr);
  const entry = (JSON.parse(readFileSync(join(w.home, "schedule-state.json"), "utf8")) as { schedules: Array<{ workflow: string; handled: string }> }).schedules.find((e) => e.workflow === "scout");
  assert.ok(entry, "schedule-state.json has an entry for scout");
  // The scout runs at the top of each hour, in the machine's local time.
  const hour = new Date(Date.parse(entry.handled));
  hour.setMinutes(0, 0, 0);
  hour.setHours(hour.getHours() + 1);
  const round = async (ms: number) => {
    const r = await w.sous("_round", "--at", new Date(ms).toISOString());
    assert.equal(r.code, 0, r.stdout + r.stderr);
    return r.stdout.split("\n").filter(Boolean);
  };

  const [first, ...more] = await round(hour.getTime() + 60_000);
  assert.ok(first, "the round fired the scout");
  assert.deepEqual(more, [], "the round fired one run");
  const waited = await w.wait(first);
  assert.equal(waited.code, 0, waited.stdout + waited.stderr);
  report(t, first, (await statusOf(w, first)).result ?? "");

  const runs = ticketRuns(w);
  assert.equal(runs.length, 2, `two ticket runs started: ${runs.join(", ")}`);
  const texts = ["TK-1.md", "TK-2.md"].map((name) => readFileSync(join(tickets, name), "utf8"));
  for (const text of texts) assert.match(text, /^Status: In progress$/m);
  // The scout claims a ticket before it starts its run, so each run's input is the claimed text.
  const inputs = runs.map((id) => recordOf(w, id).inputs.ticket ?? "");
  for (const input of inputs) assert.match(input, /^Status: In progress$/m, `the run started after the claim: ${input}`);
  assert.deepEqual(inputs.map((input) => input.trim()).sort(), texts.map((text) => text.trim()).sort(), "each ticket run has its claimed ticket's text");
  assert.match(readFileSync(join(tickets, "TK-3.md"), "utf8"), /^Status: Backlog$/m);

  await w.until("an answer in each ticket run", () => runs.every((id) => answered(w, id)));
  for (const id of runs) {
    const stopped = await w.sous("stop", id);
    assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  }

  const [second, ...others] = await round(hour.getTime() + 3_600_000);
  assert.ok(second && second !== first, "the next round fired the scout again");
  assert.deepEqual(others, [], "the next round fired one run");
  const again = await w.wait(second);
  assert.equal(again.code, 0, again.stdout + again.stderr);
  assert.deepEqual(ticketRuns(w).sort(), [...runs].sort(), "the second scout started no ticket run");
  assertHaiku(t, w, first, second, ...runs);
}

after(closeBrowser);

describe("the stories on the real claude and codex", { skip: process.env.SOUS_LIVE === "1" ? false : "set SOUS_LIVE=1 to run the stories on the real claude and codex, with your own login" }, () => {
  test("story 1: a prompt alone runs one session to its handoff to done", STORY, story1);
  test("story 2: a team from two names passes work down the chain and ends", STORY, story2);
  test("story 3: a reviewer hands back, the implementer answers, the reviewer finishes", STORY, story3);
  test("story 4: a command on a route fails, the agent gets its output, fixes, and the handoff goes through", STORY, story4);
  test("story 5: an agent hands to the person, who answers with sous tell, and again from the page", STORY, story5);
  test("story 6: a hands-off run answers a question by itself, and the result lists what was assumed", STORY, story6);
  test("story 7: a hands-off run parks on a route with approval: true", STORY, story7);
  test("story 8: the worker is killed mid-turn, sous resume goes on, and no message is read twice", STORY, story8);
  test("story 9: a run pauses at the usage limit and goes on after it", STORY, story9);
  test("story 10: a person joins a member mid-turn, talks, leaves, and the run goes on", { timeout: 600_000 }, story10);
  test("story 11: sous tell reaches an agent while its turn runs", STORY, story11);
  test("story 12: a member starts two helpers and gets both results", STORY, story12);
  test("story 13: the setup agent meets a missing .env and hands to the person with the reason", STORY, story13);
  test("story 14: sous stop, then sous resume, in the same folder with the same sessions", STORY, story14);
  test("story 15: the page's JSON gives the thread, the live turn, a command's line and the team's routes", STORY, story15);
  test("story 16: a turn that ends without a handoff is continued, not passed on", STORY, story16);
  test("story 17: a workflow's member asks the person, who answers from the page, and the run goes on", STORY, story17);
  test("story 18: a Claude Code member runs a sous command its sous: line leaves out, and sous refuses it with a note", STORY, (t) => refusal(t, "claude"));
  test("story 19: a Codex member runs a sous command its sous: line leaves out, and sous refuses it with a note", STORY, (t) => refusal(t, "codex"));
  test("story 20: a scheduled scout claims the two Todo tickets of textkit and starts a ticket run for each, and its next round starts none", STORY, story20);
});
