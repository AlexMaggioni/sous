// The three walk-throughs of section 12 of docs/features/dynamic-workflows/DESIGN.md, played on the
// fakes call by call: a council of three plain sessions on three models, best of three builders in
// worktrees of their own, and a hands-off lead that answers its helper's question and passes on a
// new instruction from the person. Each step checks what the walk-through quotes: the replies to
// start, the notes of the lead's turns, the system words, and what the commands print. A Claude
// Code fake runs a Bash call's command in its folder, in order with its other calls, as the lead's
// and the builders' shell commands.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import {
  firstTurn,
  handoff,
  helpersBy,
  promptOf,
  recordOf,
  release,
  repliesOf,
  runOf,
  start,
  startCall,
  startedHelper,
  startedText,
  steers,
  turnWith,
  turnsOf,
  world,
  type FakeLine,
  type FakeRule,
  type World,
} from "./helpers/world.js";

/** What a lead that may hand to done reads on how it waits for its helpers. */
const WAIT =
  "To wait for them, end your turn without a handoff. Your next turn starts when one comes. A handoff to person asks a question, so don't use it to wait. A handoff to done stops every helper that still works, so hand to done only once you have the results you need, or to stop the rest on purpose.";

const CONTINUE = "Continue, or hand off when you are done.";

/** A shell command as a Bash call of a Claude Code turn. */
const bash = (command: string) => ({ tool: "Bash", args: { command } });

/** Checks a turn's texts: sous's note, then the message as the prompt. */
function noted(turn: FakeLine, note: string, prompt: string): void {
  assert.deepEqual(turn.texts, [`${note}\n\n`, prompt]);
}

/** Waits until the lead waits for its helpers, so a result that comes next starts a turn of its own. */
const waitsForHelpers = (w: World, id: string) => w.until("the lead to wait for its helpers", () => readMembers(runOf(w, id)).agent?.waits === true);

test("walk-through a: a council of three plain sessions on three models, each in the lead's folder", async (t) => {
  const w = world(t);
  const catalogFile = join(w.dir, "catalog.txt");
  const proposal = (model: string) => `Read docs/cache.md. Write your proposal to proposals/${model}.md. Change no other file. Hand to done with the path and ten lines.`;
  const why = "Three separate proposers on three models. They don't need each other.";
  const result = { opus: "An LRU cache with a size limit.", sonnet: "A write-through cache with one invalidation queue.", codex: "A cache keyed by the file hash." };
  const helperRule = (model: keyof typeof result, hold?: string): FakeRule => ({
    system: `You are p-${model},`,
    match: `^Read docs/cache\\.md\\. Write your proposal to proposals/${model}\\.md\\.`,
    ...(hold ? { hold } : {}),
    files: { [`proposals/${model}.md`]: `${result[model]}\n` },
    calls: [handoff(`proposals/${model}.md. ${result[model]}`)],
    answer: "Proposed.",
  });
  w.write("docs/cache.md", "The cache misses too often.\n");
  w.rules([
    {
      system: "You are agent,",
      match: "^Hold a council on docs/cache\\.md\\. Three proposals, then judge\\.$",
      calls: [
        bash(`sous catalog > '${catalogFile}'`),
        startCall({ name: "p-opus", set: ["model=opus", "effort=high"], why, prompt: proposal("opus") }),
        startCall({ name: "p-sonnet", set: ["model=sonnet"], why, prompt: proposal("sonnet") }),
        startCall({ name: "p-codex", set: ["harness=codex", "model=gpt-5"], why, prompt: proposal("codex") }),
        startCall({ name: "p-codex", set: ["harness=codex", "model=gpt-fake"], why, prompt: proposal("codex") }),
      ],
      answer: "Three proposers work.",
    },
    { system: "You are agent,", match: "^proposals/(sonnet|opus)\\.md\\.", answer: "Waiting for the others." },
    { system: "You are agent,", match: "^proposals/codex\\.md\\.", calls: [handoff("Proposal 2 wins. The three are in proposals/.", "done")], answer: "Done." },
    helperRule("opus", "opus-go"),
    helperRule("sonnet"),
    helperRule("codex", "codex-go"),
  ]);

  const id = await start(w, "Hold a council on docs/cache.md. Three proposals, then judge.");
  const ids = await helpersBy(w, id, 3);
  const folder = recordOf(w, id).folder;

  // 1. The catalog lists the harnesses, their models and efforts, and no workflow or agent.
  const first = await firstTurn(w);
  assert.ok(first.system!.includes(WAIT), first.system!);
  assert.equal(
    readFileSync(catalogFile, "utf8").trimEnd(),
    [
      "harnesses",
      "  claude  ready  Claude Code 2.1.330  models: default, sonnet, opus, haiku",
      "                                      efforts: low, medium, high, xhigh, max",
      "  codex   ready  Codex 0.169.0        models: gpt-fake",
      "                                      efforts: none, minimal, low, medium, high, xhigh",
      "workflows",
      "  none",
      "agents",
      "  none",
    ].join("\n"),
  );

  // 2 to 4. Three replies name what each runs and where, and the model Codex does not list is refused, with no run.
  const shares = `It shares your folder ${folder}.`;
  assert.deepEqual(repliesOf(first.calls!.slice(1)), [
    [false, startedText("p-opus", ids["p-opus"]!, "a plain session on Claude Code, opus, high, since no workflow or agent is named p-opus.", shares)],
    [false, startedText("p-sonnet", ids["p-sonnet"]!, "a plain session on Claude Code, sonnet, since no workflow or agent is named p-sonnet.", shares)],
    [true, "set model=gpt-5: Codex has no model gpt-5. It lists: gpt-fake."],
    [false, startedText("p-codex", ids["p-codex"]!, "a plain session on Codex, gpt-fake, since no workflow or agent is named p-codex.", shares)],
  ]);
  assert.deepEqual(
    recordOf(w, id).helpers!.map((helper) => helper.name),
    ["p-opus", "p-sonnet", "p-codex"],
    "the refused call started no run",
  );
  for (const name of Object.keys(ids)) {
    const helper = recordOf(w, ids[name]!);
    assert.equal(helper.folder, folder, `${name} shares the lead's folder`);
    assert.equal(helper.parent?.why, why);
  }

  // 5 and 6. The lead waits with no Continue, and p-sonnet's result comes first.
  const sonnet = await turnWith(w, `proposals/sonnet.md. ${result.sonnet}`);
  noted(sonnet, `The helper p-sonnet, run ${ids["p-sonnet"]}, is done. 2 of your 3 helpers still work: p-opus, p-codex. The message below is from p-sonnet.`, `proposals/sonnet.md. ${result.sonnet}`);
  await waitsForHelpers(w, id);

  // 7. Then p-opus's, then p-codex's.
  release(w, "opus-go");
  const opus = await turnWith(w, `proposals/opus.md. ${result.opus}`);
  noted(opus, `The helper p-opus, run ${ids["p-opus"]}, is done. 1 of your 3 helpers still works: p-codex. The message below is from p-opus.`, `proposals/opus.md. ${result.opus}`);
  await waitsForHelpers(w, id);
  release(w, "codex-go");
  const codex = await turnWith(w, `proposals/codex.md. ${result.codex}`);
  noted(codex, `The helper p-codex, run ${ids["p-codex"]}, is done. No helper of yours still works. The message below is from p-codex.`, `proposals/codex.md. ${result.codex}`);

  // 8. The lead's handoff to done ends the run with its result.
  assert.deepEqual(repliesOf(codex.calls!), [[false, "Handed to done: the run ends with your message as its result. End your turn now."]]);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stderr);
  assert.equal(ended.stdout.trim(), "Proposal 2 wins. The three are in proposals/.");
  assert.equal(
    turnsOf(w.turns(), "agent").some((turn) => promptOf(turn) === CONTINUE),
    false,
    "the lead got no Continue while it waited",
  );
  for (const model of ["opus", "sonnet", "codex"] as const) assert.equal(readFileSync(join(folder, "proposals", `${model}.md`), "utf8"), `${result[model]}\n`);
  const settings = (member: string) => turnsOf(w.turns(), member).map((turn) => [turn.program, turn.model ?? null, turn.effort ?? null]);
  assert.deepEqual(settings("p-opus"), [["claude", "opus", "high"]]);
  assert.deepEqual(settings("p-sonnet"), [["claude", "sonnet", null]]);
  assert.deepEqual(settings("p-codex"), [["codex", "gpt-fake", null]]);
});

test("walk-through b: best of three builders, each in a worktree of its own, and the lead merges the one it keeps", async (t) => {
  const w = world(t);
  w.agent("implementer", "---\nname: implementer\ndescription: Builds what the prompt asks.\n---\nYou build what the prompt asks, and run the tests.\n");
  const task = "Make test/cache.test.js pass. Run npm test. Commit on your branch. Hand to done with what you changed, in ten lines.";
  const why = "Three builders at once on the same files, and I will keep one. So each has a worktree.";
  const said = {
    opus: "Kept the map and added a size limit in src/cache.js. npm test passes, 40 tests.",
    sonnet: "Replaced the map with an LRU list in src/cache.js. npm test passes, 41 tests.",
    high: "Rewrote the cache as a class in src/cache.js. npm test passes, 39 tests.",
  };
  // The three builders are the same agent with the same prompt, so the fakes tell them by model.
  const builder = (model: string | null, code: string, result: string, hold?: string): FakeRule => ({
    system: "You are implementer,",
    model,
    match: "^Make test/cache\\.test\\.js pass\\.",
    ...(hold ? { hold } : {}),
    calls: [bash(`mkdir -p src && printf '%s\\n' '${code}' > src/cache.js && git add -A && git commit --quiet -m '${code}'`), handoff(result)],
    answer: "Built.",
  });
  // The lead commits the failing test, starts three builders, and once the last result is in
  // looks at the second builder's work from its own folder and takes its branch, then ends the
  // run. The files merge.txt and second.txt name that branch and its worktree. The fake project
  // has no npm, so the lead runs the test with node.
  const mergeFile = join(w.dir, "merge.txt");
  const secondFile = join(w.dir, "second.txt");
  const branch = `"$(cat '${mergeFile}')"`;
  const secondFolder = `"$(cat '${secondFile}')"`;
  w.rules([
    {
      system: "You are agent,",
      match: "^Build the cache, best of three\\.$",
      calls: [
        bash(`mkdir -p test && printf '%s\\n' 'require("node:fs").readFileSync("src/cache.js"); console.log("1 test passes");' > test/cache.test.js && git add -A && git commit --quiet -m 'Add the failing cache test'`),
        startCall({ name: "implementer", place: "worktree", set: ["model=opus"], why, prompt: task }),
        startCall({ name: "implementer", place: "worktree", set: ["model=sonnet"], why, prompt: task }),
        startCall({ name: "implementer", place: "worktree", set: ["effort=high"], why, prompt: task }),
      ],
      answer: "Three builders work.",
    },
    { system: "You are agent,", match: `^(${said.opus}|${said.sonnet})$`.replace(/\./g, "\\."), answer: "Waiting for the others." },
    {
      system: "You are agent,",
      match: `^${said.high.replace(/\./g, "\\.")}$`,
      calls: [
        bash(`git log --oneline HEAD..${branch}`),
        bash(`git -C ${secondFolder} status --short`),
        bash(`git diff --stat HEAD...${branch}`),
        bash(`(cd ${secondFolder} && node test/cache.test.js)`),
        bash(`git merge --quiet --ff-only ${branch}`),
        handoff("Took implementer-2. Not taken: the other two.", "done"),
      ],
      answer: "Done.",
    },
    builder("opus", "export const cache = new Map();", said.opus),
    builder("sonnet", "export const cache = lru(100);", said.sonnet, "second-go"),
    builder(null, "export const cache = rewrite();", said.high, "third-go"),
  ]);

  const id = await start(w, "Build the cache, best of three.");
  const ids = await helpersBy(w, id, 3);
  const second = ids["implementer-2"]!;
  const lead = recordOf(w, id);
  assert.equal(lead.branch, `sous/${id}`);
  const helper = (name: string) => recordOf(w, ids[name]!);
  writeFileSync(mergeFile, `sous/${second}\n`);
  writeFileSync(secondFile, `${helper("implementer-2").folder}\n`);

  // 1 and 2. The lead's commit is in each worktree, and the replies name each builder and its branch.
  const first = await firstTurn(w);
  assert.ok(first.system!.includes(WAIT), first.system!);
  assert.equal(repliesOf([first.calls![0]!])[0]![0], false, first.calls![0]!.reply?.text);
  const place = (name: string) => `It works in ${helper(name).folder} on the branch sous/${ids[name]}, made from your last commit. Your uncommitted changes are not in it.`;
  assert.deepEqual(repliesOf(first.calls!.slice(1)), [
    [false, startedText("implementer", ids.implementer!, "the agent implementer on Claude Code, opus.", place("implementer"))],
    [false, startedText("implementer-2", second, "the agent implementer on Claude Code, sonnet.", place("implementer-2"))],
    [false, startedText("implementer-3", ids["implementer-3"]!, "the agent implementer on Claude Code, high.", place("implementer-3"))],
  ]);
  for (const name of Object.keys(ids)) {
    assert.equal(helper(name).parent?.why, why);
    assert.ok(w.git(helper(name).folder, "log", "--format=%s").split("\n").includes("Add the failing cache test"), `${name} starts from the lead's commit`);
  }

  // 3. Three results come, one per turn.
  const kept = await turnWith(w, said.opus);
  noted(
    kept,
    `The helper implementer, run ${ids.implementer}, is done. It worked on the branch sous/${ids.implementer} in ${helper("implementer").folder}. 2 of your 3 helpers still work: implementer-2, implementer-3. The message below is from implementer.`,
    said.opus,
  );
  await waitsForHelpers(w, id);
  release(w, "second-go");
  const replaced = await turnWith(w, said.sonnet);
  noted(
    replaced,
    `The helper implementer-2, run ${second}, is done. It worked on the branch sous/${second} in ${helper("implementer-2").folder}. 1 of your 3 helpers still works: implementer-3. The message below is from implementer-2.`,
    said.sonnet,
  );
  await waitsForHelpers(w, id);
  release(w, "third-go");

  // 4. With all three in, the lead looks at the second builder's branch and worktree from its own folder.
  const last = await turnWith(w, said.high);
  const [log, status, diff, tested, merged] = repliesOf(last.calls!);
  assert.match(log![1]!, /^[0-9a-f]+ export const cache = lru\(100\);\n$/, "the branch holds one commit past the lead's");
  assert.deepEqual(status, [false, ""], "the worktree has nothing uncommitted");
  assert.match(diff![1]!, /^ src\/cache\.js \| 1 \+\n 1 file changed, 1 insertion\(\+\)\n$/);
  assert.deepEqual(tested, [false, "1 test passes\n"]);

  // 5 and 6. The lead takes the second builder's work, and ends the run.
  assert.deepEqual(merged, [false, ""]);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stderr);
  assert.equal(ended.stdout.trim(), "Took implementer-2. Not taken: the other two.");
  // Each builder's system words hold the line on its commit.
  const systems = w.turns().flatMap((turn) => (turn.system?.includes("\nYou are implementer,") ? [turn.system] : []));
  for (const name of Object.keys(ids)) {
    const line = `You work in a worktree of your own, on the branch sous/${ids[name]}. Commit your work there before you hand to done, since agent takes it from the branch.`;
    assert.equal(systems.filter((system) => system.split("\n").includes(line)).length, 1, `${name} reads its commit line`);
  }
  assert.equal(w.git(lead.folder, "log", "-1", "--format=%s"), "export const cache = lru(100);", "the lead's branch holds the second builder's commit");
  assert.equal(w.git(lead.folder, "rev-parse", "HEAD"), w.git(lead.folder, "rev-parse", `sous/${second}`));
  for (const name of ["implementer", "implementer-3"]) {
    assert.ok(existsSync(helper(name).folder), `${name} keeps its worktree`);
    assert.equal(w.git(w.projectDir, "branch", "--list", "--format=%(refname:short)", `sous/${ids[name]}`), `sous/${ids[name]}`, `${name} keeps its branch`);
  }

  // The discard of the run takes the helpers' worktrees and branches with the run's.
  const folders = Object.keys(ids).map((name) => helper(name).folder);
  const discarded = await w.sous("discard", id);
  assert.equal(discarded.code, 0, discarded.stdout + discarded.stderr);
  for (const folder of [lead.folder, ...folders]) assert.equal(existsSync(folder), false, `${folder} is gone`);
  assert.equal(w.git(w.projectDir, "branch", "--list", "sous/*"), "", "no sous branch is left");
});

/** The question the migrator asks in walk-through c. */
const QUESTION = "The old column still has 12 readers. Drop it now, or keep it for one release?";
const QUESTION_MATCH = `^${QUESTION.replace(/[.?]/g, "\\$&")}$`;

/** The lead starts the migrator, and the migrator asks its question once ask-go is released. */
const MIGRATOR: FakeRule[] = [
  {
    system: "You are agent,",
    match: "^Rename the users table to accounts\\.$",
    calls: [startCall({ name: "migrator", prompt: "Write and run the migration.", why: "One side task. I keep the code changes." })],
    answer: "Started a migrator.",
  },
  { system: "You are migrator,", match: "^Write and run the migration\\.$", hold: "ask-go", calls: [handoff(QUESTION, "person")], answer: "Asked." },
  { system: "You are migrator,", match: "^Keep the old column", calls: [handoff("Migrated. The old column stays for one release, and so does the v1 route.")], answer: "Done." },
  { system: "You are agent,", match: "^Migrated\\.", calls: [handoff("Renamed the users table to accounts.", "done")], answer: "Done." },
];

/** Waits until the lead's turn on the migrator's question has it. */
const leadHasQuestion = (w: World, id: string) => w.until("the lead's turn on the question", () => readMessages(runOf(w, id)).some((m) => m.from === "migrator" && m.text === QUESTION && m.read));

test("walk-through c: a hands-off lead decides its helper's question, and passes on the person's new instruction", async (t) => {
  const w = world(t);
  const answer = "Keep the old column for one release. New from the person: also keep the v1 API route for one release.";
  const instruction = "Also keep the v1 API route for one release.";
  w.rules([
    // 5. The lead's turn holds, so the person's tell lands in it. Then the lead writes what it
    // assumed in the notes, and answers the migrator with sous tell.
    {
      system: "You are agent,",
      match: QUESTION_MATCH,
      tool: "true",
      hold: "lead-go",
      calls: [bash("mkdir -p .sous && printf 'Kept the old column for one release.\\n' >> .sous/notes.md"), bash(`sous tell "$(cat '${join(w.dir, "helper.txt")}')" "${answer}"`)],
      answer: "Answered the migrator.",
    },
    ...MIGRATOR,
  ]);

  const id = await start(w, "--hands-off", "Rename the users table to accounts.");
  const helper = await startedHelper(w, id);
  writeFileSync(join(w.dir, "helper.txt"), helper.id);
  const folder = recordOf(w, id).folder;

  // 1. The reply names a plain session in the lead's folder.
  const first = await firstTurn(w);
  assert.ok(first.system!.includes(WAIT), first.system!);
  assert.deepEqual(repliesOf(first.calls!), [
    [false, startedText("migrator", helper.id, "a plain session on Claude Code, since no workflow or agent is named migrator.", `It shares your folder ${folder}.`)],
  ]);

  // 2. The migrator's question goes to the lead, and the migrator's run waits.
  release(w, "ask-go");
  const asking = await turnWith(w, "Write and run the migration.", "migrator");
  assert.deepEqual(repliesOf(asking.calls!), [[false, "Handed to agent, which started this run and answers in the person's place. End your turn now. The answer comes as your next prompt."]]);

  // 3 and 4. The lead's turn has the question, and the person's tell reaches that turn.
  await leadHasQuestion(w, id);
  const tell = await w.sous("tell", id, instruction);
  assert.equal(tell.code, 0, tell.stderr);
  assert.equal(tell.stdout.trim(), "Sent to agent.");
  await w.until("the person's words to reach the lead's turn", () => steers(w, "queued").includes(instruction));
  release(w, "lead-go");
  const question = await turnWith(w, QUESTION);
  noted(
    question,
    `The helper migrator, run ${helper.id}, asks the question below and waits for your answer. Answer with: sous tell ${helper.id} "<answer>". Nobody else answers in this run, so decide, write what you assumed in the notes, and answer. Your one helper still works: migrator. migrator waits for your answer. The message below is from migrator.`,
    QUESTION,
  );
  assert.deepEqual(steers(w, "read"), [instruction], "the lead's running turn read the person's words");

  // 5 and 6. The lead's tell answers the migrator, which goes on in its session.
  assert.deepEqual(repliesOf(question.calls!), [
    [false, ""],
    [false, "Sent to migrator.\n"],
  ]);
  const answered = await turnWith(w, answer, "migrator");
  noted(answered, "The message below is from agent, which started this run.", answer);
  assert.equal(answered.sessionId, asking.sessionId, "the migrator goes on in its session");

  // 7. The lead gets the result, ends the run, and the result carries the notes.
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stderr);
  assert.equal(ended.stdout.trim(), "Renamed the users table to accounts.\n\nNotes:\nKept the old column for one release.");
  const result = await turnWith(w, "Migrated. The old column stays for one release, and so does the v1 route.");
  noted(result, `The helper migrator, run ${helper.id}, is done. No helper of yours still works. The message below is from migrator.`, "Migrated. The old column stays for one release, and so does the v1 route.");
});

test("walk-through c with the person there: the note says to ask the person, and the lead's question waits for them while its helper waits", async (t) => {
  const w = world(t);
  const ask = "The migration has 12 readers left. Drop the old column now, or keep it for one release?";
  w.rules([{ system: "You are agent,", match: QUESTION_MATCH, calls: [handoff(ask, "person")], answer: "Asked the person." }, ...MIGRATOR]);

  const id = await start(w, "Rename the users table to accounts.");
  const helper = await startedHelper(w, id);
  release(w, "ask-go");
  const question = await turnWith(w, QUESTION);
  noted(
    question,
    `The helper migrator, run ${helper.id}, asks the question below and waits for your answer. Answer with: sous tell ${helper.id} "<answer>". If only the person can answer, ask them with handoff, then pass the answer on. Your one helper still works: migrator. migrator waits for your answer. The message below is from migrator.`,
    QUESTION,
  );
  assert.deepEqual(repliesOf(question.calls!), [[false, "Handed to the person, who will read your message. End your turn now."]]);

  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  assert.equal(waited.stdout.trim(), ask);
  assert.equal(recordOf(w, id).status, "running", "the run still runs while its helper waits");
  assert.equal(recordOf(w, helper.id).status, "waiting", "the helper waits for the lead's answer");
});
