// The worker turns the sandbox on for its agent steps: each agent step's program gets the run's
// kept-out list (Step.sandbox) and SOUS_SANDBOXED=1 beside its session token, so its writing sous
// commands go through the requests folder. A code step runs the script the person wrote, and gets
// neither (DESIGN.md "Grants"). The worker always names the steps' folder, so no agent step runs
// with the marker and no sandbox. A dry run starts no program, so it runs no git for the list.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ensureHome, homePaths } from "../../src/runs/home.js";
import { keepOut } from "../../src/runs/keep-out.js";
import { createRun } from "../../src/runs/launch.js";
import { withSessionTokens } from "../../src/runs/step-tokens.js";
import { runWorker } from "../../src/runs/worker.js";
import { createSteps } from "../../src/steps/steps.js";
import { PERSON, fakeRunner } from "../../src/testing.js";
import { fakePlace, onFakes, routed } from "../helpers/fake-steps.js";
import { initGitRepo } from "../helpers/git.js";
import { quiet, setup } from "./fixture.js";

const ONE_AGENT = `export const meta = { name: 'one', description: 'One agent step', place: 'folder' }
return await agent("Look.", { label: "lead" })`;

const AGENT_AND_CODE = `export const meta = { name: 'both', description: 'An agent step and a code step', place: 'none' }
await agent("Look.", { label: "lead" })
const code = await sh('printf %s "\${SOUS_SANDBOXED-unset}"', { label: "code" })
return code.stdout`;

interface Sandbox {
  denyWrite: string[];
  allowWrite: string[];
}

/** The --settings each fake Claude Code program started with, read as JSON. */
function claudeSettings(log: string): Array<{ sandbox?: { filesystem?: { denyWrite?: string[] } } }> {
  const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
  return lines
    .map((line) => JSON.parse(line) as { argv?: string[] })
    .filter((line) => line.argv?.includes("--settings"))
    .map((line) => JSON.parse(line.argv![line.argv!.indexOf("--settings") + 1]!));
}

describe("the sandbox of a worker's steps", () => {
  it("gives an agent step's program the kept-out list and SOUS_SANDBOXED", async () => {
    const { paths } = setup({});
    const place = fakePlace([{ match: "^Look", run: 'printf %s "$SOUS_SANDBOXED" > sandboxed.txt', answer: "Looked." }]);
    const steps = withSessionTokens(paths, "mx1aaaaa-runa01", createSteps(onFakes(place)), { cwd: place.cwd, env: process.env });
    try {
      const result = await steps.run("Look.", routed(steps, { label: "lead", model: "claude/haiku" }, { runId: "mx1aaaaa-runa01", callIndex: 0, cwd: place.cwd }));
      assert.equal(result, "Looked.");
    } finally {
      await steps.dispose();
    }
    const [settings] = claudeSettings(join(place.dir, "fake.log"));
    assert.deepEqual(settings?.sandbox?.filesystem?.denyWrite, keepOut(paths, place.cwd, process.env).denyWrite, "the program's sandbox keeps the list out");
    assert.equal(readFileSync(join(place.cwd, "sandboxed.txt"), "utf8"), "1", "the program's shell has SOUS_SANDBOXED=1");
  });

  it("gives a code step neither, while the run's agent step gets both", async () => {
    const { paths, projectDir } = setup({ both: AGENT_AND_CODE });
    const { runId } = createRun(paths, { who: PERSON, workflow: "both", projectDir, inputs: {} });
    const seen: Array<{ sandbox?: Sandbox; marker?: string }> = [];
    const { runner } = fakeRunner((call) => {
      seen.push({ sandbox: call.options.sandbox as Sandbox | undefined, marker: (call.options.env as Record<string, string> | undefined)?.SOUS_SANDBOXED });
      return "ok";
    });
    const result = await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(result?.status, "completed", JSON.stringify(result));
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.marker, "1", "the agent step has the marker");
    assert.ok(seen[0]!.sandbox, "the agent step has the kept-out list");
    assert.equal(result?.result, "unset", "the code step's command has no SOUS_SANDBOXED");
  });

  it("lets an agent step write its own folder and the requests folder the worker reads", async () => {
    const { paths, projectDir } = setup({ both: AGENT_AND_CODE });
    const { runId } = createRun(paths, { who: PERSON, workflow: "both", projectDir, inputs: {} });
    const seen: Array<{ cwd?: string; sandbox?: Sandbox }> = [];
    const { runner } = fakeRunner((call) => {
      seen.push({ cwd: call.options.cwd as string | undefined, sandbox: call.options.sandbox as Sandbox | undefined });
      return "ok";
    });
    const result = await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(result?.status, "completed", JSON.stringify(result));
    const [{ cwd, sandbox }] = seen as [{ cwd?: string; sandbox?: Sandbox }];
    assert.ok(cwd, "the step has a folder");
    assert.deepEqual(sandbox, keepOut(paths, cwd, process.env), "the list is the run's kept-out list for the step's folder");
    assert.ok(sandbox.allowWrite.includes(realpathSync(cwd)), `the step's folder is writable: ${JSON.stringify(sandbox.allowWrite)}`);
    assert.ok(sandbox.allowWrite.includes(realpathSync(paths.requests)), `the requests folder is writable: ${JSON.stringify(sandbox.allowWrite)}`);
  });

  it("runs no git on a dry run, so the list leaves out the git common dir", async () => {
    const { paths, projectDir } = setup({ one: ONE_AGENT });
    initGitRepo(projectDir);
    const lists = async (dryRun: boolean) => {
      const { runId } = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} });
      const seen: Array<Sandbox | undefined> = [];
      const { runner } = fakeRunner((call) => (seen.push(call.options.sandbox as Sandbox | undefined), "ok"));
      const result = await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: quiet, dryRun });
      assert.equal(result?.status, "completed", JSON.stringify(result));
      return seen;
    };
    const common = join(realpathSync(projectDir), ".git");
    const [live] = await lists(false);
    assert.ok(live, "the run's step has the kept-out list");
    assert.ok(live.allowWrite.includes(common), `a run's step may write its git common dir: ${JSON.stringify(live)}`);
    const [dry] = await lists(true);
    assert.ok(dry, "the dry run's step has the kept-out list");
    assert.deepEqual(dry.denyWrite, live.denyWrite, "the dry run keeps the same paths out");
    assert.ok(!dry.allowWrite.includes(common), `the dry run ran no git: ${JSON.stringify(dry)}`);
  });

  it("takes the steps' folder from the worker, so an agent step never has the marker without a sandbox", () => {
    const { paths } = setup({});
    // Type checks only: a worker's steps always have a folder to keep the list for.
    const typed = () => {
      // @ts-expect-error the steps' folder is required
      withSessionTokens(paths, "mx1aaaaa-runa01", createSteps(onFakes(fakePlace([]))));
      // @ts-expect-error the steps' folder is required
      withSessionTokens(paths, "mx1aaaaa-runa01", createSteps(onFakes(fakePlace([]))), { env: process.env });
    };
    assert.equal(typeof typed, "function");
  });

  it("gives a step in a linked scratch folder no git common dir", () => {
    const repo = initGitRepo(realpathSync(mkdtempSync(join(tmpdir(), "sous-sandbox-repo-"))));
    const paths = homePaths(join(realpathSync(mkdtempSync(join(tmpdir(), "sous-sandbox-home-"))), "home"));
    mkdirSync(paths.home);
    // The scratch folder is a link into a repository, as when the person keeps it on another disk.
    mkdirSync(join(repo, "scratch"));
    symlinkSync(join(repo, "scratch"), paths.scratch);
    ensureHome(paths);
    const cwd = join(paths.scratch, "step");
    mkdirSync(cwd);
    const { allowWrite } = keepOut(paths, cwd, process.env);
    assert.deepEqual(allowWrite, [join(repo, "scratch", "step"), paths.requests], "a scratch folder is no checkout of the step's, so only its folder and requests are writable");
  });

  it("gives a step whose folder is a link into a repository's subfolder that repository's git common dir", () => {
    const repo = initGitRepo(realpathSync(mkdtempSync(join(tmpdir(), "sous-sandbox-repo-"))));
    const paths = ensureHome(homePaths(join(realpathSync(mkdtempSync(join(tmpdir(), "sous-sandbox-home-"))), "home")));
    mkdirSync(join(repo, "sub", "deeper"), { recursive: true });
    // git names the common dir from a subfolder by a relative path, which counts from the real folder.
    const cwd = join(paths.worktrees, "linked");
    symlinkSync(join(repo, "sub", "deeper"), cwd);
    const { allowWrite } = keepOut(paths, cwd, process.env);
    assert.deepEqual(allowWrite, [join(repo, "sub", "deeper"), paths.requests, join(repo, ".git")]);
  });
});
