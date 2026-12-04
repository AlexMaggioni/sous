// The example workflows for sous2 in examples/. Each .md file passes the real `sous2 check`, each
// route script does what its top comment says when it runs in a temporary repository, and
// textkit's ticket.md runs on the fakes from its start to done.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { git, handoff, recordOf, thread, world } from "./helpers/world.js";

const EXAMPLES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../examples");
const TEXTKIT = join(EXAMPLES, "textkit");
const TK1 = readFileSync(join(TEXTKIT, "tickets", "TK-1.md"), "utf8");
/** The commit title the ticket workflow gives a ticket: its first line without the #, at most 72 characters. */
const TK1_TITLE = TK1.split("\n")[0]!.replace(/^#+\s*/, "").slice(0, 72);

/** A test of textkit that passes once wordCount counts no words in a blank text, as TK-1 asks. */
const WORD_COUNT_TEST = [
  'import assert from "node:assert/strict";',
  'import { test } from "node:test";',
  'import { wordCount } from "../src/textkit.js";',
  "",
  'test("wordCount counts no words in a blank text", () => {',
  '  assert.equal(wordCount(""), 0);',
  '  assert.equal(wordCount("   "), 0);',
  '  assert.equal(wordCount("  a b "), 2);',
  "});",
  "",
].join("\n");
const WORD_COUNT_OLD = "  return text.split(/\\s+/).length;";
const WORD_COUNT_FIX = '  const words = text.trim();\n  return words === "" ? 0 : words.split(/\\s+/).length;';

/** The example workflows and the inputs each needs to pass check. */
const WORKFLOWS: Array<[example: string, name: string, inputs: string[]]> = [
  ["textkit", "ticket", ["--ticket", "TK-1"]],
  ["textkit", "emails", []],
  ["textkit", "factory", ["--ticket", "TK-3"]],
  ["build", "build", ["--design", "docs/stage-1.md"]],
  ["build", "build-ticket", []],
];

/** The test's own variables, without those a script reads, and without the one that would make a
 *  `node --test` a script runs think it is inside this test. */
function scriptEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("SOUS_INPUT_") || name === "STAGE_TEST" || name === "NODE_TEST_CONTEXT") delete env[name];
  return { ...env, ...extra };
}

type Context = { after(fn: () => void): void };

/** A new empty folder in the temp HOME, removed when the test ends. */
function tempDir(t: Context, prefix: string): string {
  const dir = mkdtempSync(join(homedir(), `${prefix}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A copy of an example folder in a new git repository with one commit, removed when the test ends. */
function exampleRepo(t: Context, example: string): string {
  const dir = tempDir(t, example);
  cpSync(join(EXAMPLES, example), dir, { recursive: true });
  git(dir, "init", "--quiet", "--initial-branch=main");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "-m", "First commit");
  return dir;
}

/** Runs a script of the repository as a route would: in the folder, with the message on stdin. */
function script(dir: string, path: string, options: { input?: string; env?: Record<string, string>; args?: string[] } = {}): { code: number | null; out: string } {
  const ran = spawnSync(join(dir, path), options.args ?? [], { cwd: dir, input: options.input ?? "", env: scriptEnv(options.env), encoding: "utf8" });
  if (ran.error) throw ran.error;
  return { code: ran.status, out: ran.stdout + ran.stderr };
}

test("each example workflow passes the real sous2 check", async (t) => {
  const w = world(t);
  for (const [example, name, inputs] of WORKFLOWS) {
    const file = join(EXAMPLES, example, ".sous", "workflows", `${name}.md`);
    const checked = await w.sous2With({ cwd: join(EXAMPLES, example) }, "check", file, ...inputs);
    assert.equal(checked.code, 0, `sous2 check ${file}\nstdout:\n${checked.stdout}\nstderr:\n${checked.stderr}`);
    assert.equal(checked.stdout.trim(), `${file} is fine.`);
  }
});

test("textkit's tests.sh runs the --test command, npm test by default, and fails when the tests fail", (t) => {
  const dir = exampleRepo(t, "textkit");
  const passing = script(dir, "scripts/tests.sh");
  assert.equal(passing.code, 0, passing.out);
  assert.match(passing.out, /> node --test/);
  assert.match(passing.out, /\bpass 3\b/);

  writeFileSync(join(dir, "test", "word-count.test.js"), WORD_COUNT_TEST);
  const failing = script(dir, "scripts/tests.sh");
  assert.notEqual(failing.code, 0, failing.out);
  assert.match(failing.out, /wordCount counts no words in a blank text/);

  const other = script(dir, "scripts/tests.sh", { env: { SOUS_INPUT_TEST: "echo another command; exit 3" } });
  assert.equal(other.code, 3);
  assert.match(other.out, /another command/);
});

test("textkit's commit.sh commits only when the tests pass, titles the commit with the ticket's first line, and says when nothing changed", (t) => {
  const dir = exampleRepo(t, "textkit");
  const first = git(dir, "rev-parse", "HEAD");
  const env = { SOUS_INPUT_TICKET: TK1 };

  writeFileSync(join(dir, "test", "word-count.test.js"), WORD_COUNT_TEST);
  const refused = script(dir, "scripts/commit.sh", { env });
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.out, /The tests fail, so nothing was committed\./);
  assert.equal(git(dir, "rev-parse", "HEAD"), first);

  const source = join(dir, "src", "textkit.js");
  writeFileSync(source, readFileSync(source, "utf8").replace(WORD_COUNT_OLD, WORD_COUNT_FIX));
  const committed = script(dir, "scripts/commit.sh", { env });
  assert.equal(committed.code, 0, committed.out);
  const head = git(dir, "rev-parse", "--short", "HEAD");
  assert.match(committed.out, new RegExp(`^Committed ${head} on main: ${TK1_TITLE}$`, "m"));
  assert.equal(git(dir, "log", "-1", "--format=%s"), TK1_TITLE);
  assert.deepEqual(git(dir, "show", "--name-only", "--format=", "HEAD").split("\n").sort(), ["src/textkit.js", "test/word-count.test.js"]);
  assert.equal(git(dir, "status", "--porcelain"), "");

  const again = script(dir, "scripts/commit.sh", { env });
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /The ticket changed no file, so there is nothing to commit\./);
  assert.equal(git(dir, "rev-parse", "--short", "HEAD"), head);
});

test("textkit's save-drafts.sh saves the message to drafts.md and refuses an empty one", (t) => {
  const dir = exampleRepo(t, "textkit");
  const drafts = "To: Dana Okafor <dana@northwind.example>\nSubject: Re: Team plan pricing\n\nHi Dana, we will come back to you with the price.\n\nThe textkit team\n";

  const empty = script(dir, "scripts/save-drafts.sh", { input: " \n\n" });
  assert.equal(empty.code, 1, empty.out);
  assert.match(empty.out, /The message has no drafts, so nothing was saved\./);
  assert.equal(existsSync(join(dir, "drafts.md")), false);

  const saved = script(dir, "scripts/save-drafts.sh", { input: drafts });
  assert.equal(saved.code, 0, saved.out);
  assert.equal(saved.out, `Saved the drafts to ${realpathSync(dir)}/drafts.md. Nothing was sent.\n`);
  assert.equal(readFileSync(join(dir, "drafts.md"), "utf8"), drafts);
});

test("build's stage-tests.sh runs STAGE_TEST from the env file, and fails when it is not set", (t) => {
  const dir = exampleRepo(t, "build");
  const unset = script(dir, "scripts/stage-tests.sh");
  assert.equal(unset.code, 1, unset.out);
  assert.match(unset.out, /^STAGE_TEST is not set\./);

  const passing = script(dir, "scripts/stage-tests.sh", { env: { STAGE_TEST: "echo all 4 tests pass" } });
  assert.equal(passing.code, 0, passing.out);
  assert.equal(passing.out, "all 4 tests pass\n");

  const failing = script(dir, "scripts/stage-tests.sh", { env: { STAGE_TEST: "echo 1 test fails; exit 2" } });
  assert.equal(failing.code, 2, failing.out);
  assert.match(failing.out, /1 test fails/);
});

test("build's commit-ticket.sh commits the ticket's work titled with the message's first line, once the stage's tests pass", (t) => {
  const dir = exampleRepo(t, "build");
  const first = git(dir, "rev-parse", "HEAD");
  writeFileSync(join(dir, "parse.js"), "export const parse = () => ({});\n");
  const review = "T3 Parse the config file\n\nWarning: parse could name the file it read.\n";

  const empty = script(dir, "scripts/commit-ticket.sh", { input: "\n\n", env: { STAGE_TEST: "true" } });
  assert.equal(empty.code, 1, empty.out);
  assert.match(empty.out, /^The message is empty\./);

  const failing = script(dir, "scripts/commit-ticket.sh", { input: review, env: { STAGE_TEST: "echo 1 test fails; exit 1" } });
  assert.equal(failing.code, 1, failing.out);
  assert.match(failing.out, /1 test fails\nThe stage's tests fail, so nothing was committed\./);
  assert.equal(git(dir, "rev-parse", "HEAD"), first);

  const committed = script(dir, "scripts/commit-ticket.sh", { input: review, env: { STAGE_TEST: "true" } });
  assert.equal(committed.code, 0, committed.out);
  const folder = realpathSync(dir);
  assert.equal(
    committed.out,
    `Committed ${git(dir, "rev-parse", "--short", "HEAD")}: T3 Parse the config file\nThe ticket's work is on the branch main in ${folder}.\nLand it with: scripts/land.sh ${folder}\n`,
  );
  assert.equal(git(dir, "log", "-1", "--format=%s"), "T3 Parse the config file");
  assert.equal(git(dir, "show", "--name-only", "--format=", "HEAD"), "parse.js");
});

test("build's land.sh rebases a ticket's branch on the run's branch and fast-forwards to it, and leaves a conflict as it was", (t) => {
  const dir = exampleRepo(t, "build");
  const commit = (cwd: string, file: string, text: string, title: string) => {
    writeFileSync(join(cwd, file), text);
    git(cwd, "add", file);
    git(cwd, "commit", "--quiet", "-m", title);
  };
  const tree1 = join(tempDir(t, "tree"), "t1");
  git(dir, "worktree", "add", "--quiet", "-b", "ticket-1", tree1);
  commit(tree1, "one.txt", "one\n", "T1 Add one");
  commit(dir, "other.txt", "other\n", "Another ticket landed");
  const before = git(dir, "rev-parse", "HEAD");

  const landed = script(dir, "scripts/land.sh", { args: [tree1] });
  assert.equal(landed.code, 0, landed.out);
  assert.equal(landed.out, `Landed ticket-1: ${git(dir, "rev-parse", "--short", "HEAD")} T1 Add one\n`);
  assert.equal(git(dir, "rev-parse", "HEAD"), git(tree1, "rev-parse", "HEAD"));
  assert.equal(git(dir, "rev-parse", "HEAD~1"), before, "the ticket's commit sits on what had landed before");

  const tree2 = join(tempDir(t, "tree"), "t2");
  git(dir, "worktree", "add", "--quiet", "-b", "ticket-2", tree2);
  commit(tree2, "one.txt", "two\n", "T2 Change one");
  commit(dir, "one.txt", "three\n", "T3 Change one too");
  const main = git(dir, "rev-parse", "HEAD");
  const ticket = git(tree2, "rev-parse", "HEAD");

  const conflict = script(dir, "scripts/land.sh", { args: [tree2] });
  assert.equal(conflict.code, 1, conflict.out);
  assert.equal(conflict.out, `The branch ticket-2 does not rebase on ${main} without a conflict, so it did not land.\nRebase it in ${tree2} with: git rebase ${main}\n`);
  assert.equal(git(dir, "rev-parse", "HEAD"), main);
  assert.equal(git(tree2, "rev-parse", "HEAD"), ticket);
  assert.equal(git(tree2, "status", "--porcelain"), "", "no rebase is left half done");

  writeFileSync(join(tree2, "loose.txt"), "not committed\n");
  const loose = script(dir, "scripts/land.sh", { args: [tree2] });
  assert.equal(loose.code, 1, loose.out);
  assert.match(loose.out, /has changes that are not committed, so it did not land\./);
});

test("build's commit-proofs.sh commits only the proofs folder, and nothing when it is missing or unchanged", (t) => {
  const dir = exampleRepo(t, "build");
  const first = git(dir, "rev-parse", "HEAD");
  const none = script(dir, "scripts/commit-proofs.sh");
  assert.equal(none.code, 0, none.out);
  assert.equal(none.out, "There is no folder proofs, so there are no proofs to commit.\n");

  writeFileSync(join(dir, "loose.txt"), "not a proof\n");
  cpSync(join(dir, "scripts"), join(dir, "proofs"), { recursive: true });
  const committed = script(dir, "scripts/commit-proofs.sh");
  assert.equal(committed.code, 0, committed.out);
  assert.equal(committed.out, `Committed the proofs in proofs: ${git(dir, "rev-parse", "--short", "HEAD")}\n`);
  assert.equal(git(dir, "log", "-1", "--format=%s"), "The proofs of the stage's gates");
  assert.ok(git(dir, "show", "--name-only", "--format=", "HEAD").split("\n").every((file) => file.startsWith("proofs/")));
  assert.equal(git(dir, "status", "--porcelain"), "?? loose.txt");

  const again = script(dir, "scripts/commit-proofs.sh");
  assert.equal(again.out, "The proofs in proofs have not changed, so there is nothing to commit.\n");

  writeFileSync(join(dir, "loose.txt"), "a gate's evidence\n");
  const named = script(dir, "scripts/commit-proofs.sh", { env: { SOUS_INPUT_PROOFS: "." }, args: ["proofs"] });
  assert.match(named.out, /have not changed/, "the argument wins over the input");
  assert.notEqual(git(dir, "rev-parse", "HEAD"), first);
});

test("textkit's ticket.md runs from its start to done: the tests gate the reviewer, and the route to done commits the ticket", async (t) => {
  const w = world(t, [
    {
      system: "^You are implementer,",
      calls: [
        { tool: "Write", args: { file_path: "test/word-count.test.js", content: WORD_COUNT_TEST } },
        handoff("Added a test for blank texts.", "reviewer"),
        { tool: "Edit", args: { file_path: "src/textkit.js", old_string: WORD_COUNT_OLD, new_string: WORD_COUNT_FIX } },
        handoff("wordCount trims the text and counts no words in a blank one. The new test covers the three cases of the ticket.", "reviewer"),
      ],
      answer: "ok",
    },
    { system: "^You are reviewer,", calls: [handoff("The change does what TK-1 asks, and the new test covers it.", "verifier")], answer: "ok" },
    { system: "^You are verifier,", calls: [handoff('wordCount("") gives 0, wordCount("   ") gives 0 and wordCount("  a b ") gives 2.', "done")], answer: "ok" },
  ]);
  const project = join(w.dir, "textkit");
  cpSync(TEXTKIT, project, { recursive: true });
  git(project, "init", "--quiet", "--initial-branch=main");
  git(project, "config", "user.name", "Test");
  git(project, "config", "user.email", "test@example.com");
  git(project, "add", "-A");
  git(project, "commit", "--quiet", "-m", "First commit");

  const ran = await w.sous2With({ cwd: project, timeoutMs: 120_000 }, "run", "--wait", "--json", "ticket", "--ticket", TK1);
  assert.equal(ran.code, 0, `sous2 run failed.\nstdout:\n${ran.stdout}\nstderr:\n${ran.stderr}`);
  const run = JSON.parse(ran.stdout) as { id: string; status: string; result?: string };
  assert.equal(run.status, "done");

  assert.deepEqual(
    thread(w, run.id).map(([, from, to]) => [from, to]),
    [
      ["person", "implementer"],
      ["implementer", "reviewer"],
      ["reviewer", "verifier"],
      ["verifier", "done"],
    ],
  );

  const [implementer, reviewer] = w.turns();
  const calls = implementer!.calls!;
  assert.equal(calls[1]!.reply?.isError, true, "the handoff with a failing test is refused");
  assert.match(calls[1]!.reply?.text ?? "", /wordCount counts no words in a blank text/);
  assert.notEqual(calls[3]!.reply?.isError, true, "the handoff goes through once the tests pass");
  assert.match(reviewer!.texts?.at(-1) ?? "", /The command `scripts\/tests\.sh` passed\./);

  // The run's result is the verifier's message, with the commit the route to done made below it.
  const record = recordOf(w, run.id);
  const branch = record.branch!;
  const head = git(project, "rev-parse", "--short", branch);
  assert.ok(run.result?.startsWith('wordCount("") gives 0'), run.result);
  assert.match(run.result ?? "", /The command `scripts\/commit\.sh` passed\./);
  assert.match(run.result ?? "", new RegExp(`Committed ${head} on ${branch}: ${TK1_TITLE}`));
  assert.equal(git(project, "log", "-1", "--format=%s", branch), TK1_TITLE);
  assert.deepEqual(git(project, "show", "--name-only", "--format=", branch).split("\n").sort(), ["src/textkit.js", "test/word-count.test.js"]);
  assert.equal(git(record.folder, "status", "--porcelain"), "", "the commit took every change");
});
