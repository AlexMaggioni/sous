// What a command from a step may do, by run. On its own run a step reads, claims an item and
// answers, but a pause, resume, rerun or discard of the whole run is refused, since it acts on
// every session of it. A run it starts with `sous run` records its session, so it reaches that
// run at once, and its grant's `run` decides which workflows it may start. `sous status` and
// `sous inbox` show only the runs in reach, and the inbox no trigger request. The commands that
// change a schedule, a trigger, the daemon, the account or sous itself are refused, and their
// reads stay. sous serve is refused, since it starts a server that never returns to the step. A
// question id is read only among the runs in reach.

import assert from "node:assert/strict";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { listRecords, loadRecord, type HomePaths } from "@sous-run/engine";
import { fakeRunner, inProcess, openSessionToken, plantState, readActions } from "@sous-run/engine/testing";
import type { Machine } from "../src/commands/index.js";
import { LEAD, RUN_A, RUN_B, record, refused, world } from "./helpers/step-world.js";
import { sous } from "./sous.js";

const CHILD = "mx1ccccc-child1";

/** A machine that does nothing, so a command that goes past the check touches nothing real. It
 *  prints as sous does, and its registry says the latest sous is older than this one. */
function stillMachine(): Machine {
  const no = (): never => {
    throw new Error("the step test's machine does not do that");
  };
  return {
    readText: no,
    exists: no,
    writeText: no,
    remove: no,
    guideDir: "",
    skillDir: "",
    sourcesDir: "",
    platform: process.platform,
    spawnDaemon: no,
    kill: no,
    sleep: no,
    version: "9.0.0",
    cliPath: "/usr/local/lib/node_modules/@sous-run/cli/dist/cli.js",
    latestVersion: async () => "1.0.0",
    run: no,
    isTerminal: false,
    ask: no,
    open: no,
    untilStopped: no,
    onStop: no,
    openProgram: no,
    privateFolder: no,
    out: (line) => process.stdout.write(`${line}\n`),
    write: (text) => process.stdout.write(text),
    err: (line) => process.stderr.write(`${line}\n`),
  };
}

/** The error code a command's JSON reply gives, if any. */
const errorOf = (out: string): string | undefined => {
  try {
    return (JSON.parse(out) as { error?: { code?: string } }).error?.code;
  } catch {
    return undefined;
  }
};

/** A question of `runId`, written raw, with `extra` fields. */
function question(paths: HomePaths, runId: string, extra: Record<string, unknown> = {}): string {
  const id = `${runId}--0`;
  writeFileSync(
    join(paths.inbox, `${id}.json`),
    JSON.stringify({ id, runId, scope: runId, callIndex: 0, hash: "h0", workflow: "one", prompt: "Which color?", kind: "select", choices: ["red", "blue"], breakpoint: false, askedAt: new Date().toISOString(), ...extra }),
  );
  return id;
}

/** A run state of `runId` with `status`, planted. */
function state(paths: HomePaths, runId: string, status: "paused" | "completed"): void {
  const at = new Date().toISOString();
  plantState(paths, { runId, workflowName: "one", script: "return 1", status, eventStreamId: "0123456789abcdef0123456789abcdef", eventSeq: 0, phases: [], agents: [], logs: [], startedAt: at, updatedAt: at }, "");
}

/** The person approves the workflow one, as a step's start of it needs. */
async function approve(paths: HomePaths, projectDir: string): Promise<void> {
  const approved = await sous(paths, ["workflows", "approve", "one", "--project", projectDir, "--json"], { env: {} });
  assert.equal(approved.code, 0, approved.out);
}

describe("what a command from a step may do, by run", () => {
  it("refuses a pause, resume, rerun or discard of its own run, and changes nothing", async () => {
    const { paths, env } = world();
    state(paths, RUN_A, "paused");
    const workers = inProcess({ inner: fakeRunner(() => "ok").runner });
    for (const command of ["pause", "resume", "rerun", "discard"]) {
      const error = refused(await sous(paths, [command, RUN_A, "--json"], { env, launch: workers.launch }), `sous ${command} of its own run`);
      assert.equal(error.call, `sous show ${RUN_A} --json`, error.message);
    }
    assert.deepEqual(workers.launched, [], "no worker starts");
    assert.deepEqual(listRecords(paths).map((one) => one.runId).sort(), [RUN_A, RUN_B], "no run starts and none goes");
    for (const act of ["pause", "resume", "rerun", "discard"] as const) assert.deepEqual(readActions(paths, { act }), [], `no ${act} line`);
  });

  it("discards a run it started, as the person who started it", async () => {
    const { paths, projectDir, env } = world();
    record(paths, projectDir, CHILD, { startedByRun: RUN_A, startedBySession: LEAD });
    state(paths, CHILD, "completed");
    const got = await sous(paths, ["discard", CHILD, "--json"], { env });
    assert.notEqual(errorOf(got.out), "outside_grant", got.out);
  });

  it("shows in sous status only the runs in reach", async () => {
    const { paths, projectDir, env } = world();
    record(paths, projectDir, CHILD, { startedByRun: RUN_A, startedBySession: LEAD });
    const person = await sous(paths, ["status", "--all", "--json"], { env: {} });
    assert.ok(person.out.includes(RUN_B), `the person's status shows every run:\n${person.out}`);
    const step = await sous(paths, ["status", "--all", "--json"], { env });
    assert.equal(step.code, 0, step.out);
    assert.ok(step.out.includes(RUN_A) && step.out.includes(CHILD), step.out);
    assert.ok(!step.out.includes(RUN_B), `the step's status leaves out a run out of reach:\n${step.out}`);
    const line = await sous(paths, ["status", "--line", "--json"], { env });
    assert.equal(line.code, 0, line.out);
    // The line counts what the person's line counts on a home with only the runs in reach.
    rmSync(join(paths.records, `${RUN_B}.json`));
    const reachOnly = await sous(paths, ["status", "--line", "--json"], { env: {} });
    assert.equal((JSON.parse(line.out) as { line: string }).line, (JSON.parse(reachOnly.out) as { line: string }).line);
  });

  it("refuses the commands that change a schedule, a trigger, the daemon, the account or sous itself, and keeps their reads", async () => {
    const { paths, env } = world();
    const machine = stillMachine();
    for (const argv of [
      ["schedule", "add", "nightly", "one", "--cron", "0 9 * * 1-5"],
      ["schedule", "remove", "nightly"],
      ["schedule", "enable", "nightly"],
      ["schedule", "disable", "nightly"],
      ["trigger", "on", "one"],
      ["trigger", "off", "one"],
      ["trigger", "drop", "one"],
      ["trigger", "release", "one"],
      ["daemon", "start"],
      ["daemon", "stop"],
      ["daemon", "install"],
      ["daemon", "uninstall"],
      ["account", "use", "work"],
      ["account", "remove", "work"],
      ["update"],
    ]) {
      refused(await sous(paths, [...argv, "--json"], { env, machine }), `sous ${argv.join(" ")}`);
    }
    assert.equal(listRecords(paths).length, 2, "no run starts");
    for (const argv of [["schedule", "list"], ["trigger", "list"], ["trigger", "items"], ["daemon", "status"], ["daemon"], ["account", "list"], ["update", "--check"]]) {
      const got = await sous(paths, [...argv, "--json"], { env, machine });
      assert.equal(got.code, 0, `sous ${argv.join(" ")} reads:\n${got.out}`);
    }
    const claim = await sous(paths, ["item", "claim", "board/item/1", "--json"], { env, machine });
    assert.notEqual(errorOf(claim.out), "outside_grant", `a step claims an item of its own run:\n${claim.out}`);
  });

  it("refuses the install and removal of the sous skill and hook, and keeps the skill's reads", async () => {
    const { paths, env: step } = world();
    // The programs' folders are the test's own, so a command that goes past the check writes there.
    const programs = join(paths.home, "programs");
    const env = { ...step, HOME: programs, CLAUDE_CONFIG_DIR: join(programs, ".claude"), CODEX_HOME: join(programs, ".codex") };
    const machine = { ...stillMachine(), skillDir: join(paths.home, "skill") };
    mkdirSync(machine.skillDir, { recursive: true });
    for (const argv of [["skill", "install"], ["skill", "remove"], ["hook", "install"], ["hook", "remove"]]) {
      refused(await sous(paths, [...argv, "--json"], { env, machine }), `sous ${argv.join(" ")}`);
    }
    assert.equal(readActions(paths).length, 0, "nothing records a change of the machine");
    for (const argv of [["skill", "check"], ["skill", "path"]]) {
      const got = await sous(paths, [...argv, "--json"], { env, machine });
      assert.equal(got.code, 0, `sous ${argv.join(" ")} reads:\n${got.out}`);
    }
  });

  it("refuses sous serve, which never returns to the step, sandboxed or not, and sends no request", async () => {
    const { paths, env } = world();
    const machine = stillMachine();
    for (const shell of [env, { ...env, SOUS_SANDBOXED: "1" }]) {
      const error = refused(await sous(paths, ["serve", "--no-open", "--json"], { env: shell, machine, pickupMs: 200 }), "sous serve");
      assert.match(error.message, /server/, error.message);
    }
    assert.deepEqual(readdirSync(paths.requests), [], "no request reaches a worker");
  });

  it("reaches at once the run it starts with sous run, and the run it reruns from that one", async () => {
    const { paths, projectDir, env } = world();
    await approve(paths, projectDir);
    const workers = inProcess({ inner: fakeRunner(() => "done").runner });
    const started = await sous(paths, ["run", "one", "--json", "--project", projectDir], { env, launch: workers.launch });
    assert.equal(started.code, 0, started.out);
    const child = (JSON.parse(started.out) as { runId: string }).runId;
    await workers.ended(child);
    assert.deepEqual(loadRecord(paths, child)?.startedBySession, LEAD);
    const shown = await sous(paths, ["show", child, "--json"], { env });
    assert.equal(shown.code, 0, shown.out);
    const rerun = await sous(paths, ["rerun", child, "--json"], { env, launch: workers.launch });
    assert.equal(rerun.code, 0, rerun.out);
    const again = (JSON.parse(rerun.out) as { runId: string }).runId;
    await workers.ended(again);
    const shownAgain = await sous(paths, ["show", again, "--json"], { env });
    assert.equal(shownAgain.code, 0, shownAgain.out);
  });

  it("starts with sous run only the workflows its grant's run allows", async () => {
    for (const [run, allowed] of [
      [false, false],
      [["other"], false],
      [["one"], true],
    ] as const) {
      const { paths, projectDir } = world();
      await approve(paths, projectDir);
      const grant = { session: LEAD, children: [], say: [], stop: [], start: false as const, run: run === false ? (false as const) : [...run], runs: [] };
      const env = { SOUS_SESSION_TOKEN: openSessionToken(paths, RUN_A, LEAD, { grant }) };
      const workers = inProcess({ inner: fakeRunner(() => "done").runner });
      const got = await sous(paths, ["run", "one", "--json", "--project", projectDir], { env, launch: workers.launch });
      if (allowed) {
        assert.equal(got.code, 0, got.out);
        await workers.ended((JSON.parse(got.out) as { runId: string }).runId);
        continue;
      }
      const error = refused(got, `sous run one with run ${JSON.stringify(run)}`);
      assert.ok(error.message.includes("one"), error.message);
      assert.deepEqual(workers.launched, [], "no worker starts");
      assert.equal(listRecords(paths).length, 2, "no run record is written");
    }
  });

  it("reads a question id only among the runs in reach, so a refusal never names another run", async () => {
    const { paths, env } = world();
    question(paths, RUN_B);
    // Each word starts the other run's question id, and none holds that run's whole id.
    for (const word of ["mx1b", "mx1bbbbb", "mx1bbbbb-runb0"]) {
      for (const command of ["answer", "approve", "send-back"]) {
        const got = await sous(paths, [command, word, ...(command === "answer" ? ["red"] : []), "--json"], { env });
        const error = refused(got, `sous ${command} ${word}`);
        assert.ok(error.message.includes(word), `the refusal gives the word as typed: ${error.message}`);
        assert.ok(!got.out.includes(RUN_B), `the refusal never names the other run:\n${got.out}`);
      }
    }
    for (const act of ["answer", "approve", "send-back"] as const) assert.deepEqual(readActions(paths, { act }), [], `no ${act} line`);
  });

  it("answers a question of its own run by a prefix of its id", async () => {
    const { paths, env } = world();
    question(paths, RUN_B);
    // Its author lets an agent answer it, so a step answers it as today.
    const id = question(paths, RUN_A, { answeredBy: "anyone" });
    state(paths, RUN_A, "paused");
    const got = await sous(paths, ["answer", "mx1", "red", "--json"], { env });
    assert.notEqual(errorOf(got.out), "outside_grant", got.out);
    assert.ok(!got.out.includes(RUN_B), `the answer never names the other run:\n${got.out}`);
    assert.deepEqual(
      readActions(paths, { act: "answer" }).map((line) => line.runId),
      [RUN_A],
      `the answer went to ${id}:\n${got.out}`,
    );
  });

  it("shows in sous inbox only the questions of the runs in reach, and no trigger request", async () => {
    const { paths, projectDir, env } = world();
    const own = question(paths, RUN_A);
    question(paths, RUN_B);
    const requests = join(paths.home, "triggers", "requests");
    mkdirSync(requests, { recursive: true });
    const at = new Date().toISOString();
    const file = join(projectDir, ".sous", "workflows", "one.js");
    writeFileSync(
      join(requests, "one-0.json"),
      JSON.stringify({ trigger: "one-0", workflow: "one", file, projectDir, index: 0, onHash: "x", count: 1, starts: ["matched"], by: { by: "agent", through: { kind: "agent", program: "claude" } }, at, source: "board", watch: {}, limits: {} }),
    );
    const person = await sous(paths, ["inbox", "--json"], { env: {} });
    assert.ok(person.out.includes('"requests"'), `the person's inbox shows the request:\n${person.out}`);
    for (const argv of [["inbox", "--json"], ["inbox"]]) {
      const got = await sous(paths, argv, { env });
      assert.equal(got.code, 0, got.out);
      assert.ok(got.out.includes(own), got.out);
      assert.ok(!got.out.includes(RUN_B), `the inbox leaves out a run out of reach:\n${got.out}`);
      assert.ok(!got.out.includes("requests") && !got.out.includes("asks to turn on"), `the inbox shows no trigger request:\n${got.out}`);
    }
  });
});
