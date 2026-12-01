import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { AgentResult, StepRequest } from "../src/steps/agent-run.js";
import type { AgentRunner } from "../src/steps/agent-runner.js";
import type { TSchema } from "typebox";
import { WorkflowError, WorkflowErrorCode } from "../src/errors.js";
import { CALL_INPUTS_FORMAT, type WorkflowRunOptions, runWorkflow } from "../src/workflow.js";
import { stepTree, tempPlaces } from "./helpers/places.js";
import { reporting } from "./helpers/runners.js";

type RunOverrides = Omit<WorkflowRunOptions, "agent">;

async function fingerprintFor(optionsSource: string, overrides: RunOverrides = {}): Promise<string | undefined> {
  let fingerprint: string | undefined;
  const runner: AgentRunner = {
    async run<S extends TSchema | undefined = undefined>(
      _prompt: string,
      options?: StepRequest<S>,
    ): Promise<AgentResult<S>> {
      fingerprint = options?.callInputsHash;
      return "ok" as AgentResult<S>;
    },
  };
  await runWorkflow(
    `export const meta = { name: 'fingerprint', description: 'input fingerprint' }
await Promise.resolve()
return await agent('same-prompt', ${optionsSource})`,
    { ...overrides, agent: reporting(runner), persistLogs: false },
  );
  return fingerprint;
}

describe("agent input fingerprints", () => {
  it("pins the format and exact canonical bytes for default effective inputs", async () => {
    assert.equal(CALL_INPUTS_FORMAT, 2);
    const fingerprint = await fingerprintFor("{}");
    const canonical = JSON.stringify({
      backends: null,
      cwd: null,
      images: null,
      isolation: null,
      keepSession: false,
      label: "agent 1",
      mcpServers: null,
      meta: null,
      promptMeta: null,
    });
    const expected = createHash("sha256").update(canonical).digest("hex");

    assert.equal(fingerprint, expected);
  });

  it("sorts record keys recursively while preserving array order", async () => {
    const keysA = await fingerprintFor("{ label: 'fixed', mcpServers: [{ name: 'tools', command: 'tool-server', args: ['--stdio'] }] }");
    const keysB = await fingerprintFor("{ mcpServers: [{ args: ['--stdio'], command: 'tool-server', name: 'tools' }], label: 'fixed' }");
    const ordered = await fingerprintFor("{ label: 'fixed', mcpServers: [{ name: 'a', command: 'a' }, { name: 'b', command: 'b' }] }");
    const reordered = await fingerprintFor("{ label: 'fixed', mcpServers: [{ name: 'b', command: 'b' }, { name: 'a', command: 'a' }] }");

    assert.equal(keysA, keysB);
    assert.notEqual(ordered, reordered);
  });

  it("changes for every script-level unhashed execution input", async () => {
    const nonGitCwd = mkdtempSync(join(tmpdir(), "sous-inputs-nogit-"));
    try {
      const baseline = await fingerprintFor("{ label: 'fixed' }", { cwd: nonGitCwd });
      const variants = await Promise.all([
        fingerprintFor("{ label: 'fixed', images: [{ data: 'aGVsbG8=', mimeType: 'image/png' }] }", {
          cwd: nonGitCwd,
        }),
        fingerprintFor("{ label: 'fixed', cwd: 'packages/engine' }", { cwd: nonGitCwd }),
        fingerprintFor(
          "{ label: 'fixed', mcpServers: [{ name: 'tools', command: 'tool-server', args: ['--stdio'], env: [] }] }",
          { cwd: nonGitCwd },
        ),
        fingerprintFor("{ label: 'fixed', place: 'worktree' }", { cwd: nonGitCwd }),
      ]);

      for (const variant of variants) {
        assert.notEqual(variant, baseline);
      }
      // keepSession was an input here. It is gone, so a step that sets it fails the script
      // before the runner reads a fingerprint.
      await assert.rejects(
        fingerprintFor("{ label: 'fixed', keepSession: true }", { cwd: nonGitCwd }),
        (error: unknown) => {
          assert.ok(error instanceof WorkflowError);
          assert.equal(error.code, WorkflowErrorCode.SCRIPT_VALIDATION_ERROR);
          assert.equal(error.message, "keepSession is gone. Make a session with session() and send() each turn on it.");
          return true;
        },
      );
    } finally {
      rmSync(nonGitCwd, { recursive: true, force: true });
    }
  });

  it("hashes the resolved explicit/default label", async () => {
    const trimmed = await fingerprintFor("{ label: '  fixed  ' }");
    const fixed = await fingerprintFor("{ label: 'fixed' }");
    const changed = await fingerprintFor("{ label: 'changed' }");
    let afterCheckpoint: string | undefined;
    await runWorkflow(
      `export const meta = { name: 'default-label', description: 'default label path' }
await ask('occupy index')
return await agent('same-prompt')`,
      {
        agent: reporting({
          async run(_prompt, options) {
            afterCheckpoint = options?.callInputsHash;
            return "ok";
          },
        }),
        confirm: async () => "yes",
        persistLogs: false,
      },
    );
    const firstDefault = await fingerprintFor("{}");

    assert.equal(trimmed, fixed, "labels are fingerprinted after engine trimming");
    assert.notEqual(changed, fixed);
    assert.notEqual(afterCheckpoint, firstDefault, "default labels include the resolved shared agent ordinal");
  });

  it("excludes run-level and per-call operational knobs from the fingerprint", async () => {
    const baseline = await fingerprintFor("{ label: 'fixed' }");
    const variants = await Promise.all([
      fingerprintFor("{ label: 'fixed' }", { agentRetries: 1 }),
      fingerprintFor("{ label: 'fixed', retries: 2 }", { agentRetries: 0 }),
      fingerprintFor("{ label: 'fixed' }", { concurrency: 1 }),
      fingerprintFor("{ label: 'fixed' }", { concurrency: 8 }),
    ]);

    for (const variant of variants) assert.equal(variant, baseline);
  });

  it("uses pre-resolution isolation inputs while exposing the actual worktree cwd", async () => {
    const repo = mkdtempSync(join(tmpdir(), "sous-inputs-git-"));
    const home = tempPlaces();
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
    const fingerprints: Array<string | undefined> = [];
    const resolvedCwds: string[] = [];
    const runner: AgentRunner = {
      async run<S extends TSchema | undefined = undefined>(
        _prompt: string,
        options?: StepRequest<S>,
      ): Promise<AgentResult<S>> {
        fingerprints.push(options?.callInputsHash);
        if (options?.cwd) resolvedCwds.push(options.cwd);
        return "ok" as AgentResult<S>;
      },
    };
    const script = `export const meta = { name: 'worktree-input', description: 'worktree input' }
return await agent('same-prompt', { label: 'fixed', place: 'worktree' })`;

    try {
      git("init", "-q");
      git("config", "user.email", "test@example.com");
      git("config", "user.name", "Test");
      writeFileSync(join(repo, "file.txt"), "base\n");
      git("add", ".");
      git("commit", "-q", "-m", "init");

      await runWorkflow(script, { runId: "worktree-a", cwd: repo, agent: reporting(runner), persistLogs: false, places: home.places("worktree-a") });
      await runWorkflow(script, { runId: "worktree-b", cwd: repo, agent: reporting(runner), persistLogs: false, places: home.places("worktree-b") });

      assert.equal(fingerprints[0], fingerprints[1]);
      assert.equal(resolvedCwds.length, 2);
      assert.notEqual(resolvedCwds[0], resolvedCwds[1]);
      assert.notEqual(resolvedCwds[0], repo);
      assert.notEqual(resolvedCwds[1], repo);
      assert.equal(resolvedCwds[0], join(home.home.worktrees, stepTree("worktree-a", "fixed", "same-prompt")));
      assert.equal(resolvedCwds[1], join(home.home.worktrees, stepTree("worktree-b", "fixed", "same-prompt")));
    } finally {
      rmSync(repo, { recursive: true, force: true });
      home.cleanup();
    }
  });

  it("omits the whole fingerprint when a vm-authored component is not strict JSON", async () => {
    const fingerprint = await fingerprintFor("{ label: 'fixed', mcpServers: [{ name: 'tools', command: 'tool-server', invalid: () => 2 }] }");
    assert.equal(fingerprint, undefined);
  });
});
