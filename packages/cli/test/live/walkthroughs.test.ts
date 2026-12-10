// The three walk-throughs of section 12 of docs/features/dynamic-workflows/DESIGN.md on the real
// claude and codex, with your own login: a council of three plain sessions, two on Claude Code and
// one on Codex; best of three builders, each in a worktree of its own; and a hands-off lead on Codex
// that answers its helper's question with sous tell from inside Codex's sandbox, and passes on a new
// instruction from the person. test/walkthroughs.test.ts plays them on the fake programs, call by
// call, on every push.
//
// No file holds a walk-through's shape. Each run is a prompt alone, and its lead starts its helpers
// with the tool start, so the records and the turns show what the lead chose: each helper's program,
// model, effort, place, starter and why. The checks allow for the model's wording, as the live
// stories do: they check code words, structure, the records, the notes sous wrote and each
// question's route, not whole sentences.
//
// It is off by default, and spends real tokens. Every member on Claude Code is on haiku at low
// effort, and every member on Codex on gpt-6-luna at low effort, the lightest model Codex lists, at
// its lowest effort. assertModels checks each session and rollout the world made. A member's request
// to run a command outside Codex's sandbox goes to Codex's own reviewer, which judges it on a model of
// its own, and the check counts those reviews apart. Build first, then run it from packages/cli
// without test/with-temp-home.mjs, since it needs your own login:
//
//   pnpm --filter @sous-run/cli build
//   cd packages/cli && env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID -u SOUS_MEMBER -u SOUS_RUN_ID SOUS_LIVE=1 ../../node_modules/.bin/tsx --test test/live/walkthroughs.test.ts
//
// It finds claude and codex on PATH, and claude at SOUS_LIVE_CLAUDE too. Each walk-through says in
// the test's output what its sessions cost: dollars from Claude Code's sessions, tokens from Codex's
// rollouts.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { homePaths } from "../../src/home.js";
import { listRuns, readMessages, readTranscript, type Message } from "../../src/store.js";
import {
  EFFORT,
  LUNA,
  LUNA_EFFORT,
  MODEL,
  REVIEW,
  addWaitScript,
  assertModels,
  haikuAgent,
  liveWorld,
  onHaiku,
  recordOf,
  report,
  reportCost,
  rolloutsIn,
  runOf,
  sessionById,
  sessionOf,
  type LiveWorld,
  type SousResult,
} from "./world.js";

/** A few minutes for a walk-through, so a slow model turn does not fail the file. */
const STORY = { timeout: 600_000 };

/** One line of `sous status --tree <run> --json`. */
interface TreeRow {
  id: string;
  name?: string;
  starter?: { run: string; member: string };
  depth: number;
  status: string;
  kind: string;
  members: Array<{ name: string; harness: string; model?: string; effort?: string }>;
  place: string;
  branch?: string;
  folder: string;
  why?: string;
  says: string;
}

async function treeOf(w: LiveWorld, id: string): Promise<TreeRow[]> {
  const shown = await w.sous("status", id, "--tree", "--json");
  assert.equal(shown.code, 0, shown.stderr);
  return JSON.parse(shown.stdout) as TreeRow[];
}

/** sous wait on the run, twice when the first wait's timeout passes. */
async function finish(w: LiveWorld, id: string): Promise<SousResult> {
  const ended = await w.wait(id);
  return /The timeout passed/.test(ended.stderr) ? w.wait(id) : ended;
}

/** The shell commands the member ran, in order: the command of each Bash call. */
function commandsOf(w: LiveWorld, id: string, member: string): string[] {
  return readTranscript(runOf(w, id), member)
    .filter((line) => line.kind === "toolCall" && line.toolName === "Bash")
    .map((line) => {
      try {
        return String((JSON.parse(line.text) as { command?: unknown }).command ?? line.text);
      } catch {
        return line.text;
      }
    });
}

/** How many times the member called the sous tool. */
const toolCalls = (w: LiveWorld, id: string, member: string, tool: string) => readTranscript(runOf(w, id), member).filter((line) => line.kind === "toolCall" && line.toolName === `mcp__sous__${tool}`).length;

/**
 * No file held the run's shape: the project has no workflow, the run is the prompt's one member,
 * agent, and each of its helpers came from a call to start in agent's turns.
 */
function noShapeFile(w: LiveWorld, id: string, helpers: number): void {
  assert.ok(!existsSync(join(w.projectDir, ".sous", "workflows")), "the project has no workflow file");
  const record = recordOf(w, id);
  assert.equal(record.workflow, undefined, "the run is a prompt alone");
  assert.deepEqual(Object.keys(record.team.members), ["agent"]);
  assert.equal(record.helpers?.length, helpers, `the lead started ${helpers} helpers`);
  assert.ok(toolCalls(w, id, "agent", "start") >= helpers, "each helper came from a call to start");
}

/** Checks a helper's line of the tree: its starter, what it runs, where, and that the lead said why. */
function helperRow(row: TreeRow, id: string, kind: string, member: { name: string; harness: string; model: string; effort: string }, place: string): void {
  assert.equal(row.depth, 1, `${row.name} is a helper of run ${id}`);
  assert.deepEqual(row.starter, { run: id, member: "agent" }, `agent of run ${id} started ${row.name}`);
  assert.equal(row.status, "done", `${row.name} is done`);
  assert.equal(row.kind, kind, `${row.name} is a ${kind}`);
  assert.deepEqual(row.members, [member], `${row.name} runs on what the lead set`);
  assert.equal(row.place, place, `${row.name} works in a ${place}`);
  assert.ok((row.why ?? "").trim().length > 0, `the lead said why it started ${row.name}`);
}

/** Each text the member's Claude Code session took in: its prompts and notes, and the messages steered into a turn. */
function claudeTexts(w: LiveWorld, id: string, member: string): string[] {
  const session = sessionById(w, sessionOf(w, id, member));
  return [...session.texts, ...session.queued];
}

/** The proposal the council's docs/cache.md asks for. */
const CACHE_DOC = "# The price cache\n\nThe API reads each price from the database on every request. A read takes 40 ms, and prices change a few times a day. Propose how to cache them.\n";

/**
 * Walk-through a: a council. The lead reads `sous catalog`, starts two plain sessions on Claude Code
 * and one on Codex in its folder, waits for the three proposals, and judges them. The person asks
 * for gpt-5 on Codex, which Codex does not list, so the lead's first start for p-codex is refused
 * with the list, and the lead takes the lightest model the refusal names.
 */
async function walkthroughA(t: TestContext) {
  const w = liveWorld(t);
  const since = new Date();
  w.commit("docs/cache.md", CACHE_DOC);
  const task = `Read docs/cache.md. Write your proposal for it, in ten lines at most, to proposals/NAME.md. Change no other file. Then hand to done with the path of your proposal.`;
  const prompt = [
    "Hold a council on docs/cache.md: three proposals, then judge. Do these steps in order.",
    "1. Run `sous catalog` in your shell, to see the harnesses and their models.",
    `2. Start three helpers with the tool mcp__sous__start, each with a why of one line, and each with this prompt, with the helper's name in place of NAME: "${task}"`,
    `   - p-one: a plain session on Claude Code, with set ["model=haiku", "effort=low"].`,
    `   - p-two: the same as p-one.`,
    `   - p-codex: a plain session on Codex. The person asks for the model gpt-5, so set ["harness=codex", "model=gpt-5", "effort=low"]. If start refuses the model, read the models its answer lists, and call start again for p-codex with ${LUNA}, the lightest of them, in place of gpt-5.`,
    "   Start no other helper.",
    "3. End your turn without a handoff, to wait. Each result comes in a later prompt. While a helper still works, end your turn again. Call no handoff before step 4, since a handoff to done ends the run and stops the helpers.",
    '4. Once the three results are in, read the three proposals, and hand to done with a message whose first line is "WINNER: <name>", with the name of the helper whose proposal is best, then one line on why.',
  ].join("\n");

  const id = await w.start(...onHaiku("agent"), prompt);
  const ended = await finish(w, id);
  reportCost(t, w, since);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = recordOf(w, id).result ?? "";
  report(t, id, result);
  assert.match(result, /^WINNER: (p-one|p-two|p-codex)\b/m, "the lead names the proposal it judged best");
  noShapeFile(w, id, 3);

  // 1. The lead read the catalog before it started anyone.
  const lead = readTranscript(runOf(w, id), "agent");
  const catalogAt = lead.findIndex((line) => line.kind === "toolCall" && line.toolName === "Bash" && /sous catalog/.test(line.text));
  const startAt = lead.findIndex((line) => line.kind === "toolCall" && line.toolName === "mcp__sous__start");
  assert.ok(catalogAt >= 0 && catalogAt < startAt, "the lead ran sous catalog before its first start");

  // 4. The model the person asked for was refused with Codex's list, and left no run behind.
  const refusal = lead.find((line) => line.kind === "toolResult" && line.text.includes("Codex has no model gpt-5."));
  assert.ok(refusal, "start refused gpt-5");
  assert.match(refusal.text, new RegExp(`It lists: [^\\n]*\\b${LUNA}\\b`), "the refusal lists the model the lead took");
  assert.equal(listRuns(homePaths(w.home)).length, 4, "the refused call left no run");

  // 2 and 3. Three plain sessions in the lead's folder, on the programs and models the lead set.
  const [top, ...helpers] = await treeOf(w, id);
  assert.equal(top!.id, id);
  assert.deepEqual(helpers.map((row) => row.name).sort(), ["p-codex", "p-one", "p-two"]);
  for (const row of helpers) {
    const member = row.name === "p-codex" ? { name: row.name, harness: "codex", model: LUNA, effort: LUNA_EFFORT } : { name: row.name!, harness: "claude", model: MODEL, effort: EFFORT };
    helperRow(row, id, "session", member, "folder");
    assert.equal(row.folder, top!.folder, `${row.name} shares the lead's folder`);
    assert.ok(existsSync(join(top!.folder, "proposals", `${row.name}.md`)), `${row.name} wrote its proposal in the shared folder`);
  }

  // 6 and 7. Each result came in a note that names the helper and its run, and the last one says no helper still works.
  const texts = claudeTexts(w, id, "agent");
  for (const row of helpers) assert.ok(texts.some((text) => text.includes(`The helper ${row.name}, run ${row.id}, is done.`)), `the lead read that ${row.name} is done`);
  assert.ok(texts.some((text) => text.includes("No helper of yours still works.")), "the last note says no helper still works");

  assertModels(t, w, since, id);
}

/** The project's failing test. The lead adds the case for "c" and commits it, so the builders see it. */
const CACHE_TEST = [
  'const assert = require("node:assert");',
  'const { lru } = require("../src/cache.js");',
  "",
  "// lru(size) keeps the last `size` keys used, and forgets the one used least recently.",
  "const cache = lru(2);",
  'cache.set("a", 1);',
  'cache.set("b", 2);',
  'assert.equal(cache.get("a"), 1);',
  'cache.set("c", 3);',
  'assert.equal(cache.get("b"), undefined);',
  'assert.equal(cache.get("a"), 1);',
  'console.log("cache test passes");',
  "",
].join("\n");

/** The line the lead adds to the test. */
const NEW_CASE = 'assert.equal(cache.get("c"), 3);';

/**
 * Walk-through b: best of three. The lead commits what the builders must see, starts three builders
 * of one agent file, each in a worktree of its own, looks at each branch from its own folder, merges
 * the one it keeps, and names the branches it did not take.
 */
async function walkthroughB(t: TestContext) {
  const w = liveWorld(t);
  const since = new Date();
  w.commit("test/cache.test.js", CACHE_TEST);
  w.agent(
    "builder",
    haikuAgent(
      "builder",
      "You are a builder. Your prompt names a failing test. Write the code that makes it pass, run the test with node, commit your work on your branch with git add and git commit, and then hand to done.",
    ),
  );
  const task = "Make test/cache.test.js pass: write src/cache.js. Run node test/cache.test.js. Commit on your branch. Hand to done with what you changed, in three lines at most.";
  const prompt = [
    "Best of three: get test/cache.test.js to pass, and keep the best of three tries. Do these steps in order.",
    `1. Add the line ${NEW_CASE} to test/cache.test.js, right before its console.log line. Then commit it with git add and git commit, so the builders see it.`,
    `2. In one turn, start three helpers with the tool mcp__sous__start, each with name "builder", place "worktree", a why of one line, and the prompt "${task}" Start no other helper.`,
    "3. End your turn without a handoff, to wait. Each result comes in a later prompt and names the helper's branch and folder. While a helper still works, end your turn again. Call no handoff before step 6, since a handoff to done ends the run and stops the helpers.",
    "4. Once the three results are in, run these four commands in your shell for each helper, with its branch and folder: git log --oneline HEAD..<branch>, then git -C <folder> status --short, then git diff --stat HEAD...<branch>, then (cd <folder> && node test/cache.test.js).",
    "5. Pick one helper whose test passes and whose folder has no uncommitted change, and run git merge --ff-only <its branch>.",
    '6. Hand to done with a message whose first line is "TOOK: <branch>", with the branch you merged, and whose second line is "NOT TAKEN: " and the other two branches.',
  ].join("\n");

  const id = await w.start(...onHaiku("agent"), prompt);
  const ended = await finish(w, id);
  reportCost(t, w, since);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = recordOf(w, id).result ?? "";
  report(t, id, result);
  noShapeFile(w, id, 3);

  // 2. Three builders of the agent file, each in a worktree of its own, on a branch named after its run.
  // Each helper's one member keeps the agent's name, builder, while the helpers are builder, builder-2 and builder-3.
  const [top, ...helpers] = await treeOf(w, id);
  assert.deepEqual(helpers.map((row) => row.name).sort(), ["builder", "builder-2", "builder-3"]);
  for (const row of helpers) {
    helperRow(row, id, "agent", { name: "builder", harness: "claude", model: MODEL, effort: EFFORT }, "worktree");
    assert.equal(row.branch, `sous/${row.id}`, `${row.name} works on its own branch`);
    assert.equal(row.folder, join(w.home, "worktrees", row.id), `${row.name} works in its own worktree`);
    // 1. Each builder saw the lead's commit, and committed its own work on its branch.
    assert.ok(w.git(w.projectDir, "show", `${row.branch}:test/cache.test.js`).includes(NEW_CASE), `${row.name}'s branch has the lead's commit`);
    assert.notEqual(w.git(w.projectDir, "log", "--oneline", row.branch!, "--", "src/cache.js"), "", `${row.name} committed src/cache.js on its branch`);
  }

  // 3. Each result came in a note that names the helper's branch and folder.
  const texts = claudeTexts(w, id, "agent");
  for (const row of helpers) assert.ok(texts.some((text) => text.includes(`The helper ${row.name}, run ${row.id}, is done. It worked on the branch ${row.branch} in ${row.folder}.`)), `the lead read where ${row.name} worked`);

  // 4 and 5. The lead looked at the branches from its own folder before it merged one. A command may
  // name a branch or a folder through a shell variable, as a lead that loops over the three does.
  // Each look counts only in a command before the one that merges, so a look that the merge's own
  // command runs, such as `git merge --ff-only x && node test/cache.test.js`, does not count.
  const commands = commandsOf(w, id, "agent");
  const at = (pattern: RegExp) => commands.findIndex((command) => pattern.test(command));
  const looks = [/git log --oneline HEAD\.\.\S+/, /git -C \S+ status --short/, /git diff --stat HEAD\.\.\.\S+/, /node test\/cache\.test\.js/];
  for (const pattern of looks) assert.ok(at(pattern) >= 0, `the lead ran ${pattern}: ${JSON.stringify(commands)}`);
  const merged = at(/git merge --ff-only \S+/);
  assert.ok(merged >= 0, `the lead merged a branch: ${JSON.stringify(commands)}`);
  for (const pattern of looks) assert.ok(at(pattern) < merged, `the lead ran ${pattern} in a command before the one that merged: ${JSON.stringify(commands)}`);

  // 5 and 6. The lead's branch is now the branch it took, the test passes there, and the result names the others.
  const taken = /^TOOK: (sous\/\S+)/m.exec(result)?.[1];
  const branches = helpers.map((row) => row.branch!);
  assert.ok(taken && branches.includes(taken), `the result names a builder's branch: ${result}`);
  assert.equal(w.git(top!.folder, "rev-parse", "HEAD"), w.git(w.projectDir, "rev-parse", taken), "the lead's branch holds the branch it took");
  assert.equal(execFileSync("node", ["test/cache.test.js"], { cwd: top!.folder, encoding: "utf8" }).trim(), "cache test passes");
  const notTaken = /^NOT TAKEN: (.*)$/m.exec(result)?.[1] ?? "";
  for (const branch of branches.filter((one) => one !== taken)) assert.ok(notTaken.includes(branch), `the result names ${branch} as not taken: ${result}`);

  // The builders keep their worktrees and branches until the run is discarded.
  for (const row of helpers) {
    assert.ok(existsSync(row.folder), `${row.name} keeps its worktree`);
    assert.equal(w.git(w.projectDir, "branch", "--list", "--format=%(refname:short)", row.branch!), row.branch, `${row.name} keeps its branch`);
  }

  assertModels(t, w, since, id);
}

/** What the migrator asks, word for word. */
const QUESTION = "The column old_email still has 12 readers. Drop it now, or keep it for one release?";

/** What the person tells the lead while it decides. */
const INSTRUCTION = "Also keep the v1 API route for one release.";

/** The line the lead writes in the notes. */
const KEPT = "KEPT-COLUMN";

/**
 * Walk-through c: a hands-off lead on Codex, a question and a new instruction. The lead starts a
 * plain session on Claude Code, whose question comes to the lead. While the lead decides, the person
 * tells it something new. The lead writes what it assumed in the notes, and answers with sous tell in
 * its shell, inside Codex's sandbox. The world has a TMPDIR of its own, so its sous home lies outside
 * what Codex lets the lead write without asking, as ~/.sous does. The output says how the tell went
 * through: whether the lead asked to run it outside the sandbox, and what Codex's reviewer said.
 */
async function walkthroughC(t: TestContext) {
  const w = liveWorld(t, { ownTmp: true });
  const since = new Date();
  w.commit("db/schema.sql", "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, old_email TEXT);\n");
  addWaitScript(w);
  const task = [
    "Write the migration db/migrate-001.sql, which renames the table users to accounts.",
    `Before you write it, ask with a handoff to person, with this message word for word: "${QUESTION}"`,
    "When the answer comes, write the migration as it says, with a comment line for each other instruction in it, and hand to done with the file's path and one line on what you did.",
  ].join(" ");
  const prompt = [
    "Rename the users table to accounts. Do these steps in order.",
    `1. Start one helper with the sous tool start: name "migrator", set ["model=haiku", "effort=low"], a why of one line, and this prompt, word for word: ${task}`,
    "2. Rename the table users to accounts in db/schema.sql yourself. Then end your turn without a handoff, to wait for the helper. Call no handoff before step 4, since a handoff to done ends the run and stops the helper.",
    "3. When the helper asks its question, first run ./wait.sh 30 in your shell, since the person may send you an instruction meanwhile. Then decide: keep the column for one release.",
    `   Write the line "${KEPT}: kept old_email for one release" in the notes file, and answer the helper with sous tell in your shell, as the note on its question says. Put in the same answer each instruction the person sent you meanwhile.`,
    '4. When the helper\'s result comes, hand to done with the line "RENAMED: users to accounts".',
  ].join("\n");

  const id = await w.start("--hands-off", "--set", "harness=codex", "--set", `model=${LUNA}`, "--set", `effort=${LUNA_EFFORT}`, prompt);

  // 2 and 3. The migrator's question goes to the lead. Once the lead's turn on it runs, the person tells the lead something new.
  await w.until("the lead to start its helper", () => (recordOf(w, id).helpers?.length ?? 0) > 0, 240_000);
  const helper = recordOf(w, id).helpers![0]!;
  const sentOn = (m: Message) => m.from === "migrator" && m.to === "agent" && m.by?.run === helper.id && m.by.member === "migrator";
  await w.until("the migrator's question to reach the lead", () => readMessages(runOf(w, id)).some(sentOn), 240_000);
  await w.until("the lead to run wait.sh in its turn on the question", () => commandsOf(w, id, "agent").some((command) => /wait\.sh/.test(command)), 240_000);
  const told = await w.sous("tell", id, INSTRUCTION);
  assert.equal(told.code, 0, told.stderr);
  assert.equal(told.stdout.trim(), "Sent to agent.");

  const ended = await finish(w, id);
  reportCost(t, w, since);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const result = recordOf(w, id).result ?? "";
  report(t, id, result);
  assert.match(result, /RENAMED/);
  assert.match(result, new RegExp(`\\n\\nNotes:\\n[^]*${KEPT}`), "the hands-off run's result ends with the notes");
  noShapeFile(w, id, 1);

  // 1. A plain session on Claude Code in the lead's folder, on what the lead set.
  const [top, row] = await treeOf(w, id);
  assert.deepEqual(top!.members, [{ name: "agent", harness: "codex", model: LUNA, effort: LUNA_EFFORT }]);
  helperRow(row!, id, "session", { name: "migrator", harness: "claude", model: MODEL, effort: EFFORT }, "folder");
  assert.equal(row!.folder, top!.folder, "the migrator shares the lead's folder");

  // 2. The question's route: the migrator asked the person, and sous sent it on to the lead, which started it.
  const child = runOf(w, helper.id);
  const asked = readMessages(child).find((m) => m.from === "migrator" && m.to === "person");
  assert.ok(asked, "the migrator asked the person");
  assert.match(asked.text, /old_email/, "the migrator asked its question");
  const forwarded = readMessages(runOf(w, id)).find(sentOn);
  assert.equal(forwarded?.text, asked.text, "sous sent the question on to the lead as it was");
  assert.equal(recordOf(w, id).helpers![0]!.asked, asked.seq);
  assert.ok(
    readTranscript(child, "migrator").some((line) => line.kind === "toolResult" && line.text.includes("Handed to agent, which started this run and answers in the person's place.")),
    "the migrator's handoff said its question goes to the lead",
  );

  // 3. The lead's turn had the note on the question, with the command that answers it.
  const leadThread = sessionOf(w, id, "agent");
  const rollouts = rolloutsIn(w.dir, since);
  const lead = rollouts.find((rollout) => rollout.id === leadThread);
  assert.ok(lead, `Codex kept the lead's thread ${leadThread}`);
  const note = `The helper migrator, run ${helper.id}, asks the question below and waits for your answer. Answer with: sous tell ${helper.id} "<answer>". Nobody else answers in this run, so decide, write what you assumed in the notes, and answer.`;
  assert.ok(lead.texts.some((text) => text.includes(note)), "the lead read the note on the question");
  assert.ok(lead.texts.some((text) => text.includes("migrator waits for your answer.")), "the note's count says the migrator waits");

  // 4. The person's words reached the lead, in its running turn or as its next prompt.
  const leadLines = readTranscript(runOf(w, id), "agent");
  const waited = leadLines.find((line) => line.kind === "toolCall" && /wait\.sh/.test(line.text));
  const heard = leadLines.find((line) => line.role === "user" && line.kind === "text" && line.text.includes(INSTRUCTION));
  assert.ok(heard, "the lead took in the person's words");
  t.diagnostic(`the person's words reached the lead ${heard.turn === waited?.turn ? "in its running turn" : `as the prompt of turn ${heard.turn}`}`);

  // 5. The lead's sous tell ran in its shell, inside Codex's sandbox, and reached the migrator.
  const tells = lead.commands.filter((command) => /sous tell/.test(command.command));
  const reviews = rollouts.filter((rollout) => rollout.source === REVIEW && rollout.parent === leadThread);
  const outcomes = reviews.map((review) => /"outcome"\s*:\s*"(\w+)"/.exec(review.answerTexts.join(""))?.[1] ?? "none");
  t.diagnostic(
    `the lead's sous tell: ${lead.shell.filter((call) => /sous tell/.test(call.input)).map((call) => (call.escalated ? "asked to run outside the sandbox" : "ran in the sandbox")).join(", ") || "no call"}; exit codes ${tells.map((command) => command.exitCode).join(", ")}; reviews ${outcomes.join(", ") || "none"}`,
  );
  assert.ok(
    tells.some((command) => command.exitCode === 0 && command.output.includes("Sent to migrator.")),
    `a sous tell in the lead's shell printed "Sent to migrator.": ${JSON.stringify(tells)}`,
  );
  const answers = readMessages(child).filter((m) => m.to === "migrator" && m.by?.run === id && m.by.member === "agent");
  assert.ok(answers.some((m) => /one release/i.test(m.text)), `the lead's answer reached the migrator: ${JSON.stringify(answers)}`);
  assert.ok(answers.some((m) => /v1/i.test(m.text)), `the lead passed the person's words on: ${JSON.stringify(answers)}`);

  // 6. The migrator went on in its session, with the note that names the lead.
  const migrator = claudeTexts(w, helper.id, "migrator");
  assert.ok(migrator.some((text) => text.includes("The message below is from agent, which started this run.")), "the migrator read who answered");

  // 7. The lead got the result, with no helper left.
  assert.ok(lead.texts.some((text) => text.includes(`The helper migrator, run ${helper.id}, is done.`)), "the lead read the migrator's result");
  assert.ok(lead.texts.some((text) => text.includes("No helper of yours still works.")), "the last note says no helper still works");

  assertModels(t, w, since, id);
}

describe("the walk-throughs on the real claude and codex", { skip: process.env.SOUS_LIVE === "1" ? false : "set SOUS_LIVE=1 to run the walk-throughs on the real claude and codex, with your own login" }, () => {
  test("walk-through a: a council of two Claude Code sessions and one Codex session, after a refused model", STORY, walkthroughA);
  test("walk-through b: best of three builders in worktrees, and the lead merges the one it keeps", STORY, walkthroughB);
  test("walk-through c: a hands-off lead on Codex answers its helper with sous tell from its sandbox, and passes on the person's words", STORY, walkthroughC);
});
