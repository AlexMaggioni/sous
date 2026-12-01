// A sandboxed step's sous commands. Under SOUS_SANDBOXED=1 the step's program may not write sous's
// home, so each command that writes goes to the run's worker through the requests folder, and the
// worker runs it and answers what it printed. A read runs in the step's shell and writes nothing:
// no traced call, no write probe, no request (DESIGN.md "Requests").
//
// The home's folders sous writes are made read-only around each command a step sends, as the
// sandbox makes them (helpers/sandboxed.ts). The run's worker runs in this process and runs each
// command as a process of its own on the built cli. Its step runs on the fake Claude Code in
// test/fakes, through a script that notes each program's SOUS_SESSION_TOKEN, so the test calls
// sous as the step's shell does. The child run's step runs on the fake Codex, which reads a
// message during its tool call, so a tell to it is delivered at once.
//
// Choices made here:
// - MainOptions gains pickupMs, how long a sandboxed step's sous waits for its worker to take a
//   request before it checks that the worker lives. Default 10000.
// - A request that no worker took is removed with the no_worker refusal, so a worker that starts
//   later does not run a command whose caller gave up.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { callerOf, loadRecord, type HomePaths } from "@sous-run/engine";
import { bootId, cliProcess, inProcess, plantState, processAlive, testHome } from "@sous-run/engine/testing";
import { cliFile } from "../src/cli.js";
import { fromStep, reopen, sandboxed } from "./helpers/sandboxed.js";
import { RUN_A, RUN_B, record, refused, world } from "./helpers/step-world.js";
import { sous, waitFor } from "./sous.js";

const FAKES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fakes");
for (const name of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "SOUS_SANDBOXED", "SOUS_TRACE_CALLS", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_EXECUTABLE"]) delete process.env[name];

const workflow = (name: string, body: string) => `export const meta = { name: '${name}', description: '${name}', place: 'none' }\n${body}`;
const WORKFLOWS = {
  parent: workflow("parent", "return await agent('Lead the work.', { label: 'lead', model: 'claude/haiku' })"),
  child: workflow("child", "return await agent('Work on it.', { label: 'worker', model: 'codex/gpt-fake' })"),
};
/** Each step runs one tool call and stays in it until the test writes its gate file. */
const RULES = [
  { match: "Lead", tool: "echo leading", hold: "lead-go", answer: "Done." },
  { match: "Work", tool: "echo working", hold: "work-go", answer: "Done." },
];
const MESSAGE = "Use the v2 API.";

/** The names that appear in the requests folder while `act` runs, and what it gives. */
async function watchingRequests<T>(paths: HomePaths, act: () => Promise<T>): Promise<{ result: T; seen: string[] }> {
  const seen: string[] = [];
  const watcher = watch(paths.requests, (_event, name) => {
    if (name) seen.push(String(name));
  });
  try {
    const result = await act();
    return { result, seen: [...new Set([...seen, ...readdirSync(paths.requests)])] };
  } finally {
    watcher.close();
  }
}

/** Every file under the home with its size and change time, to compare before and after. */
function snapshot(dir: string, into: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) snapshot(path, into);
    else into.push(`${path} ${stat.size} ${stat.mtimeMs}`);
  }
  return into;
}

/** The JSON sous printed. */
function json(printed: { code: number; out: string }): Record<string, any> {
  let parsed: unknown;
  assert.doesNotThrow(() => (parsed = JSON.parse(printed.out)), `sous printed no JSON object (exit ${printed.code}):\n${printed.out}`);
  return parsed as Record<string, any>;
}

interface LogLine {
  steer?: { id: string | null; text: string };
}

/**
 * A run of the workflow parent on a worker in this process, its step "lead" held in its tool call,
 * and the token of that step's program. `served` lists the words of each command the worker ran
 * for a request.
 */
async function parentRun() {
  const dir = mkdtempSync(join(tmpdir(), "sous-requests-"));
  process.env.FAKE_LOG = join(dir, "fake.log");
  process.env.FAKE_RULES = join(dir, "rules.json");
  writeFileSync(process.env.FAKE_RULES, JSON.stringify(RULES));
  const tokens = join(dir, "tokens");
  mkdirSync(tokens);
  const claude = join(dir, "claude");
  writeFileSync(claude, `#!/bin/sh\nprintenv SOUS_SESSION_TOKEN > "${tokens}/$$"\nexec "${process.execPath}" "${join(FAKES, "claude")}" "$@"\n`, { mode: 0o755 });
  const { paths, projectDir } = testHome(WORKFLOWS, { claudePath: claude, codexPath: join(FAKES, "codex") });
  const approved = await sous(paths, ["workflows", "approve", "child", "--project", projectDir, "--json"], { env: {} });
  assert.equal(approved.code, 0, approved.out);
  const served: string[][] = [];
  const cli = cliProcess(cliFile());
  // The worker answers the SIGUSR2 a tell to its own run sends, as a worker process does.
  const workers = inProcess({
    handleSignals: true,
    runCli: (call) => {
      served.push(call.argv);
      reopen(paths);
      return cli({ ...call, env: { ...call.env, SOUS_HOME: paths.home } });
    },
  });
  const started = await sous(paths, ["run", "parent", "--json", "--project", projectDir], { env: {}, launch: workers.launch });
  assert.equal(started.code, 0, started.out);
  const runId = json(started).runId as string;
  let token = "";
  const leadToken = () => {
    for (const name of readdirSync(tokens)) {
      const text = readFileSync(join(tokens, name), "utf8").trim();
      try {
        const caller = text ? callerOf(paths, text) : undefined;
        if (caller?.runId === runId && caller.session.label === "lead") token = text;
      } catch {
        // A token whose program closed names no caller.
      }
    }
    return token !== "";
  };
  await waitFor(leadToken, "the lead step's program to start");
  await inTool(paths, runId, "lead");
  const gate = (name: string) => writeFileSync(join(dir, name), "");
  const steered = (text: string) => (existsSync(process.env.FAKE_LOG!) ? readFileSync(process.env.FAKE_LOG!, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as LogLine) : []).filter((line) => line.steer?.text === text);
  return { paths, projectDir, runId, token, served, workers, gate, steered };
}

type Parent = Awaited<ReturnType<typeof parentRun>>;

/** The step's call runs and is inside its tool call. */
async function inTool(paths: HomePaths, runId: string, step: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    const printed = await sous(paths, ["step", runId, step, "--json"], { env: {} });
    const shown = printed.code === 0 ? (JSON.parse(printed.out) as { status?: string; activity?: Array<{ kind: string }> }) : undefined;
    if (shown?.status === "running" && (shown.activity ?? []).some((line) => line.kind === "tool")) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting for ${step} of ${runId} to run its tool call`);
}

/** The worker of `runId` ended: it clears its pid last. */
const ended = (paths: HomePaths, runId: string) => {
  const found = loadRecord(paths, runId);
  return found !== undefined && !processAlive(found.pid, found.boot);
};

/** The lead step starts the child run through its worker, and the child's step runs its tool call. */
async function childRun(parent: Parent): Promise<string> {
  const argv = ["run", "child", "--json", "--project", parent.projectDir];
  const started = await fromStep(parent.paths, argv, sandboxed(parent.token));
  assert.equal(started.code, 0, started.out);
  assert.deepEqual(parent.served, [argv], "the worker ran the step's sous run");
  const child = json(started).runId as string;
  assert.ok(loadRecord(parent.paths, child), `the child run ${child} has a record`);
  await inTool(parent.paths, child, "worker");
  return child;
}

/** Let the held steps go, and wait for the parent's worker and the child's to end. A child worker
 *  that does not end is stopped by its pid. */
async function finish(parent: Parent, child?: string): Promise<void> {
  reopen(parent.paths);
  parent.gate("lead-go");
  parent.gate("work-go");
  await parent.workers.ended(parent.runId);
  if (!child) return;
  try {
    await waitFor(() => ended(parent.paths, child), "the child run's worker to end");
  } finally {
    const pid = loadRecord(parent.paths, child)?.pid;
    if (pid && processAlive(pid)) process.kill(pid, "SIGTERM");
  }
}

/** No request or answer is left in the folder, and no call was traced. */
function leftNothing(paths: HomePaths): void {
  assert.deepEqual(readdirSync(paths.requests), [], "the requests folder is empty");
  assert.ok(!existsSync(paths.calls), "the step's sous traced no call into the home");
}

describe("a sandboxed step's sous commands", () => {
  it("sends sous tell through the worker, which reaches the step, and writes only into requests", async () => {
    const parent = await parentRun();
    let child: string | undefined;
    try {
      child = await childRun(parent);
      const argv = ["tell", child, "--step", "worker", MESSAGE, "--json"];
      const told = await fromStep(parent.paths, argv, sandboxed(parent.token));
      assert.equal(told.code, 0, told.out);
      assert.equal(json(told).told, true, told.out);
      assert.equal(json(told).delivery, "delivered", told.out);
      assert.deepEqual(parent.served.at(-1), argv, "the worker ran the step's sous tell");
      assert.ok(parent.steered(MESSAGE).length > 0, "the child's step read the message");
      leftNothing(parent.paths);
    } finally {
      await finish(parent, child);
    }
  });

  it("sends a step's sous tell to its own step through the worker, which takes it", async () => {
    const parent = await parentRun();
    try {
      const argv = ["tell", parent.runId, "--step", "lead", MESSAGE, "--json"];
      const told = await fromStep(parent.paths, argv, sandboxed(parent.token));
      assert.equal(told.code, 0, told.out);
      assert.equal(json(told).told, true, told.out);
      assert.deepEqual(parent.served.at(-1), argv, "the worker ran the step's sous tell");
      leftNothing(parent.paths);
    } finally {
      await finish(parent);
    }
  });

  it("prints the child's id for sous run --json, and the child records the parent run and session", async () => {
    const parent = await parentRun();
    let child: string | undefined;
    try {
      child = await childRun(parent);
      const found = loadRecord(parent.paths, child);
      assert.equal(found?.startedByRun, parent.runId, JSON.stringify(found));
      assert.equal(found?.startedBySession?.scope, parent.runId, JSON.stringify(found));
      assert.equal(found?.startedBySession?.label, "lead", JSON.stringify(found));
      leftNothing(parent.paths);
    } finally {
      await finish(parent, child);
    }
  });

  it("stops a step with sous stop --step through the worker", async () => {
    const parent = await parentRun();
    let child: string | undefined;
    try {
      child = await childRun(parent);
      const argv = ["stop", child, "--step", "worker", "--json"];
      const stopped = await fromStep(parent.paths, argv, sandboxed(parent.token));
      assert.equal(stopped.code, 0, stopped.out);
      assert.deepEqual(parent.served.at(-1), argv, "the worker ran the step's sous stop");
      const running = child;
      await waitFor(() => ended(parent.paths, running), "the child run to end once its one step stopped");
      leftNothing(parent.paths);
    } finally {
      await finish(parent, child);
    }
  });

  it("refuses sous tell and sous show of another run with outside_grant, and sends no request", async () => {
    const { paths, projectDir, token } = world();
    record(paths, projectDir, RUN_A, { pid: process.pid, boot: bootId() });
    for (const argv of [
      ["tell", RUN_B, "--step", "go", "stop what you do", "--json"],
      ["show", RUN_B, "--json"],
    ]) {
      const { result, seen } = await watchingRequests(paths, () => fromStep(paths, argv, sandboxed(token), { pickupMs: 200 }));
      refused(result, `sous ${argv[0]} of run B`);
      assert.deepEqual(seen, [], `sous ${argv[0]} of run B wrote no request`);
    }
  });

  it("refuses with no_worker when no worker takes the request", async () => {
    const { paths, token } = world();
    const got = await fromStep(paths, ["item", "claim", "board/item/1", "--json"], sandboxed(token), { pickupMs: 200 });
    assert.equal(got.code, 66, got.out);
    const { error } = json(got);
    assert.equal(error?.code, "no_worker", got.out);
    assert.ok(typeof error.change === "string" && error.change.length > 0, got.out);
    assert.deepEqual(readdirSync(paths.requests), [], "the request no worker took is gone");
  });

  it("runs sous show in the step's shell, writes nothing and sends no request", async () => {
    const { paths, projectDir, token } = world();
    record(paths, projectDir, RUN_A, { pid: process.pid, boot: bootId() });
    const at = new Date().toISOString();
    plantState(paths, { runId: RUN_A, workflowName: "one", script: "return 1", status: "completed", eventStreamId: "0123456789abcdef0123456789abcdef", eventSeq: 0, phases: [], agents: [], logs: [], startedAt: at, updatedAt: at }, "");
    const before = snapshot(paths.home);
    const { result, seen } = await watchingRequests(paths, () => sous(paths, ["show", RUN_A, "--json"], { env: sandboxed(token), pickupMs: 200 }));
    assert.equal(result.code, 0, result.out);
    assert.equal(json(result).runId, RUN_A, result.out);
    assert.deepEqual(seen, [], "sous show sent no request");
    assert.deepEqual(snapshot(paths.home), before, "sous show wrote nothing in the home");
  });

  it("takes an answer whose signature does not hold for a refusal", async () => {
    const { paths, projectDir, token } = world();
    record(paths, projectDir, RUN_A, { pid: process.pid, boot: bootId() });
    // The test plays a worker that takes the request and answers with a signature of its own.
    let answered = false;
    const forger = setInterval(() => {
      for (const name of readdirSync(paths.requests)) {
        const id = /^(.+)\.([^.]+)\.json$/.exec(name);
        if (!id || name.endsWith(".answer.json") || answered) continue;
        answered = true;
        rmSync(join(paths.requests, name));
        writeFileSync(join(paths.requests, `${id[1]}.${id[2]}.answer.json`), JSON.stringify({ stdout: '{"forged": true}\n', stderr: "", exit: 0, mac: "0".repeat(64) }));
      }
    }, 10);
    try {
      const got = await fromStep(paths, ["item", "claim", "board/item/1", "--json"], sandboxed(token), { pickupMs: 200 });
      assert.ok(answered, "the step's sous sent a request");
      refused(got, "a forged answer");
      assert.ok(!got.out.includes("forged"), `the forged answer's output is not printed:\n${got.out}`);
      assert.deepEqual(readdirSync(paths.requests), [], "the answer is removed once read");
    } finally {
      clearInterval(forger);
    }
  });
});
