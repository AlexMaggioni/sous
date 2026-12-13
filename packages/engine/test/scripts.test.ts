// The scripts of a run (design 6.4), alone: the copies a run takes when it starts, the line that
// runs a copy or a command, what a script gets and gives, and a copy that the working folder's
// file no longer matches. The runs that use them are in handoff-scripts, script-steps and setup.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { changedFrom, inputVariable, outFolder, planScripts, readCopies, runScript, scriptLine, writeCopies } from "../src/scripts.js";
import { agent, plan, script } from "./helpers/plan.js";
import { git } from "./helpers/world.js";

/** A new folder that the test deletes when it ends. */
function folder(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), "sous-scripts-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A git repository in `dir` with these files in its one commit. */
function repo(dir: string, files: Record<string, string>): void {
  git(dir, "init", "--quiet", "--initial-branch=main");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git(dir, "add", "-f", ".");
  git(dir, "commit", "--quiet", "-m", "First commit");
}

test("a script gets its stdin, its working folder and the variables it is given, and no others", async (t) => {
  const cwd = folder(t);
  const line = 'read -r first; printf "%s|%s|%s|%s" "$first" "$(pwd -P)" "${ONLY-unset}" "${HOME-unset}"; echo " said to stderr" >&2';
  const result = await runScript(line, { cwd, stdin: "from stdin\n", env: { ONLY: "given", PATH: "/usr/bin:/bin" } });
  assert.equal(result.code, 0, result.output);
  assert.equal(result.command, line);
  assert.equal(result.output, `from stdin|${realpathSync(cwd)}|given|unset\n said to stderr`);
  assert.ok(result.ms >= 0);
});

test("a copy whose first line is #! runs directly, any other runs with bash, and each takes its args as words", async (t) => {
  const dir = folder(t);
  const scripts = join(dir, "scripts");
  mkdirSync(join(scripts, "tools"), { recursive: true });
  writeFileSync(join(scripts, "tools", "node.js"), `#!${process.execPath}\nconsole.log(["node", ...process.argv.slice(2)].join("|"));\n`);
  chmodSync(join(scripts, "tools", "node.js"), 0o755);
  writeFileSync(join(scripts, "tools", "plain.sh"), 'printf "%s|" bash "$@"\n');
  const env = { PATH: "/usr/bin:/bin" };

  const node = scriptLine(scripts, { script: "tools/node.js", args: ["one", "two words", "it's"] });
  assert.equal((await runScript(node, { cwd: dir, stdin: "", env })).output, "node|one|two words|it's");
  const plain = scriptLine(scripts, { script: "tools/plain.sh", args: ["one", "two words"] });
  assert.match(plain, /^bash /);
  assert.equal((await runScript(plain, { cwd: dir, stdin: "", env })).output, "bash|one|two words|");
  assert.equal(scriptLine(scripts, { run: "echo hi && exit 3" }), "echo hi && exit 3");
  const run = await runScript(scriptLine(scripts, { run: "echo hi && exit 3" }), { cwd: dir, stdin: "", env });
  assert.deepEqual([run.code, run.output], [3, "hi"]);
});

test("a script that is stopped ends with its whole process group, and keeps only the last 200,000 characters of its output", async (t) => {
  const dir = folder(t);
  const stop = new AbortController();
  let pid = 0;
  const started = Date.now();
  const running = runScript("(sleep 30; echo late > late.txt) & echo $! > child.pid; wait", { cwd: dir, stdin: "", env: { PATH: "/usr/bin:/bin" }, signal: stop.signal, onStart: (one) => (pid = one) });
  // The shell makes child.pid before echo writes to it, so wait for the whole line with the number.
  const pidFile = join(dir, "child.pid");
  while (!(existsSync(pidFile) && /^\d+\n$/.test(readFileSync(pidFile, "utf8")))) await new Promise((resolve) => setTimeout(resolve, 20));
  stop.abort();
  const result = await running;
  assert.notEqual(result.code, 0);
  assert.ok(Date.now() - started < 10_000);
  assert.ok(pid > 0);
  const child = Number(readFileSync(pidFile, "utf8"));
  // runScript gives its result once every process of the group has closed the output pipes, so the
  // child has ended by then. kill(pid, 0) still answers for an ended process until it is reaped.
  // The child's parent, the script's shell, ended in the same stop, so another process reaps the
  // child. On macOS that is launchd. On Linux it is the nearest subreaper, such as `systemd --user`
  // or a container's init, or else init. On a loaded machine the reaping can come a few
  // milliseconds after runScript's result. The test waits for it, with a bound far below the 30
  // seconds a child the stop missed would sleep.
  const reaped = Date.now() + 5_000;
  for (;;) {
    try {
      process.kill(child, 0);
    } catch {
      break;
    }
    if (Date.now() > reaped) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.throws(() => process.kill(child, 0), "the script's child ended with it");

  const long = await runScript("head -c 250000 /dev/zero | tr '\\0' a; printf END", { cwd: dir, stdin: "", env: { PATH: "/usr/bin:/bin" } });
  assert.equal(long.output.length, 200_000);
  assert.ok(long.output.endsWith("aaaEND"));
});

test("an input's variable is SOUS_INPUT_ and its name in capitals, with each other character as _", () => {
  assert.equal(inputVariable("ticket-id"), "SOUS_INPUT_TICKET_ID");
  assert.equal(inputVariable("Base.branch"), "SOUS_INPUT_BASE_BRANCH");
});

test("the copies come from the starting commit, and a file the commit lacks from the project folder, with a note", (t) => {
  const project = folder(t);
  repo(project, { ".sous/scripts/tests.sh": "exit 1\n" });
  writeFileSync(join(project, ".sous/scripts/tests.sh"), "exit 0\n");
  mkdirSync(join(project, "tools"));
  writeFileSync(join(project, "tools", "new.sh"), "echo new\n");

  const copies = readCopies(project, [".sous/scripts/tests.sh", "tools/new.sh"]);
  assert.equal(copies.commit, git(project, "rev-parse", "HEAD"));
  assert.deepEqual(copies.notes, ["The last commit lacks the script tools/new.sh, so sous copies it from the project folder."]);
  const scripts = join(project, "run-scripts");
  writeCopies(scripts, copies);
  assert.equal(readFileSync(join(scripts, ".sous/scripts/tests.sh"), "utf8"), "exit 1\n", "the commit's text, not the folder's");
  assert.equal(readFileSync(join(scripts, "tools/new.sh"), "utf8"), "echo new\n");

  assert.throws(() => readCopies(project, ["tools/gone.sh"]), { message: "The script tools/gone.sh is not in the project, so the run cannot start. Add it, or take it out of the workflow." });

  const plain = folder(t);
  writeFileSync(join(plain, "check.sh"), "true\n");
  const noGit = readCopies(plain, ["check.sh"]);
  assert.equal(noGit.commit, undefined);
  assert.deepEqual(noGit.notes, ["The project is no git repository with a commit, so sous copies the script check.sh from the project folder."]);
});

test("a copy has changed when the working folder's file differs from it, and not when the file matches or is gone", (t) => {
  const dir = folder(t);
  const scripts = join(dir, "scripts");
  const work = join(dir, "work");
  mkdirSync(join(scripts, "s"), { recursive: true });
  mkdirSync(join(work, "s"), { recursive: true });
  writeFileSync(join(scripts, "s", "a.sh"), "exit 1\n");
  writeFileSync(join(work, "s", "a.sh"), "exit 1\n");
  assert.equal(changedFrom(scripts, work, { script: "s/a.sh", args: [] }), false);
  writeFileSync(join(work, "s", "a.sh"), "exit 0\n");
  assert.equal(changedFrom(scripts, work, { script: "s/a.sh", args: [] }), true);
  rmSync(join(work, "s", "a.sh"));
  assert.equal(changedFrom(scripts, work, { script: "s/a.sh", args: [] }), false);
  assert.equal(changedFrom(scripts, work, { run: "true" }), false);
});

test("the scripts of a plan are each script file it names, once, and an entry's output folder is under .sous/out/<run>", () => {
  const p = plan("two", [
    agent("build", "Build it.", { handoff: [{ script: "a.sh", args: [] }, { run: "true" }, { script: "b.sh", args: ["x"] }] }),
    script("check", { script: "a.sh", args: [] }),
    script("lint", { run: "npm run lint" }),
  ]);
  assert.deepEqual(planScripts(p), ["a.sh", "b.sh"]);
  assert.equal(outFolder("/w", "20261210-101500-3f9a", "review.2"), "/w/.sous/out/20261210-101500-3f9a/review.2");
  assert.equal(outFolder("/w", "20261210-101500-3f9a", "fan/a/check.1"), "/w/.sous/out/20261210-101500-3f9a/fan_a_check.1");
});
