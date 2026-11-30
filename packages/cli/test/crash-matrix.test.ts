// ACCEPTANCE's crash matrix (QA layer 4), through sous on the fake programs in test/fakes. A lead
// starts helper A, tells A one more thing once A is done, starts helper B once A has checked, and
// reports done once B is done. Each test runs that workflow once with nobody cutting it off, and
// once with a worker process that dies at one point of the matrix, then goes on with `sous resume`.
// The resumed run's journal equals the uncut run's in the normal form of journalByTurn, which
// compares rows by session and turn, never by index.
//
// The cut worker is a process of its own (fixtures/crash-point.ts). It dies at a hook of the
// engine, or the test kills it by its pid while a stand-in holds a turn. The resumed worker runs in
// this process. Each test prints what it saw as a diagnostic line of JSON, which the proof script
// docs/features/engine-protocol/proof/last/crash-matrix.mjs reads.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { HomePaths } from "@sous-run/engine";
import { PERSON, type TurnCode, type TurnRow, createRun, inProcess, journalByTurn, readState } from "@sous-run/engine/testing";
import type { Machine } from "../src/commands/index.js";
import { processesUnder, sentTimes } from "./helpers/capstones.js";
import { heldHome, until } from "./helpers/held.js";
import { sous } from "./sous.js";

for (const name of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_EXECUTABLE", "CODEX_PATH", "FAKE_VERSION"]) delete process.env[name];

const FIXTURE = join(import.meta.dirname, "fixtures", "crash-point.ts");

/** The workflow, with the lead's prompt. */
const workflows = (prompt = "Start the helpers.") => ({
  team: `export const meta = { name: 'team', description: 'a lead and its helpers', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 2, model: 'haiku' } } })
return await lead.send(${JSON.stringify(prompt)})`,
});

/** A rule for the turns of the session or child with this label. */
const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });
const start = (name: string, prompt: string) => ({ tool: "start", args: { name, prompt } });
const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
const working = { tool: "report", args: { status: "working" } };
const TOLD = "One more thing.";

/**
 * The turns: lead #1 starts A, A #1 is done, lead #2 tells A one more thing, A #2 checks, lead #3
 * starts B, B #1 is done, lead #4 reports done. A #2 and lead #4 run a tool call, then hold until
 * their release file exists. Every run uses the same rules, and a run that holds neither turn
 * writes both files first.
 */
const RULES = [
  by("A", { match: TOLD, tool: "echo checking", hold: "release-A", calls: [done("A checked.")], answer: "A checked." }),
  by("A", { calls: [done("A done.")], answer: "A done." }),
  by("B", { calls: [done("B done.")], answer: "B done." }),
  by("lead", { match: "From B", tool: "echo working", hold: "release-lead", calls: [done("All done.")], answer: "All done." }),
  by("lead", { match: "A checked", calls: [start("B", "Do B."), working], answer: "Working." }),
  by("lead", { match: "From A", calls: [{ tool: "say", args: { to: ["A"], text: TOLD } }, working], answer: "Working." }),
  by("lead", { match: "Start the helpers|Continue the task", calls: [start("A", "Do A."), working], answer: "Working." }),
];
const RELEASES = ["release-A", "release-lead"];

interface Team {
  paths: HomePaths;
  dir: string;
  runId: string;
}

/** A home with the team's run, not started, and the release file of every hold but `held`. */
function team(held?: string, prompt?: string): Team {
  const { paths, projectDir, dir } = heldHome(workflows(prompt), RULES);
  for (const name of RELEASES) if (name !== held) writeFileSync(join(dir, name), "");
  const { runId } = createRun(paths, { who: PERSON, workflow: "team", projectDir, inputs: {} });
  return { paths, dir, runId };
}

type Journal = NonNullable<NonNullable<ReturnType<typeof readState>>["journal"]>;
const journalOf = (run: Team): Journal => readState(run.paths, run.runId)?.journal ?? [];
/** The run's journal in the normal form, with each reply in full or as whether it was accepted and its code. */
function turnsOf(run: Team): Record<string, TurnRow>;
function turnsOf(run: Team, replies: "codes"): Record<string, TurnRow<TurnCode>>;
function turnsOf(run: Team, replies?: "codes"): Record<string, TurnRow | TurnRow<TurnCode>> {
  return replies ? journalByTurn(journalOf(run), run.runId, { replies }) : journalByTurn(journalOf(run), run.runId);
}

/** Waits for the run's worker in this process to end, and checks that the run did all its work. */
async function ends(run: Team, workers: ReturnType<typeof inProcess>): Promise<void> {
  const ended = await workers.ended(run.runId);
  assert.equal(ended?.status, "completed", JSON.stringify(ended?.logs));
  assert.equal(ended?.result, "All done.");
}

/** The team's run with nobody cutting it off, in this process. */
async function uncut(prompt?: string): Promise<Team> {
  const run = team(undefined, prompt);
  const workers = inProcess({ handleSignals: true });
  workers.launch(run.paths, run.runId, "start");
  await ends(run, workers);
  return run;
}

/** The run's worker as a process of its own, which dies at `point` for `target`. */
function cutWorker(run: Team, point: string, target: string) {
  const worker = spawn(process.execPath, ["--import", "tsx", FIXTURE, run.paths.home, run.runId, point, target], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  worker.stdout.on("data", (chunk: Buffer) => (out += chunk.toString("utf8")));
  worker.stderr.on("data", (chunk: Buffer) => (err += chunk.toString("utf8")));
  const exited = once(worker, "exit").then(([code, signal]) => ({ code: code as number | null, signal: signal as string | null, out, err }));
  return { worker, exited };
}

/** Kills the worker and the stand-ins it started, by their pids, as a machine that loses power. */
async function kill(cut: ReturnType<typeof cutWorker>): Promise<void> {
  const standIns = processesUnder(cut.worker.pid!);
  cut.worker.kill("SIGKILL");
  assert.equal((await cut.exited).signal, "SIGKILL");
  for (const { pid } of standIns) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It ended with the worker.
    }
  }
}

/** The worker that died at its point: it printed where, and it died of SIGKILL. */
async function diedAt(cut: ReturnType<typeof cutWorker>, line: RegExp): Promise<string> {
  const { code, signal, out, err } = await cut.exited;
  assert.equal(signal, "SIGKILL", `the worker killed itself: code ${code}, stdout ${out}, stderr ${err}`);
  assert.match(out, line);
  return out.trim();
}

/** `sous resume`, with the resumed worker in this process, to the end of the run. */
async function resume(run: Team): Promise<void> {
  const workers = inProcess({ handleSignals: true });
  const resumed = await sous(run.paths, ["resume", run.runId], { launch: workers.launch });
  assert.equal(resumed.code, 0, resumed.out);
  await ends(run, workers);
}

interface LogLine {
  sessionId?: string;
  prompt?: string;
  outcome?: string;
  appendSystemPrompt?: string | null;
}

/** The stand-ins' finished turns of the session or child with this label. A turn the worker's
 *  death cut off logs none. */
function turnLines(dir: string, label: string): LogLine[] {
  const log = join(dir, "fake.log");
  const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as LogLine) : [];
  return lines.filter((line) => line.outcome !== undefined && new RegExp(`Task label: ${label}\\b`).test(line.appendSystemPrompt ?? ""));
}

/** Every prompt the stand-in's sessions of this label got, a turn cut off included, as each turn
 *  writes its prompt to the session's file when it starts. */
function promptsOf(dir: string, label: string): string[] {
  const ids = [...new Set(turnLines(dir, label).map((line) => line.sessionId ?? ""))];
  const sessions = join(dir, "claude-sessions");
  return ids.filter((id) => existsSync(join(sessions, id))).flatMap((id) => readFileSync(join(sessions, id), "utf8").split("\n").filter(Boolean).map((line) => (JSON.parse(line) as { text: string }).text));
}

/** Whether a stand-in's turn started with a prompt that holds `text`. */
function started(dir: string, text: string): boolean {
  const sessions = join(dir, "claude-sessions");
  if (!existsSync(sessions)) return false;
  return readdirSync(sessions).some((id) => readFileSync(join(sessions, id), "utf8").includes(JSON.stringify(text).slice(1, -1)));
}

/** The ids in the run's message store, one per message stored. */
function storedIds(run: Team): string[] {
  const file = join(run.paths.records, `${run.runId}.messages.jsonl`);
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => (JSON.parse(line) as { id: string }).id) : [];
}

/** What the test saw, for the proof script. */
const evidence = (t: TestContext, facts: Record<string, unknown>) => t.diagnostic(`crash-matrix ${JSON.stringify(facts)}`);

/**
 * A terminal whose openProgram is the person's program in the stepped-into session: it reports
 * done through sous's server with the program's token, runs `inside` while the person is still in
 * the session, then leaves.
 */
function terminal(inside: () => Promise<void>): Machine {
  const no = () => {
    throw new Error("the terminal machine does not do this");
  };
  return {
    readText: (file) => readFileSync(file, "utf8"),
    exists: (file) => existsSync(file),
    writeText: no,
    remove: no,
    guideDir: "",
    skillDir: "",
    sourcesDir: "",
    platform: process.platform,
    spawnDaemon: no,
    kill: no,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    version: "0.0.0",
    cliPath: "",
    latestVersion: no,
    run: no,
    isTerminal: true,
    ask: async () => "",
    open: no,
    untilStopped: no,
    onStop: () => () => {},
    async openProgram(program) {
      const config = readFileSync(program.args[program.args.indexOf("--mcp-config") + 1]!, "utf8");
      const url = (JSON.parse(config) as { mcpServers: Record<string, { url: string }> }).mcpServers.sous!.url;
      const response = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${program.env.SOUS_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "report", arguments: { status: "done", result: "All done." } } }),
      });
      const reply = (await response.json()) as { result?: { isError?: boolean } };
      assert.notEqual(reply.result?.isError, true, `sous took the person's report: ${JSON.stringify(reply)}`);
      await inside();
      return 0;
    },
    privateFolder() {
      const dir = mkdtempSync(join(tmpdir(), "sous-crash-matrix-join-"));
      return {
        write(name, text) {
          const file = join(dir, name);
          writeFileSync(file, text, { mode: 0o600 });
          return file;
        },
        remove: () => rmSync(dir, { recursive: true, force: true }),
      };
    },
    out: () => {},
    write: () => {},
    err: () => {},
  };
}

/** Steps into the lead's session once its last turn, which holds, has B's result as its prompt. */
async function stepIn(run: Team, inside: () => Promise<void>): Promise<void> {
  await until(async () => started(run.dir, "From B:"), "the lead's last turn");
  const joined = await sous(run.paths, ["join", run.runId, "lead", "--json"], { machine: terminal(inside) });
  assert.equal(joined.code, 0, joined.out);
}

describe("the crash matrix: a worker that dies, then sous resume", () => {
  it("the normal form tells two journals apart", { timeout: 120_000 }, async (t) => {
    const one = turnsOf(await uncut());
    const two = turnsOf(await uncut());
    const other = turnsOf(await uncut("Start the helpers, please."));
    evidence(t, { test: "control", uncutEqual: isDeepStrictEqual(one, two), changedEqual: isDeepStrictEqual(one, other), rows: Object.keys(one).length });
    assert.deepEqual(two, one, "two uncut runs have one normal form");
    assert.notDeepEqual(other, one, "a run with the lead's prompt changed has another");
    assert.notEqual(other["RUN lead #1"]?.hash, one["RUN lead #1"]?.hash);
  });

  it("killed before a report: the resumed journal equals the uncut run's, and the cut turn ran once more, from its start", { timeout: 120_000 }, async (t) => {
    const whole = turnsOf(await uncut());
    const run = team("release-A");
    const cut = cutWorker(run, "held", "-");
    // A's second turn has its prompt and holds after its tool call, before its report.
    await until(async () => started(run.dir, TOLD), "A's second turn");
    await kill(cut);
    assert.equal(turnLines(run.dir, "A").length, 1, "A's second turn never finished in the cut worker");
    writeFileSync(join(run.dir, "release-A"), "");
    await resume(run);

    const turns = turnsOf(run);
    const sent = promptsOf(run.dir, "A").filter((prompt) => prompt.includes(TOLD));
    evidence(t, { test: "before a report", equal: isDeepStrictEqual(turns, whole), sent: sent.length, finished: turnLines(run.dir, "A").filter((line) => line.prompt?.includes(TOLD)).length });
    assert.deepEqual(turns, whole);
    assert.deepEqual(sentTimes(promptsOf(run.dir, "A"), [TOLD]), { [TOLD]: 2 }, "the cut turn's prompt reached A's session twice");
    assert.equal(sent[1], sent[0], "the turn ran again from its start, with the same prompt");
    assert.equal(turnLines(run.dir, "A").filter((line) => line.prompt?.includes(TOLD)).length, 1, "and finished once");
  });

  it("killed after a report and before the journal write: equal journals, and the turn ran twice at the stand-in, its row once", { timeout: 120_000 }, async (t) => {
    const whole = turnsOf(await uncut());
    const run = team();
    const where = await diedAt(cutWorker(run, "journal", "lead:2"), /^CRASH journal lead 2\n$/);
    // The lead's second turn reported in the cut worker, which died before its row.
    const before = journalOf(run).filter((row) => row.call?.label === "lead");
    assert.equal(before.length, 1, "the cut worker journaled the lead's first turn alone");
    await resume(run);

    const turns = turnsOf(run);
    const ran = turnLines(run.dir, "lead").filter((line) => line.prompt?.includes('"A done."'));
    const rows = journalOf(run).filter((row) => row.call?.label === "lead" && (row.deliveries ?? []).some((one) => one.id === `child:${run.runId}:A:1:done`));
    evidence(t, { test: "journal write", crash: where, equal: isDeepStrictEqual(turns, whole), ranAtStandIn: ran.length, rows: rows.length });
    assert.deepEqual(turns, whole);
    assert.equal(ran.length, 2, "the stand-in ran the lead's second turn twice, to its report");
    assert.equal(rows.length, 1, "the journal holds its row once");
  });

  it("killed between a child's line and its launch: equal journals, the child launched once", { timeout: 120_000 }, async (t) => {
    const whole = await uncut();
    const run = team();
    const where = await diedAt(cutWorker(run, "child-line", "B"), /^CRASH child-line B 1\n$/);
    assert.deepEqual(turnLines(run.dir, "B"), [], "B never launched in the cut worker");
    await resume(run);

    // The lead's turn ran again, and its start got B back from the line, so the start's reply has
    // other words: the normal form compares each reply by whether it was accepted and its code.
    const turns = turnsOf(run, "codes");
    const again = turnsOf(run)["RUN lead #3"]?.toolCalls.find((call) => call.tool === "start");
    evidence(t, { test: "child line", crash: where, equal: isDeepStrictEqual(turns, turnsOf(whole, "codes")), launched: turnLines(run.dir, "B").length, reply: again?.reply.text });
    assert.deepEqual(turns, turnsOf(whole, "codes"));
    assert.match(String(again?.reply.text), /^B is your helper already/, "the start gave the child of the line back");
    assert.equal(turnLines(run.dir, "B").length, 1, "B launched once");
  });

  it("killed during a delivery: equal journals, and each message is delivered once", { timeout: 120_000 }, async (t) => {
    const wholeRun = await uncut();
    const run = team();
    const where = await diedAt(cutWorker(run, "delivery", "A:1"), /^CRASH delivery A 1 \S+\n$/);
    const cutIds = where.split(" ").slice(4);
    await resume(run);

    const turns = turnsOf(run);
    const stored = storedIds(run);
    const delivered = journalOf(run).flatMap((row) => (row.deliveries ?? []).map((one) => one.id));
    evidence(t, { test: "delivery", crash: where, equal: isDeepStrictEqual(turns, turnsOf(wholeRun)), stored: stored.length, delivered: delivered.length, cut: cutIds });
    assert.deepEqual(turns, turnsOf(wholeRun));
    assert.deepEqual(stored, [...new Set(stored)], "the store holds each message once");
    assert.deepEqual([...delivered].sort(), [...stored].sort(), "each stored message is in one row's deliveries");
    assert.equal(stored.length, storedIds(wholeRun).length, "as many messages as in the uncut run");
    for (const id of cutIds) assert.ok(delivered.includes(id), `the message ${id} the cut turn carried is delivered`);
  });

  it("killed during a join: equal journals, and the joined calls land on the person's own turn, after the one they stepped into", { timeout: 120_000 }, async (t) => {
    const wholeRun = team("release-lead");
    const workers = inProcess({ handleSignals: true });
    workers.launch(wholeRun.paths, wholeRun.runId, "start");
    await stepIn(wholeRun, async () => {});
    await ends(wholeRun, workers);
    const whole = turnsOf(wholeRun);

    const run = team("release-lead");
    const cut = cutWorker(run, "held", "-");
    // The person reports done in the session, and the worker dies while they are still in it. The
    // run's state has saved the report in joining, where it waits for the row of the person's own
    // turn, which is written when they leave.
    let savedAtKill: unknown;
    let resumed: Promise<void> | undefined;
    await stepIn(run, async () => {
      savedAtKill = readState(run.paths, run.runId)?.joining?.map(({ tool, args }) => ({ tool, args }));
      await kill(cut);
      // sous resume starts the worker again before the person leaves.
      const again = inProcess({ handleSignals: true });
      const printed = await sous(run.paths, ["resume", run.runId], { launch: again.launch });
      assert.equal(printed.code, 0, printed.out);
      resumed = ends(run, again);
    });
    await resumed;

    const turns = turnsOf(run);
    const rows = journalOf(run).filter((row) => (row.joined ?? []).length > 0);
    evidence(t, { test: "join", equal: isDeepStrictEqual(turns, whole), savedAtKill, joinedRows: rows.length, under: Object.keys(turns).filter((key) => turns[key]?.joined !== undefined) });
    assert.deepEqual(savedAtKill, [{ tool: "report", args: { status: "done", result: "All done." } }], "the run had saved the person's report when the worker died");
    assert.deepEqual(turns, whole);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.joined?.[0]?.turn, rows[0]?.index, "the joined call names the row it is in");
    assert.equal((turns["RUN lead #4"]?.result as { message?: unknown } | undefined)?.message, "The person stepped in.", "the turn the person stepped into stopped");
    assert.deepEqual(
      turns["RUN lead #5"]?.joined,
      [{ tool: "report", args: { status: "done", result: "All done." }, reply: { accepted: true, text: "sous took this report. The last report of a turn is the one that counts." } }],
      "the joined report is on the person's own turn, the row after the one they stepped into",
    );
  });
});
