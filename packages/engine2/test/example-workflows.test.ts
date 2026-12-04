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
];

/** The test's own variables, without the one that would make a `node --test` a script runs think it is inside this test. */
function scriptEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

/** A copy of an example folder in a new git repository with one commit, removed when the test ends. */
function exampleRepo(t: { after(fn: () => void): void }, example: string): string {
  const dir = mkdtempSync(join(homedir(), `${example}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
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
