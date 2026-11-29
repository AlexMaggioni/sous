// `sous join` gets the endpoint: the program the person opens gets sous's server at an address of
// the run's endpoint, and its token only through the program's environment. With a worker, the
// token reaches the worker in the join request, and the worker serves the session. With no worker,
// the join process serves the session itself, and no step runs then.
//
// The runs go through the worker in this process, with a runner of the test's own, as in
// join.test.ts. The person's `sous join` stands in as this test's parent process.

import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { describe, it } from "node:test";
import { listQuestions } from "../../src/runs/inbox.js";
import { joinEndpoint, joinToken } from "../../src/runs/join-endpoint.js";
import { joinProgram } from "../../src/runs/join-program.js";
import { joinTarget, leaveSession } from "../../src/runs/join.js";
import { createRun } from "../../src/runs/launch.js";
import { readActivity, requestJoin, takeJoins } from "../../src/runs/records.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile, joinRequestFile } from "../../src/runs/store.js";
import { systemWords, WORDS } from "../../src/protocol/words.js";
import { PERSON } from "../../src/testing.js";
import { waitUntil } from "../helpers/async.js";
import { ADDRESS, call, inSession, JOINER, listed, ONE_TURN, rpc, sessionRunner, start, targetOf } from "../helpers/joined.js";
import { setup } from "./fixture.js";

describe("sous join and the endpoint", () => {
  it("writes the join request for the person alone", () => {
    const { paths, projectDir } = setup({ one: ONE_TURN });
    const record = createRun(paths, { who: PERSON, workflow: "one", projectDir, inputs: {} });
    const file = joinRequestFile(paths, record.runId);
    // A file an older sous left readable by others becomes the person's alone before the token goes in.
    writeFileSync(file, "");
    chmodSync(file, 0o644);
    requestJoin(paths, record.runId, { sessionId: "s-impl", pid: JOINER, token: "tok-1" });
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(takeJoins(paths, record.runId), [{ sessionId: "s-impl", pid: JOINER, token: "tok-1" }]);
  });

  it("hands the token to the worker, which serves the joined session at the address the hold names, and a report from it lands on the turn stepped into", async () => {
    const { paths, projectDir } = setup({ one: ONE_TURN });
    const { runId, worker } = start(paths, projectDir, sessionRunner());
    const target = await targetOf(paths, runId);
    const token = joinToken();
    assert.match(token, /^\S{32,}$/);
    await inSession(paths, target, token, worker, async () => {
      assert.equal(existsSync(joinRequestFile(paths, runId)), false, "the worker removed the request that held the token");
      const file = holdFile(paths, runId, "s-impl");
      const holder = readHolder(file);
      assert.match(holder?.url ?? "", ADDRESS, "the hold names the address the worker serves the session on");
      assert.ok(!readFileSync(file, "utf8").includes(token), "the hold holds no token");

      const served = await joinEndpoint(paths, target, token, { pid: JOINER });
      try {
        assert.deepEqual([served.protocol.url, served.protocol.token], [holder!.url, token]);
        assert.equal(served.protocol.instructions, systemWords([]), "the system words name the one tool the session lists");
        assert.deepEqual(await listed(served.protocol.url, token), ["report"]);
        assert.equal((await rpc(served.protocol.url, "wrong-token", "tools/list")).status, 404, "only the session's token reaches it");

        const reply = await call(served.protocol.url, token, "report", { status: "done", result: "Built by hand." }, { "claudecode/toolUseId": "toolu_joined" });
        assert.deepEqual(reply, { text: WORDS.reported, isError: false });
        const lines = readActivity(paths, runId).filter((line) => line.tool === "mcp__sous__report");
        assert.deepEqual(
          lines.map((line) => [line.scope, line.callIndex, line.label, line.kind]),
          [
            [target.scope, target.callIndex, "impl", "tool"],
            [target.scope, target.callIndex, "impl", "tool-result"],
          ],
          "the call and its reply are on the turn the person stepped into",
        );
        assert.deepEqual(JSON.parse(lines[0]!.text), { status: "done", result: "Built by hand." });
        assert.equal(lines[1]!.text, WORDS.reported);
      } finally {
        await served.close();
      }
    });
  });

  it("closes the joined session once the person left, so its token takes no more calls", async () => {
    const { paths, projectDir } = setup({ one: ONE_TURN });
    // The step asks, so the run waits for the person and its worker stays up after they leave.
    const { runId, worker } = start(paths, projectDir, sessionRunner({ status: "question", result: null, message: "Which API?" }));
    await waitUntil(() => listQuestions(paths, runId).length > 0, "the step never asked");
    const target = joinTarget(paths, runId, "impl");
    const token = joinToken();
    await inSession(paths, target, token, worker, async () => {
      const served = await joinEndpoint(paths, target, token, { pid: JOINER });
      const url = served.protocol.url;
      await served.close();
      assert.deepEqual(await listed(url, token), ["report"], "the worker's session outlives the join process's handle until the person leaves");
      // The person leaves without answering, as when the program never opened, so the step still
      // waits and its worker still serves. inSession's leave answers the question.
      leaveSession(paths, target, PERSON, { pid: JOINER, answer: false });
      const after = await rpc(url, token, "tools/call", { name: "report", arguments: { status: "done" } });
      assert.ok(after.status === 404 || after.body.error !== undefined, `a call after the person left was taken: ${JSON.stringify(after)}`);
      assert.equal((await rpc(url, token, "tools/list")).status, 404, "the token is dead");
    });
  });

  it("with no worker, serves the session from the join process: report answers that no step runs, and say and start get no_step", async () => {
    const { paths, projectDir } = setup({ one: ONE_TURN });
    const { runId, worker } = start(paths, projectDir, sessionRunner("done"));
    await worker;
    const target = joinTarget(paths, runId, "impl");
    const token = joinToken();
    let url = "";
    await inSession(paths, target, token, undefined, async () => {
      assert.equal(readHolder(holdFile(paths, runId, "s-impl"))?.url, undefined, "no worker named an address");
      const served = await joinEndpoint(paths, target, token, { pid: JOINER });
      try {
        url = served.protocol.url;
        assert.match(url, ADDRESS);
        assert.equal(served.protocol.token, token);
        assert.match(served.protocol.instructions, /mcp__sous__report, mcp__sous__say and mcp__sous__start/);
        assert.deepEqual(await listed(url, token), ["report", "say", "start"]);
        assert.deepEqual(await call(url, token, "report", { status: "done", result: "x" }), { text: WORDS.noStepReport, isError: false });
        assert.deepEqual(await call(url, token, "say", { to: ["docs"], text: "hello" }), { text: WORDS.refusals.no_step, isError: true });
        assert.deepEqual(await call(url, token, "start", { name: "helper", prompt: "Help." }), { text: WORDS.refusals.no_step, isError: true });
      } finally {
        await served.close();
      }
    });
    await assert.rejects(rpc(url, token, "tools/list"), "the join process's endpoint closed with the session");
  });

  it("gives the program sous's server at the session's address, with the token in its environment alone", async () => {
    const { paths, projectDir } = setup({ one: ONE_TURN }, { claudePath: process.execPath });
    const { runId, worker } = start(paths, projectDir, sessionRunner("done"));
    await worker;
    const target = joinTarget(paths, runId, "impl");
    const written: Record<string, string> = {};
    const write = (name: string, text: string) => ((written[name] = text), `/private/${name}`);
    const protocol = { url: "http://127.0.0.1:50000/mcp/0123456789abcdef0123456789abcdef", token: "tok-joined-1", instructions: "sous's lines." };
    const program = joinProgram(paths, target, write, { HOME: "/home/person" }, protocol);
    assert.equal(program.env.SOUS_TOKEN, "tok-joined-1");
    assert.equal(program.env.HOME, "/home/person", "the person's environment stays");
    assert.ok(!program.args.some((arg) => arg.includes("tok-joined-1")), "no token on the command line");
    assert.deepEqual(JSON.parse(written["mcp.json"] ?? "{}").mcpServers?.sous?.url, protocol.url);
    // The step's session has its own system text, the task label, and sous's lines follow it.
    const system = program.args[program.args.indexOf("--append-system-prompt") + 1] ?? "";
    assert.ok(system.endsWith("\n\nsous's lines."), `sous's lines go in the system prompt: ${JSON.stringify(program.args)}`);
  });
});
