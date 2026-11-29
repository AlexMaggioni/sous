// The kept-out list: the paths of the sous home a step's program may not write, and the paths it
// must still write. The list is right when it matches what sous writes. The first two tests make
// sous write all it can in one home, note each name it writes at the home's top level, files that
// it writes and removes again included, and compare the list with those names both ways.

import assert from "node:assert/strict";
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { before, describe, it } from "node:test";
import { addAccount } from "../../src/accounts.js";
import { traceCall } from "../../src/runs/actions.js";
import { approveWorkflow, seedApprovals } from "../../src/runs/approvals.js";
import { homePaths, homeWriteProblem, moveToTrash, rememberProject, type HomePaths } from "../../src/runs/home.js";
import { keepOut } from "../../src/runs/keep-out.js";
import { createRun } from "../../src/runs/launch.js";
import { daemonMain, saveSchedules, tick } from "../../src/runs/service.js";
import { runWorker } from "../../src/runs/worker.js";
import { PERSON, fakeRunner } from "../../src/testing.js";
import { git, initGitRepo } from "../helpers/git.js";
import { triggerHome } from "../helpers/triggers.js";

/** The fs calls that write, by the index of the path they write. */
const WRITES = { writeFileSync: 0, appendFileSync: 0, openSync: 0, mkdirSync: 0, mkdtempSync: 0, renameSync: 1, linkSync: 1, copyFileSync: 1, symlinkSync: 1 } as const;

/** True when an openSync with these flags only reads. */
const readsOnly = (flags: unknown) => flags === undefined || flags === "r" || flags === fs.constants.O_RDONLY;

/**
 * Note the first name under `home` of each path sous writes while `work` runs. The engine imports
 * node:fs by name, so the writes are wrapped on the module and given to those imports too.
 */
async function namesWritten(home: string, work: () => Promise<void>): Promise<Set<string>> {
  const names = new Set<string>();
  const note = (path: unknown) => {
    if (typeof path !== "string") return;
    const rel = relative(home, resolve(path));
    if (rel && !rel.startsWith("..") && !isAbsolute(rel)) names.add(rel.split(sep)[0]!);
  };
  const module = fs as unknown as Record<string, (...args: unknown[]) => unknown>;
  const originals = Object.keys(WRITES).map((name) => [name, module[name]!] as const);
  for (const [name, original] of originals) {
    const at = WRITES[name as keyof typeof WRITES];
    module[name] = function (this: unknown, ...args: unknown[]) {
      if (name !== "openSync" || !readsOnly(args[1])) note(args[at]);
      return original.apply(this, args);
    };
  }
  syncBuiltinESMExports();
  try {
    await work();
  } finally {
    for (const [name, original] of originals) module[name] = original;
    syncBuiltinESMExports();
  }
  return names;
}

const job = "export const meta = { name: 'job', description: 'a job' }\nreturn await agent('do it', { label: 'do' })\n";

/**
 * A home where sous has done what it does: the person's files for it, a run with a journal, a
 * trigger with an item claim, approvals, a schedule, the service's state and pid file, a traced
 * call, an account, a workflow moved to the trash and the home's write probe. Gives the home and
 * each name at its top level that sous wrote or that is there at the end. The home's paths are
 * its real paths, as the list gives them.
 */
async function writtenHome(): Promise<{ paths: HomePaths; names: string[] }> {
  const h = triggerHome();
  const { paths, projectDir } = h;
  writeFileSync(join(projectDir, ".sous", "workflows", "job.js"), job);
  // The files the person writes for sous: the config (triggerHome wrote it), the secrets, a
  // saved workflow of the home and a source of the home's.
  writeFileSync(paths.secrets, "TOKEN=x\n");
  mkdirSync(paths.workflows, { recursive: true });
  writeFileSync(join(paths.workflows, "old.js"), job.replace("'job'", "'old'"));
  mkdirSync(join(paths.home, "sources"));
  writeFileSync(join(paths.home, "sources", "mine.mjs"), "export default {}\n");
  const written = await namesWritten(paths.home, async () => {
    assert.equal(homeWriteProblem(paths), undefined);
    rememberProject(paths, projectDir);
    seedApprovals(paths);
    addAccount(paths, "work", "sk-ant-oat-keepout");
    traceCall(paths, { argv: ["list"], exit: 0, through: PERSON.through });
    const record = createRun(paths, { who: PERSON, workflow: "job", projectDir, inputs: {} });
    const result = await runWorker(record.runId, "start", { paths, inner: fakeRunner(() => "done").runner, pollMs: 20, log: () => {} });
    assert.equal(result?.status, "completed");
    approveWorkflow(paths, join(projectDir, ".sous", "workflows", "job.js"), `${job}// edited\n`, PERSON);
    await h.on({ now: new Date(Date.now() - 3600_000) });
    h.w.touch(1, { open: true });
    assert.equal((await h.round()).claimed.length, 1, "the round claims the item");
    saveSchedules(paths, [{ name: "nightly", workflow: "job", projectDir, cron: "* * * * *", inputs: {}, enabled: true, createdAt: new Date().toISOString() }]);
    tick(paths, h.launch, { now: new Date(), notify: () => {}, log: () => {} });
    const service = daemonMain(paths, h.launch, { everyMs: 100, round: { log: () => {}, tell: h.tell } });
    for (let waited = 0; !existsSync(paths.daemonPid) && waited < 10_000; waited += 20) await new Promise((done) => setTimeout(done, 20));
    process.emit("SIGTERM");
    await service;
    moveToTrash(paths, join(paths.workflows, "old.js"));
  });
  return { paths: homePaths(realpathSync(paths.home)), names: [...new Set([...written, ...readdirSync(paths.home)])].sort() };
}

/** True when the absolute entry of a list names `path`: the same path, or a pattern whose * matches
 *  any characters of one name. */
function names(entry: string, path: string): boolean {
  if (!entry.includes("*")) return entry === path;
  if (dirname(entry) !== dirname(path)) return false;
  const pattern = basename(entry).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*");
  return new RegExp(`^${pattern}$`).test(basename(path));
}

describe("the kept-out list", () => {
  let home: { paths: HomePaths; names: string[] };
  before(async () => {
    home = await writtenHome();
  });

  it("every top-level entry sous writes is kept out or named writable", () => {
    const { paths } = home;
    const list = keepOut(paths, join(paths.worktrees, "step"));
    // DESIGN.md "What a grant does not stop" leaves the steps' folders writable, and the list names
    // what a step must still write.
    const writable = [paths.worktrees, paths.scratch, ...list.allowWrite];
    const missed = home.names.filter((name) => {
      const path = join(paths.home, name);
      return ![...list.denyWrite, ...writable].some((entry) => names(entry, path));
    });
    assert.deepEqual(missed, [], `the home holds names the list neither keeps out nor names writable: ${missed.join(", ")}`);
  });

  it("every name on the list is one sous writes, or one the person writes for sous", () => {
    const { paths } = home;
    const { denyWrite } = keepOut(paths, join(paths.worktrees, "step"));
    assert.ok(denyWrite.length > 0, "the list keeps something out");
    const unwritten = denyWrite.filter((entry) => !home.names.some((name) => names(entry, join(paths.home, name))));
    assert.deepEqual(unwritten, [], `the list names what sous never writes: ${unwritten.join(", ")}`);
  });

  it("a step's own folder and requests are not kept out", () => {
    const { paths } = home;
    for (const cwd of [join(paths.worktrees, "step"), join(paths.scratch, "step")]) {
      const list = keepOut(paths, cwd);
      const requests = join(paths.home, "requests");
      assert.deepEqual(list.allowWrite, [cwd, requests], "a folder in no repository has no git common dir");
      for (const path of [cwd, join(cwd, "file.txt"), requests, join(requests, "r.json")]) {
        const keeper = list.denyWrite.find((entry) => names(entry, path) || path.startsWith(`${entry}${sep}`));
        assert.equal(keeper, undefined, `${path} is kept out by ${keeper}`);
      }
    }
  });

  it("a worktree step's git common dir and its own git dir are writable", () => {
    const { paths } = home;
    const repo = initGitRepo(mkdtempSync(join(tmpdir(), "sous-keepout-repo-")));
    const worktree = join(paths.worktrees, "repo-step");
    git(repo, "worktree", "add", "-q", "-b", "sous/repo-step", worktree);
    const real = (path: string) => realpathSync(path);
    for (const cwd of [worktree, repo]) {
      const { allowWrite, denyWrite } = keepOut(paths, cwd);
      assert.ok(allowWrite.every((path) => isAbsolute(path)), `every path is absolute: ${allowWrite.join(", ")}`);
      assert.equal(allowWrite[0], real(cwd));
      const own = cwd === worktree ? [real(join(repo, ".git", "worktrees", "repo-step"))] : [];
      assert.deepEqual(allowWrite.slice(2).map(real), [real(join(repo, ".git")), ...own], `the git common dir of ${cwd}, and a worktree's own git dir`);
      assert.ok(!denyWrite.some((entry) => names(entry, allowWrite[2]!)));
    }
  });
});
