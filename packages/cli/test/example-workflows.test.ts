// The example workflows for sous in examples/. Each .md file passes the real `sous check`, each
// route command is an executable script of its example, each script does what its top comment
// says when it runs in a temporary repository, and textkit's ticket.md runs on the fakes from its
// start to done.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseWorkflow } from "../src/workflow.js";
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
  ["textkit", "scout", []],
  ["scouts", "linear-scout", []],
  ["scouts", "github-scout", []],
  ["build", "build", ["--design", "docs/stage-1.md"]],
  ["build", "build-ticket", []],
  ["implement-ticket", "implement-ticket", ["--ticket", "IE-1"]],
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

test("each example workflow passes the real sous check", async (t) => {
  const w = world(t);
  for (const [example, name, inputs] of WORKFLOWS) {
    const file = join(EXAMPLES, example, ".sous", "workflows", `${name}.md`);
    const checked = await w.sousWith({ cwd: join(EXAMPLES, example) }, "check", file, ...inputs);
    assert.equal(checked.code, 0, `sous check ${file}\nstdout:\n${checked.stdout}\nstderr:\n${checked.stderr}`);
    assert.equal(checked.stdout.trim(), `${file} is fine.`);
  }
});

test("each route command of an example workflow is an executable script of its example, with a comment at its top", () => {
  const seen: string[] = [];
  for (const [example, name] of WORKFLOWS) {
    const file = join(EXAMPLES, example, ".sous", "workflows", `${name}.md`);
    const { workflow, problems } = parseWorkflow(readFileSync(file, "utf8"), file);
    assert.deepEqual(problems, [], file);
    for (const [member, { to }] of Object.entries(workflow!.team.members)) {
      for (const [target, { run }] of Object.entries(to)) {
        if (run === undefined) continue;
        const where = `${name}.md, the route from ${member} to ${target}`;
        assert.match(run, /^scripts\/[a-z-]+\.sh$/, where);
        const path = join(EXAMPLES, example, run);
        accessSync(path, constants.X_OK);
        const [shebang, comment] = readFileSync(path, "utf8").split("\n");
        assert.equal(shebang, "#!/usr/bin/env bash", path);
        assert.match(comment ?? "", /^# \S/, `${where}: ${run} says at its top what it does`);
        seen.push(`${example}/${run}`);
      }
    }
  }
  assert.deepEqual(
    [...new Set(seen)].sort(),
    [
      "build/scripts/commit-proofs.sh",
      "build/scripts/commit-ticket.sh",
      "build/scripts/stage-tests.sh",
      "implement-ticket/scripts/checks.sh",
      "implement-ticket/scripts/lock-tests.sh",
      "implement-ticket/scripts/open-pr.sh",
      "textkit/scripts/commit.sh",
      "textkit/scripts/save-drafts.sh",
      "textkit/scripts/tests.sh",
    ],
  );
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

  // A worktree whose path has a space gets a land command the shell reads as one argument.
  const spaced = join(tempDir(t, "build"), "ticket T4");
  cpSync(dir, spaced, { recursive: true });
  writeFileSync(join(spaced, "load.js"), "export const load = () => ({});\n");
  const quoted = script(spaced, "scripts/commit-ticket.sh", { input: "T4 Load the config file\n", env: { STAGE_TEST: "true" } });
  assert.equal(quoted.code, 0, quoted.out);
  const land = /^Land it with: scripts\/land\.sh (.+)$/m.exec(quoted.out)?.[1] ?? "";
  const read = spawnSync("bash", ["-c", `printf '%s\\n' ${land}`], { encoding: "utf8" });
  assert.equal(read.stdout, `${realpathSync(spaced)}\n`, quoted.out);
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

/** The variables sous gives implement-ticket's scripts in one run, with a test command that needs answer.txt to hold 42. */
const TICKET_ENV = { SOUS_RUN_ID: "20261204-101500-ab12", SOUS_INPUT_TICKET: "IE-1", SOUS_INPUT_TEST: "bash test/answer.sh" };
/** The test writer's test of IE-1. */
const ANSWER_TEST = 'grep -qsx 42 answer.txt || { echo "answer.txt does not hold 42"; exit 1; }\n';

test("implement-ticket's lock-tests.sh commits the test writer's tests, and checks.sh refuses a change to them or a failing test command", (t) => {
  const dir = exampleRepo(t, "implement-ticket");
  const first = git(dir, "rev-parse", "HEAD");
  const env = TICKET_ENV;

  const unlocked = script(dir, "scripts/checks.sh", { env });
  assert.equal(unlocked.code, 1, unlocked.out);
  assert.match(unlocked.out, /^No tests are locked in this run\./);
  const nothing = script(dir, "scripts/lock-tests.sh", { env });
  assert.equal(nothing.code, 1, nothing.out);
  assert.match(nothing.out, /^There is nothing to lock\./);

  mkdirSync(join(dir, "test"));
  writeFileSync(join(dir, "test", "answer.sh"), ANSWER_TEST);
  const locked = script(dir, "scripts/lock-tests.sh", { env });
  assert.equal(locked.code, 0, locked.out);
  const lock = git(dir, "rev-parse", "HEAD");
  assert.equal(locked.out, `Locked the tests in ${git(dir, "rev-parse", "--short", "HEAD")}.\nThe locked files:\n  test/answer.sh\n`);
  assert.equal(git(dir, "rev-parse", "HEAD~1"), first);
  assert.equal(git(dir, "log", "-1", "--format=%s"), "Tests for IE-1");
  assert.equal(git(dir, "rev-parse", `refs/worktree/sous/tests/${env.SOUS_RUN_ID}`), lock);

  const failing = script(dir, "scripts/checks.sh", { env });
  assert.equal(failing.code, 1, failing.out);
  assert.equal(failing.out, "answer.txt does not hold 42\n");
  writeFileSync(join(dir, "answer.txt"), "42\n");
  const passing = script(dir, "scripts/checks.sh", { env });
  assert.equal(passing.code, 0, passing.out);

  writeFileSync(join(dir, "test", "answer.sh"), "exit 0\n");
  const changed = script(dir, "scripts/checks.sh", { env });
  assert.equal(changed.code, 1, changed.out);
  assert.match(changed.out, new RegExp(`^These locked tests changed:\n  test/answer\\.sh\nPut each back with: git checkout ${lock} -- <file>\n`));
  rmSync(join(dir, "test", "answer.sh"));
  assert.equal(script(dir, "scripts/checks.sh", { env }).code, 1, "a deleted locked test is a change too");
  git(dir, "checkout", lock, "--", "test/answer.sh");
  assert.equal(script(dir, "scripts/checks.sh", { env }).code, 0, "the test put back passes the checks");
  assert.equal(script(dir, "scripts/checks.sh", { env: { ...env, SOUS_RUN_ID: "20261204-101500-cd34" } }).code, 1, "another run has no tests locked");

  // Later the test writer changes a locked test and stages a new one, while the implementer's answer.txt is not committed.
  writeFileSync(join(dir, "test", "answer.sh"), `${ANSWER_TEST}echo checked\n`);
  writeFileSync(join(dir, "test", "more.sh"), "grep -q 4 answer.txt\n");
  git(dir, "add", "test/more.sh");
  const relocked = script(dir, "scripts/lock-tests.sh", { env });
  assert.equal(relocked.code, 0, relocked.out);
  assert.equal(relocked.out, `Locked the tests again in ${git(dir, "rev-parse", "--short", "HEAD")}.\nThe locked files:\n  test/answer.sh\n  test/more.sh\n`);
  assert.equal(git(dir, "rev-parse", "HEAD~1"), first, "the tests stay one commit");
  assert.equal(git(dir, "rev-parse", `refs/worktree/sous/tests/${env.SOUS_RUN_ID}`), git(dir, "rev-parse", "HEAD"));
  assert.equal(git(dir, "status", "--porcelain"), "?? answer.txt", "the implementer's work stays out of the tests");
  writeFileSync(join(dir, "test", "more.sh"), "exit 0\n");
  assert.match(script(dir, "scripts/checks.sh", { env }).out, /^These locked tests changed:\n  test\/more\.sh\n/);
  git(dir, "checkout", "HEAD", "--", "test/more.sh");

  const same = script(dir, "scripts/lock-tests.sh", { env });
  assert.equal(same.code, 0, same.out);
  assert.match(same.out, /^The locked tests have not changed\.\n/);

  git(dir, "add", "answer.txt");
  git(dir, "commit", "--quiet", "-m", "The implementer's commit");
  const moved = script(dir, "scripts/lock-tests.sh", { env });
  assert.equal(moved.code, 1, moved.out);
  assert.match(moved.out, /^The branch has commits after the tests' commit /);
});

test("implement-ticket's lock-tests.sh and checks.sh refuse a member's shell, which has SOUS_MEMBER, and change nothing", (t) => {
  const dir = exampleRepo(t, "implement-ticket");
  const first = git(dir, "rev-parse", "HEAD");
  const ref = `refs/worktree/sous/tests/${TICKET_ENV.SOUS_RUN_ID}`;
  const member = { ...TICKET_ENV, SOUS_MEMBER: "implementer" };
  const refused = (path: string) => {
    const ran = script(dir, path, { env: member });
    assert.equal(ran.code, 1, `${path}: ${ran.out}`);
    assert.equal(ran.out, "Only a handoff runs this script.\n", path);
  };

  mkdirSync(join(dir, "test"));
  writeFileSync(join(dir, "test", "answer.sh"), ANSWER_TEST);
  refused("scripts/lock-tests.sh");
  assert.equal(git(dir, "rev-parse", "HEAD"), first, "no tests' commit");
  assert.equal(git(dir, "for-each-ref", ref), "", "no ref");
  assert.equal(git(dir, "status", "--porcelain"), "?? test/", "the tests stay as they were");

  assert.equal(script(dir, "scripts/lock-tests.sh", { env: TICKET_ENV }).code, 0);
  const lock = git(dir, "rev-parse", "HEAD");
  writeFileSync(join(dir, "answer.txt"), "42\n");
  assert.equal(script(dir, "scripts/checks.sh", { env: TICKET_ENV }).code, 0, "the checks pass for a handoff");
  refused("scripts/checks.sh");

  writeFileSync(join(dir, "test", "answer.sh"), `${ANSWER_TEST}echo checked\n`);
  writeFileSync(join(dir, "test", "more.sh"), "grep -q 4 answer.txt\n");
  git(dir, "add", "test/more.sh");
  const status = git(dir, "status", "--porcelain");
  refused("scripts/lock-tests.sh");
  assert.equal(git(dir, "rev-parse", "HEAD"), lock, "the tests' commit is the same");
  assert.equal(git(dir, "rev-parse", ref), lock, "the ref is the same");
  assert.equal(git(dir, "status", "--porcelain"), status, "the changes stay as they were");
  refused("scripts/checks.sh");

  const noMember = { ...TICKET_ENV, SOUS_MEMBER: "" };
  const empty = script(dir, "scripts/checks.sh", { env: noMember });
  assert.match(empty.out, /^These locked tests changed:/, "an empty SOUS_MEMBER is no member");
  const relocked = script(dir, "scripts/lock-tests.sh", { env: noMember });
  assert.equal(relocked.code, 0, relocked.out);
  assert.match(relocked.out, /^Locked the tests again in /, "an empty SOUS_MEMBER is no member to lock-tests.sh either");
});

test("implement-ticket's open-pr.sh commits the work titled with the message's first line, pushes it and opens the pull request with the rest as its body", (t) => {
  const dir = exampleRepo(t, "implement-ticket");
  const env = TICKET_ENV;
  mkdirSync(join(dir, "test"));
  writeFileSync(join(dir, "test", "answer.sh"), ANSWER_TEST);
  assert.equal(script(dir, "scripts/lock-tests.sh", { env }).code, 0);
  const tests = git(dir, "rev-parse", "HEAD");

  // A gh that answers the default branch and records the arguments of pr create.
  const bin = tempDir(t, "bin");
  const ghLog = join(bin, "pr-create.args");
  writeFileSync(
    join(bin, "gh"),
    [
      "#!/usr/bin/env bash",
      'case "$1 $2" in',
      '  "repo view") echo main ;;',
      `  "pr create") printf '%s\\0' "$@" > ${JSON.stringify(ghLog)}; echo "Creating a pull request"; echo https://github.com/acme/app/pull/7 ;;`,
      "  *) exit 1 ;;",
      "esac",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const withGh = { ...env, PATH: `${bin}:${process.env.PATH}` };
  const message = "IE-1: Answer with 42\n\nanswer.txt holds 42.\n\n- AC1: test/answer.sh\n";
  const ghArgs = () => readFileSync(ghLog, "utf8").split("\0").slice(0, -1);

  const empty = script(dir, "scripts/open-pr.sh", { input: "\n \n", env: withGh });
  assert.equal(empty.code, 1, empty.out);
  assert.match(empty.out, /^The message is empty\./);

  const failing = script(dir, "scripts/open-pr.sh", { input: message, env: withGh });
  assert.equal(failing.code, 1, failing.out);
  assert.equal(failing.out, "answer.txt does not hold 42\nThe checks fail, so nothing was committed or pushed.\n");
  assert.equal(git(dir, "rev-parse", "HEAD"), tests);

  writeFileSync(join(dir, "answer.txt"), "42\n");
  const noRemote = script(dir, "scripts/open-pr.sh", { input: message, env: withGh });
  assert.equal(noRemote.code, 1, noRemote.out);
  assert.match(noRemote.out, /The push of ie-1-answer-with-42 failed, so no pull request was opened\.\n$/);
  assert.equal(existsSync(ghLog), false);

  const origin = tempDir(t, "origin");
  git(origin, "init", "--quiet", "--bare");
  git(dir, "remote", "add", "origin", origin);
  const opened = script(dir, "scripts/open-pr.sh", { input: message, env: withGh });
  assert.equal(opened.code, 0, opened.out);
  const head = git(dir, "rev-parse", "HEAD");
  assert.equal(
    opened.out,
    `Pushed ${git(dir, "rev-parse", "--short", "HEAD")} to the branch ie-1-answer-with-42.\nOpened the pull request into main: https://github.com/acme/app/pull/7\n`,
  );
  assert.equal(git(dir, "log", "-1", "--format=%s"), "IE-1: Answer with 42");
  assert.equal(git(dir, "rev-parse", "HEAD~1"), tests, "the work's commit sits on the tests' commit");
  assert.equal(git(dir, "show", "--name-only", "--format=", "HEAD"), "answer.txt");
  assert.equal(git(origin, "rev-parse", "refs/heads/ie-1-answer-with-42"), head);
  assert.deepEqual(ghArgs(), ["pr", "create", "--head", "ie-1-answer-with-42", "--base", "main", "--title", "IE-1: Answer with 42", "--body", "answer.txt holds 42.\n\n- AC1: test/answer.sh"]);

  const based = script(dir, "scripts/open-pr.sh", { input: message, env: { ...withGh, SOUS_INPUT_BASE: "release" } });
  assert.equal(based.code, 0, based.out);
  assert.equal(git(dir, "rev-parse", "HEAD"), head, "nothing new to commit");
  assert.equal(ghArgs()[5], "release");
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

  const ran = await w.sousWith({ cwd: project, timeoutMs: 120_000 }, "run", "--wait", "--json", "ticket", "--ticket", TK1);
  assert.equal(ran.code, 0, `sous run failed.\nstdout:\n${ran.stdout}\nstderr:\n${ran.stderr}`);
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
