// The worker's side of the requests folder. A sandboxed step's sous command writes a request
// there, signed with its session's token, and the worker of its run runs the command and answers.
// The tests write each request by hand, in the format the module's header gives, so they check
// the files that cross between the two processes. runCli stands in for the sous the worker runs.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HomePaths } from "../../src/runs/home.js";
import { createRun } from "../../src/runs/launch.js";
import { listRecords } from "../../src/runs/records.js";
import { cliProcess, serveRequests, type CliResult, type RunCli } from "../../src/runs/requests.js";
import { runWorker } from "../../src/runs/worker.js";
import { PERSON, fakeRunner } from "../../src/testing.js";
import { quiet, setup } from "./fixture.js";

const RUN = "mwsvo56a-req001";

/** A token of run `runId`, as the worker opens one: the run id, a dot and a random part. */
const tokenOf = (runId = RUN) => `${runId}.${randomBytes(32).toString("hex")}`;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const hmac = (token: string, parts: unknown[]) => createHmac("sha256", token).update(JSON.stringify(parts)).digest("hex");

interface Body {
  argv: string[];
  cwd: string;
  stdin?: string;
  markers?: { CLAUDECODE?: string; CODEX_THREAD_ID?: string };
}

/** The request file of `id` for run `runId`, signed with `token`, written under another name and
 *  renamed as the cli writes it. `mac` replaces the signature. */
function writeRequest(paths: HomePaths, token: string, id: string, body: Body, options: { runId?: string; mac?: string } = {}): string {
  const mac = options.mac ?? hmac(token, [id, body.argv, body.cwd, body.stdin ?? null, body.markers?.CLAUDECODE ?? null, body.markers?.CODEX_THREAD_ID ?? null]);
  const file = join(paths.requests, `${options.runId ?? RUN}.${id}.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify({ ...body, hash: sha256(token), mac }), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  return file;
}

const answerFile = (paths: HomePaths, id: string, runId = RUN) => join(paths.requests, `${runId}.${id}.answer.json`);

interface Answer extends CliResult {
  mac: string;
}

/** The answer of `id` once the worker wrote it, or a failure after 5 seconds. */
async function answerOf(paths: HomePaths, id: string, runId = RUN): Promise<Answer> {
  const file = answerFile(paths, id, runId);
  for (let i = 0; i < 250 && !existsSync(file); i++) await new Promise((done) => setTimeout(done, 20));
  assert.ok(existsSync(file), `the worker answered no request ${id}`);
  return JSON.parse(readFileSync(file, "utf8")) as Answer;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A runCli that notes each call and gives `result`. */
function fakeCli(result: CliResult = { stdout: "out\n", stderr: "err\n", exit: 3 }): { runCli: RunCli; calls: Array<Parameters<RunCli>[0]> } {
  const calls: Array<Parameters<RunCli>[0]> = [];
  return {
    calls,
    runCli: async (call) => {
      calls.push(call);
      return result;
    },
  };
}

/** The refusal code a --json answer prints on stdout. */
const codeOf = (answer: Answer) => (JSON.parse(answer.stdout) as { error: { code: string } }).error.code;

describe("the worker's side of the requests folder", () => {
  it("a request signed with a token the worker opened runs the command and answers its output and exit code", async () => {
    const { paths, projectDir } = setup({});
    const token = tokenOf();
    const { runCli, calls } = fakeCli();
    const request = writeRequest(paths, token, "a1", { argv: ["tell", RUN, "hi"], cwd: projectDir, stdin: "piped text", markers: { CLAUDECODE: "1" } });
    const env = { PATH: "/bin", CODEX_THREAD_ID: "the worker's own", SOUS_SANDBOXED: "1", SOUS_RUN_ID: "old", SOUS_SESSION_TOKEN: "the worker's" };
    const served = serveRequests(paths, RUN, { tokens: new Map([[sha256(token), token]]), isStopping: () => false, runCli, env });
    try {
      const answer = await answerOf(paths, "a1");
      assert.deepEqual({ stdout: answer.stdout, stderr: answer.stderr, exit: answer.exit }, { stdout: "out\n", stderr: "err\n", exit: 3 });
      assert.deepEqual(calls, [{ argv: ["tell", RUN, "hi"], cwd: projectDir, stdin: "piped text", env: { PATH: "/bin", SOUS_SESSION_TOKEN: token, CLAUDECODE: "1" } }]);
      assert.equal(existsSync(request), false, "the worker took the request");
      assert.equal(statSync(answerFile(paths, "a1")).mode & 0o777, 0o600, "only the person reads the answer");
    } finally {
      served.close();
    }
  });

  it("a request with a token the worker did not open, or a bad HMAC, runs nothing and answers 66 outside_grant", async () => {
    const { paths, projectDir } = setup({});
    const opened = tokenOf();
    const { runCli, calls } = fakeCli();
    writeRequest(paths, tokenOf(), "stranger", { argv: ["stop", RUN, "--json"], cwd: projectDir });
    const forged = writeRequest(paths, opened, "forged", { argv: ["show", RUN, "--json"], cwd: projectDir });
    // The words change after the signature, as a step that read another's request would change them.
    const changed = JSON.parse(readFileSync(forged, "utf8")) as Body;
    writeFileSync(forged, JSON.stringify({ ...changed, argv: ["stop", RUN, "--json"] }));
    writeRequest(paths, opened, "nomac", { argv: ["stop", RUN, "--json"], cwd: projectDir }, { mac: "" });
    const served = serveRequests(paths, RUN, { tokens: new Map([[sha256(opened), opened]]), isStopping: () => false, runCli, env: {} });
    try {
      for (const id of ["stranger", "forged", "nomac"]) {
        const answer = await answerOf(paths, id);
        assert.equal(answer.exit, 66, id);
        assert.equal(codeOf(answer), "outside_grant", id);
      }
      assert.deepEqual(calls, [], "nothing ran");
    } finally {
      served.close();
    }
  });

  it("a refusal without --json prints its message and change on stderr, as the cli does", async () => {
    const { paths, projectDir } = setup({});
    const { runCli } = fakeCli();
    writeRequest(paths, tokenOf(), "plain", { argv: ["stop", RUN], cwd: projectDir });
    const served = serveRequests(paths, RUN, { tokens: new Map(), isStopping: () => false, runCli, env: {} });
    try {
      const answer = await answerOf(paths, "plain");
      assert.equal(answer.exit, 66);
      assert.equal(answer.stdout, "");
      assert.match(answer.stderr, /^.+\n {2}change: .+\n$/);
    } finally {
      served.close();
    }
  });

  it("a request to start a run while the run stops is refused with run_stopping, and no run record appears", async () => {
    const { paths, projectDir } = setup({});
    const token = tokenOf();
    const { runCli, calls } = fakeCli({ stdout: "told\n", stderr: "", exit: 0 });
    writeRequest(paths, token, "child", { argv: ["run", "deploy", "--json"], cwd: projectDir });
    writeRequest(paths, token, "tell", { argv: ["tell", RUN, "--step", "lead", "hi"], cwd: projectDir });
    const served = serveRequests(paths, RUN, { tokens: new Map([[sha256(token), token]]), isStopping: () => true, runCli, env: {} });
    try {
      const refused = await answerOf(paths, "child");
      assert.equal(refused.exit, 66);
      assert.equal(codeOf(refused), "run_stopping");
      // Any other command still runs while the run stops.
      assert.equal((await answerOf(paths, "tell")).exit, 0);
      assert.deepEqual(
        calls.map((call) => call.argv[0]),
        ["tell"],
      );
      assert.deepEqual(listRecords(paths), []);
    } finally {
      served.close();
    }
  });

  it("the worker takes each request once, and a replayed file after the take runs nothing", async () => {
    const { paths, projectDir } = setup({});
    const token = tokenOf();
    const { runCli, calls } = fakeCli();
    const file = writeRequest(paths, token, "once", { argv: ["tell", RUN, "hi"], cwd: projectDir });
    const sent = readFileSync(file, "utf8");
    const served = serveRequests(paths, RUN, { tokens: new Map([[sha256(token), token]]), isStopping: () => false, runCli, env: {}, pollMs: 20 });
    try {
      await answerOf(paths, "once");
      // Many polls go by.
      await sleep(200);
      assert.equal(calls.length, 1);
      // The cli removes the answer once it read it. A step that copied the request writes it again.
      rmSync(answerFile(paths, "once"));
      writeFileSync(file, sent);
      for (let i = 0; i < 250 && existsSync(file); i++) await sleep(20);
      assert.equal(existsSync(file), false, "the worker took the replayed file");
      await sleep(200);
      assert.equal(calls.length, 1, "the replay ran nothing");
      assert.equal(existsSync(answerFile(paths, "once")), false, "the replay got no answer");
    } finally {
      served.close();
    }
  });

  it("the answer carries an HMAC by the request's token over the id and the answer", async () => {
    const { paths, projectDir } = setup({});
    const token = tokenOf();
    const other = tokenOf();
    const { runCli } = fakeCli();
    writeRequest(paths, token, "signed", { argv: ["tell", RUN, "hi"], cwd: projectDir });
    const served = serveRequests(paths, RUN, { tokens: new Map([[sha256(other), other], [sha256(token), token]]), isStopping: () => false, runCli, env: {} });
    try {
      const answer = await answerOf(paths, "signed");
      assert.equal(answer.mac, hmac(token, ["signed", "out\n", "err\n", 3]));
    } finally {
      served.close();
    }
  });

  it("serves only its own run's requests, and stops taking requests once closed", async () => {
    const { paths, projectDir } = setup({});
    const token = tokenOf();
    const { runCli, calls } = fakeCli();
    const others = writeRequest(paths, token, "x1", { argv: ["tell", RUN, "hi"], cwd: projectDir }, { runId: "mwsvo56a-other1" });
    const served = serveRequests(paths, RUN, { tokens: new Map([[sha256(token), token]]), isStopping: () => false, runCli, env: {}, pollMs: 20 });
    writeRequest(paths, token, "before", { argv: ["tell", RUN, "hi"], cwd: projectDir });
    await answerOf(paths, "before");
    served.close();
    const late = writeRequest(paths, token, "after", { argv: ["tell", RUN, "hi"], cwd: projectDir });
    await sleep(200);
    assert.equal(calls.length, 1);
    assert.equal(existsSync(others), true, "another run's request stays");
    assert.equal(existsSync(late), true, "a closed worker takes nothing");
  });

  it("the worker's own sous runs with the request's words, folder, stdin and environment", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sous-requests-cli-"));
    try {
      const entry = join(dir, "cli.mjs");
      writeFileSync(
        entry,
        `let stdin = ""
process.stdin.on("data", (chunk) => (stdin += chunk))
process.stdin.on("end", () => {
  process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), stdin, token: process.env.SOUS_SESSION_TOKEN }))
  process.stderr.write("on stderr")
  process.exitCode = 7
})`,
      );
      const runCli = cliProcess(entry);
      const result = await runCli({ argv: ["tell", "r1", "hi there"], cwd: dir, stdin: "piped", env: { ...process.env, SOUS_SESSION_TOKEN: "t1" } });
      assert.equal(result.exit, 7);
      assert.equal(result.stderr, "on stderr");
      assert.deepEqual(JSON.parse(result.stdout), { argv: ["tell", "r1", "hi there"], cwd: realpathSync(dir), stdin: "piped", token: "t1" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const WORKFLOW = `export const meta = { name: 'tells', description: 'One step that hands a command to its worker', place: 'none' }
return await agent("Tell.", { label: "lead" })`;

describe("the worker serves its steps' requests", () => {
  it("a step's request, signed with the token the worker gave it, runs while the step runs, and a worker that starts clears its run's leftovers", async () => {
    const { paths, projectDir } = setup({ tells: WORKFLOW });
    const { runId } = createRun(paths, { who: PERSON, workflow: "tells", projectDir, inputs: {} });
    // What a worker that crashed left of this run, and a request of another run.
    const leftovers = [`${runId}.old.json`, `${runId}.old.answer.json`, `${runId}.old.json.123.tmp`, `${runId}.gone.json.taken`];
    for (const name of leftovers) writeFileSync(join(paths.requests, name), "{}");
    writeFileSync(join(paths.requests, "mwsvo56a-other1.keep.json"), "{}");
    const { runCli, calls } = fakeCli({ stdout: "told\n", stderr: "", exit: 0 });
    let seen: string[] = [];
    const { runner } = fakeRunner(async (call) => {
      seen = readdirSync(paths.requests).sort();
      const token = (call.options.env as Record<string, string>).SOUS_SESSION_TOKEN!;
      writeRequest(paths, token, "fromstep", { argv: ["tell", runId, "hi"], cwd: projectDir }, { runId });
      const answer = await answerOf(paths, "fromstep", runId);
      assert.equal(answer.mac, hmac(token, ["fromstep", answer.stdout, answer.stderr, answer.exit]));
      return answer.stdout;
    });
    const result = await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: quiet, runCli });
    assert.equal(result?.status, "completed", JSON.stringify(result));
    assert.deepEqual(seen, ["mwsvo56a-other1.keep.json"], "the run's leftovers went before its steps started");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.env.SOUS_SESSION_TOKEN?.startsWith(`${runId}.`), true);
  });

  it("a worker whose run stops refuses its step's request to start a run", async () => {
    const { paths, projectDir } = setup({ tells: WORKFLOW });
    const { runId } = createRun(paths, { who: PERSON, workflow: "tells", projectDir, inputs: {} });
    const { runCli, calls } = fakeCli();
    const lines: string[] = [];
    let refused: Answer | undefined;
    const { runner } = fakeRunner(async (call) => {
      const token = (call.options.env as Record<string, string>).SOUS_SESSION_TOKEN!;
      // `sous stop` sends the worker SIGTERM. This process is the worker.
      process.kill(process.pid, "SIGTERM");
      for (let i = 0; i < 250 && !lines.some((line) => line.endsWith(" stopping")); i++) await sleep(20);
      writeRequest(paths, token, "child", { argv: ["run", "deploy", "--json"], cwd: projectDir }, { runId });
      refused = await answerOf(paths, "child", runId);
      return "ok";
    });
    await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: (line) => lines.push(line), handleSignals: true, runCli });
    assert.equal(refused?.exit, 66);
    assert.equal(codeOf(refused!), "run_stopping");
    assert.deepEqual(calls, []);
  });
});
