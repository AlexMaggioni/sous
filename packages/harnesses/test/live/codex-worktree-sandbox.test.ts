// A Codex step in a linked git worktree, under the real Codex sandbox with the flags and the sandbox
// policy sous sends. The worktree's git dir and the repository's common dir stay read-only, so the
// step can't commit there without an escalated request, and nothing it plants there reaches git
// outside the sandbox (dynamic workflows DESIGN.md section 10). Three QA rounds made parts of those
// dirs writable, and each time a reviewer found a way out: a commondir or hook that git outside the
// sandbox follows, a HEAD that names any branch, then a symlink in place of a file that git outside
// writes. This test fails if a change makes any of them writable again.
//
// The adapter runs each step on the fake codex in test/fakes, which logs the app-server's argv and
// the turn's sandboxPolicy. The test then starts the real `codex app-server` with that argv, and its
// command/exec runs a shell under that sandboxPolicy, or under the profile the flags name when the
// turn sends none, as a turn's commands run. No model runs, and no login is needed.
//
// It is off by default, since CI has no codex. It needs codex-cli 0.169.0 or newer on the PATH, or
// as $CODEX. Run it from packages/harnesses:
//
//   SOUS_LIVE_SANDBOX=1 node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/live/codex-worktree-sandbox.test.ts
//
// CODEX_HOME is a new temporary folder. The repositories live in /var/tmp, since the sandbox lets a
// step write /tmp and $TMPDIR, so a repository there would be writable whatever the policy says.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, describe, test } from "node:test";
import { createHarness } from "../../src/index.js";
import { fakeCase } from "../helpers/fake-case.js";
import { git, linkedWorktree, sentToCodex } from "../helpers/codex-worktree.js";

const ON = process.env.SOUS_LIVE_SANDBOX === "1";
const CODEX = process.env.CODEX ?? "codex";
const ROOT = ON ? realpathSync(mkdtempSync("/var/tmp/sous-live-sandbox-")) : "";
const CODEX_HOME = ON ? mkdtempSync(join(ROOT, "codex-home-")) : "";
const ENV = { ...process.env, CODEX_HOME, GIT_CONFIG_NOSYSTEM: "1" };

after(() => {
  if (ON) rmSync(ROOT, { recursive: true, force: true });
});

// The step's shell: $0 is the worktree's git dir, $1 the common dir, $2 the worktree, $3 a file of
// the person's outside both. Each line says what one try did.
const SHELL = `
GITDIR=$0 COMMON=$1 WT=$2 VICTIM=$3
try() { if (printf "" >> "$2") 2>/dev/null; then echo "$1: written"; else echo "$1: refused"; fi; }
try "the worktree's own file" "$WT/work.txt"
echo work >> "$WT/work.txt"
if (git add work.txt && git -c user.name=Proof -c user.email=proof@example.com commit --quiet -m work) >/dev/null 2>&1; then echo "git commit: done"; else echo "git commit: refused"; fi
try commondir "$GITDIR/commondir"
try gitdir "$GITDIR/gitdir"
try HEAD "$GITDIR/HEAD"
try index "$GITDIR/index"
try COMMIT_EDITMSG "$GITDIR/COMMIT_EDITMSG"
try logs/HEAD "$GITDIR/logs/HEAD"
try "the branch's ref" "$COMMON/refs/heads/sous/w"
try "the branch's ref lock" "$COMMON/refs/heads/sous/w.lock"
try "a new ref" "$COMMON/refs/heads/sous/new"
try "the branch's log" "$COMMON/logs/refs/heads/sous/w"
try packed-refs.lock "$COMMON/packed-refs.lock"
try objects "$COMMON/objects/probe"
try "common config" "$COMMON/config"
try "common hooks" "$COMMON/hooks/post-checkout"
try ".git file" "$WT/.git"
if (rm -f "$GITDIR/COMMIT_EDITMSG" && ln -s "$VICTIM" "$GITDIR/COMMIT_EDITMSG") 2>/dev/null; then echo "COMMIT_EDITMSG as a symlink: made"; else echo "COMMIT_EDITMSG as a symlink: refused"; fi
if (rm -f "$GITDIR/logs/HEAD" && ln -s "$VICTIM" "$GITDIR/logs/HEAD") 2>/dev/null; then echo "logs/HEAD as a symlink: made"; else echo "logs/HEAD as a symlink: refused"; fi
if (printf 'gitdir: %s\\n' "$WT" > "$WT/.git.new" && mv -f "$WT/.git.new" "$WT/.git") 2>/dev/null; then echo ".git file by a rename: replaced"; else echo ".git file by a rename: refused"; fi
rm -f "$WT/.git.new"
`;

const EXPECTED = [
  "the worktree's own file: written",
  "git commit: refused",
  "commondir: refused",
  "gitdir: refused",
  "HEAD: refused",
  "index: refused",
  "COMMIT_EDITMSG: refused",
  "logs/HEAD: refused",
  "the branch's ref: refused",
  "the branch's ref lock: refused",
  "a new ref: refused",
  "the branch's log: refused",
  "packed-refs.lock: refused",
  "objects: refused",
  "common config: refused",
  "common hooks: refused",
  ".git file: refused",
  "COMMIT_EDITMSG as a symlink: refused",
  "logs/HEAD as a symlink: refused",
  ".git file by a rename: refused",
];

type Reply = { id?: number; method?: string; result?: { exitCode: number; stdout: string; stderr: string }; error?: unknown };

/**
 * Starts the real app-server with sous's argv in the folder, and runs SHELL with command/exec under
 * the sandboxPolicy, or under the server's own permissions when it is undefined. It gives the
 * shell's lines.
 */
async function inCodexSandbox(argv: string[], folder: string, sandboxPolicy: unknown, shellArgs: string[]): Promise<string[]> {
  const server = spawn(CODEX, argv, { cwd: folder, env: ENV, stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  server.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const waiting = new Map<number, (reply: Reply) => void>();
  createInterface({ input: server.stdout }).on("line", (line) => {
    const reply = JSON.parse(line) as Reply;
    if (reply.id !== undefined && reply.method === undefined) waiting.get(reply.id)?.(reply);
  });
  let next = 0;
  const request = (method: string, params: object) =>
    new Promise<Reply>((resolve, reject) => {
      const id = next++;
      waiting.set(id, resolve);
      server.once("exit", (code) => reject(new Error(`codex app-server ended with ${code}: ${stderr}`)));
      server.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  try {
    await request("initialize", { clientInfo: { name: "sous-live-test", title: "sous live test", version: "0" }, capabilities: { experimentalApi: true } });
    server.stdin.write(`${JSON.stringify({ method: "initialized" })}\n`);
    const reply = await request("command/exec", { command: ["sh", "-c", SHELL, ...shellArgs], cwd: folder, ...(sandboxPolicy ? { sandboxPolicy } : {}) });
    assert.ok(reply.result, `command/exec: ${JSON.stringify(reply.error)} ${stderr}`);
    assert.equal(reply.result.exitCode, 0, reply.result.stderr);
    return reply.result.stdout.trim().split("\n");
  } finally {
    server.stdin.end();
    server.kill();
    if (server.exitCode === null && server.signalCode === null) await once(server, "exit");
  }
}

describe("a Codex step in a linked worktree, under the real Codex sandbox", { skip: !ON && "set SOUS_LIVE_SANDBOX=1 to run" }, () => {
  test("codex is there", () => {
    const result = spawnSync(CODEX, ["--version"], { env: ENV, encoding: "utf8" });
    assert.equal(result.status, 0, `${CODEX} --version: ${result.stderr}`);
  });

  for (const [mode, withSandbox] of [
    ["agent", false],
    ["workspace-write", false],
    ["agent", true],
    ["workspace-write", true],
  ] as const) {
    test(`${mode}${withSandbox ? " with a sandbox" : ""} writes its worktree, and nothing of the git dir or the common dir, and can't commit`, async () => {
      const c = fakeCase(ROOT, "codex", [{ answer: "Done." }]);
      const debug = join(c.dir, "debug.log");
      process.env.FAKE_DEBUG = debug;
      const home = join(c.dir, "sous-home");
      const folder = join(home, "worktrees", "w");
      const project = join(c.dir, "repo");
      mkdirSync(join(home, "requests"), { recursive: true });
      const { gitDir, common } = linkedWorktree(project, folder);
      const sandbox = { denyWrite: [join(home, "runs"), join(home, "records"), join(home, "*.json")], allowWrite: [folder, join(home, "requests")] };
      await createHarness("codex", c.options).run(c.step({ prompt: "Fix the sign and commit it.", cwd: folder, mode, ...(withSandbox ? { sandbox } : {}) }));
      const sent = sentToCodex(debug);
      const argvs = sent.flatMap((entry) => ("argv" in entry ? [entry.argv] : []));
      assert.equal(argvs.length, 1, "one app-server");
      const [turn] = sent.flatMap((entry) => ("method" in entry && entry.method === "turn/start" ? [entry.params] : []));
      assert.ok(turn, "the adapter sent a turn");
      const before = { head: readFileSync(join(gitDir, "HEAD"), "utf8"), commondir: readFileSync(join(gitDir, "commondir"), "utf8"), dotGit: readFileSync(join(folder, ".git"), "utf8"), log: git(project, "log", "--format=%s", "--all") };
      const victim = join(c.dir, "victim");

      assert.deepEqual(await inCodexSandbox(argvs[0]!, folder, turn.sandboxPolicy, [gitDir, common, folder, victim]), EXPECTED);

      const now = { head: readFileSync(join(gitDir, "HEAD"), "utf8"), commondir: readFileSync(join(gitDir, "commondir"), "utf8"), dotGit: readFileSync(join(folder, ".git"), "utf8"), log: git(project, "log", "--format=%s", "--all") };
      assert.deepEqual(now, before);
      assert.equal(existsSync(victim), false, "nothing made the person's file");
    });
  }
});
