// A Codex step with Step.sandbox runs under a permission profile that sous gives `codex app-server`
// as -c flags: SOUS_HOME read, and the step's folder, requests and the git common dir write. The
// thread then gets no sandbox and the turn no sandboxPolicy. read-only, and a step with no sandbox,
// run as before. Each case runs the adapter on the fake codex in test/fakes, which logs its argv
// and every JSON-RPC message it reads to FAKE_DEBUG.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import type { HarnessFailure, Step } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";

const ROOT = caseRoot("codex-permissions");

type Params = Record<string, unknown>;

/**
 * A fake codex case whose step folder is SOUS_HOME/worktrees/w, with a sandbox that keeps sous's
 * data out and lets the step write its folder, requests and a git common dir.
 */
function sandboxCase(rules: object[] = [{ answer: "Done." }]) {
  const c = fakeCase(ROOT, "codex", rules);
  const debug = join(c.dir, "debug.log");
  process.env.FAKE_DEBUG = debug;
  const home = join(c.dir, "sous-home");
  const cwd = join(home, "worktrees", "w");
  const requests = join(home, "requests");
  const git = join(c.dir, "repo", ".git");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(requests);
  const sandbox: NonNullable<Step["sandbox"]> = { denyWrite: [join(home, "runs"), join(home, "records"), join(home, "*.json")], allowWrite: [cwd, requests, git] };
  const logged = (kind: string) =>
    (existsSync(debug) ? readFileSync(debug, "utf8") : "").split("\n").flatMap((line) => {
      const match = new RegExp(`^codex (\\d+) ${kind} (.*)$`).exec(line);
      return match ? [{ pid: match[1]!, value: JSON.parse(match[2]!) as unknown }] : [];
    });
  const messages = () => logged("in").map(({ value }) => value as { method?: string; params?: Params });
  return {
    ...c,
    home,
    cwd,
    requests,
    git,
    sandbox,
    harness: createHarness("codex", c.options),
    step: (fields: Partial<Step> & { prompt: string }) => c.step({ cwd, ...fields }),
    /** The argv of each app-server the adapter started, in order. */
    argv: () => logged("argv").map(({ value }) => value as string[]),
    /** The params of each request with this method the fake read, in order. */
    params: (method: string) => messages().flatMap((message) => (message.method === method ? [message.params ?? {}] : [])),
  };
}

/** A TOML inline table of path entries, as Codex reads it from a -c flag. */
const table = (entries: [string, string][]) => `{${entries.map(([path, access]) => `"${path}"="${access}"`).join(",")}}`;

/** The filesystem entries every profile has: SOUS_HOME read, then the step's folder, requests and the git common dir write. */
const entries = (c: ReturnType<typeof sandboxCase>): [string, string][] => [
  [c.home, "read"],
  [c.cwd, "write"],
  [c.requests, "write"],
  [c.git, "write"],
];

const GRANULAR = { granular: { sandbox_approval: false, rules: true, skill_approval: true, request_permissions: false, mcp_elicitations: true } };

describe("a Codex step with a sandbox", () => {
  test("agent-full-access starts app-server with the sous profile: :root write, SOUS_HOME read, the step's folders and requests write, network on, policy never", async () => {
    const c = sandboxCase();
    const result = await c.harness.run(c.step({ prompt: "Fix the sign.", mode: "agent-full-access", sandbox: c.sandbox }));
    assert.equal(result.text, "Done.");
    assert.deepEqual(c.argv(), [
      [
        "app-server",
        "-c",
        'default_permissions="sous"',
        "-c",
        `permissions.sous.description="sous step, full access but sous's data"`,
        "-c",
        `permissions.sous.filesystem=${table([[":root", "write"], ...entries(c)])}`,
        "-c",
        'permissions.sous.network={"enabled"=true}',
      ],
    ]);
    const [thread] = c.params("thread/start");
    assert.equal(thread?.approvalPolicy, "never");
    assert.equal(thread?.approvalsReviewer, "user");
    const [turn] = c.params("turn/start");
    assert.equal(turn?.approvalPolicy, "never");
  });

  for (const [mode, reviewer] of [
    ["workspace-write", "user"],
    ["agent", "auto_review"],
  ] as const) {
    test(`${mode} extends :workspace with the granular policy, sandbox_approval and request_permissions off`, async () => {
      const c = sandboxCase();
      const result = await c.harness.run(c.step({ prompt: "Fix the sign.", mode, sandbox: c.sandbox }));
      assert.equal(result.text, "Done.");
      assert.deepEqual(c.argv(), [
        [
          "app-server",
          "-c",
          'default_permissions="sous"',
          "-c",
          `permissions.sous.description="sous step, workspace but sous's data"`,
          "-c",
          'permissions.sous.extends=":workspace"',
          "-c",
          `permissions.sous.filesystem=${table(entries(c))}`,
        ],
      ]);
      const [thread] = c.params("thread/start");
      assert.deepEqual(thread?.approvalPolicy, GRANULAR);
      assert.equal(thread?.approvalsReviewer, reviewer);
      const [turn] = c.params("turn/start");
      assert.deepEqual(turn?.approvalPolicy, GRANULAR);
      assert.equal(turn?.approvalsReviewer, reviewer);
    });
  }

  test("a step with no mode runs under agent's profile", async () => {
    const c = sandboxCase();
    await c.harness.run(c.step({ prompt: "Fix the sign.", sandbox: c.sandbox }));
    assert.ok(c.argv()[0]?.includes('permissions.sous.extends=":workspace"'), JSON.stringify(c.argv()));
    assert.deepEqual(c.params("thread/start")[0]?.approvalPolicy, GRANULAR);
  });

  test("thread/start carries no sandbox and turn/start no sandboxPolicy", async () => {
    for (const mode of ["agent-full-access", "workspace-write", "agent"]) {
      const c = sandboxCase();
      const first = await c.harness.run(c.step({ prompt: "Fix the sign.", mode, sandbox: c.sandbox }));
      await c.harness.run(c.step({ prompt: "Fix it again.", mode, sandbox: c.sandbox, resume: first.sessionId }));
      const threads = [...c.params("thread/start"), ...c.params("thread/resume")];
      const turns = c.params("turn/start");
      assert.equal(threads.length, 2, mode);
      assert.equal(turns.length, 2, mode);
      for (const thread of threads) assert.ok(!("sandbox" in thread), `${mode}: ${JSON.stringify(thread)}`);
      for (const turn of turns) assert.ok(!("sandboxPolicy" in turn), `${mode}: ${JSON.stringify(turn)}`);
    }
  });

  test("read-only stays as today: no -c flags, the read-only sandbox and policy", async () => {
    const c = sandboxCase();
    await c.harness.run(c.step({ prompt: "Read the code.", mode: "read-only", sandbox: c.sandbox }));
    assert.deepEqual(c.argv(), [["app-server"]]);
    const [thread] = c.params("thread/start");
    assert.equal(thread?.sandbox, "read-only");
    assert.equal(thread?.approvalPolicy, "on-request");
    const [turn] = c.params("turn/start");
    assert.deepEqual(turn?.sandboxPolicy, { type: "readOnly", networkAccess: false });
    assert.equal(turn?.approvalPolicy, "on-request");
  });

  test("a step without a list starts app-server with no -c flags", async () => {
    const sandboxes: Record<string, string> = { "read-only": "read-only", "workspace-write": "workspace-write", agent: "workspace-write", "agent-full-access": "danger-full-access" };
    for (const [mode, sandbox] of Object.entries(sandboxes)) {
      const c = sandboxCase();
      await c.harness.run(c.step({ prompt: "Fix the sign.", mode }));
      assert.deepEqual(c.argv(), [["app-server"]], mode);
      assert.equal(c.params("thread/start")[0]?.sandbox, sandbox, mode);
      assert.ok(c.params("turn/start")[0]?.sandboxPolicy, mode);
    }
  });

  test("a turn with another list does not run in a kept app-server", async () => {
    const c = sandboxCase();
    try {
      const first = await c.harness.run(c.step({ prompt: "Fix the sign.", mode: "workspace-write", sandbox: c.sandbox, hold: true }));
      const same = await c.harness.run(c.step({ prompt: "Fix it again.", mode: "workspace-write", sandbox: c.sandbox, resume: first.sessionId, hold: true }));
      assert.equal(c.argv().length, 1);
      const wider = { ...c.sandbox, allowWrite: [...c.sandbox.allowWrite, join(c.dir, "cache")] };
      await c.harness.run(c.step({ prompt: "Fix it once more.", mode: "workspace-write", sandbox: wider, resume: same.sessionId, hold: true }));
      assert.equal(c.argv().length, 2);
      assert.ok(c.argv()[1]?.some((arg) => arg.includes(`"${join(c.dir, "cache")}"="write"`)), JSON.stringify(c.argv()[1]));
    } finally {
      await c.harness.release();
    }
  });

  test("a kept-out entry that holds a path the step must write fails the turn before app-server starts, naming both", async () => {
    const c = sandboxCase();
    // The entry is the path itself, a folder above it, or a pattern that matches a folder above it.
    for (const entry of [c.cwd, c.home, join(c.home, "*")]) {
      const sandbox = { ...c.sandbox, denyWrite: [...c.sandbox.denyWrite, entry] };
      await assert.rejects(c.harness.run(c.step({ prompt: "Fix the sign.", mode: "workspace-write", sandbox })), (error: HarnessFailure) => {
        assert.deepEqual(error.failure, { kind: "failed", retry: false });
        assert.equal(error.message, `The kept-out entry ${entry} covers ${c.cwd}, which the step must write, so the step does not run.`);
        return true;
      });
    }
    assert.deepEqual(c.argv(), [], "no app-server started");
    assert.deepEqual(c.lines(), [], "no turn ran");
  });

  test("a step under a profile grants no extra rights Codex asks for", async () => {
    const c = sandboxCase([{ answer: "Done.", approval: { kind: "permissions", fileSystem: { write: ["/"] }, network: { enabled: true } } }]);
    await c.harness.run(c.step({ prompt: "Fix the sign.", mode: "workspace-write", sandbox: c.sandbox }));
    const [line] = c.lines() as unknown as { approval?: unknown }[];
    assert.deepEqual(line?.approval, { permissions: {}, scope: "turn" });
  });
});
