// The per-session CLI token, checked in every command. A step's shell carries SOUS_SESSION_TOKEN.
// sous hashes it, reads the session's file in the run's records, and checks the command against
// the session's grant: its own run and the runs it started are in reach, any other run is refused
// with exit 66 and outside_grant, reading included. On its own run, a tell follows `say` and a stop
// follows `stop`, so by default neither reaches another session. A token with no file is refused
// the same way.
//
// Choices the design leaves open, made here: `sous list` from a step lists only the runs in its
// reach, and a question of another run is out of reach as its run is.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { closeSessionToken, plantState, readActions } from "@sous-run/engine/testing";
import { LEAD, RUN_A, RUN_B, record, refused, world } from "./helpers/step-world.js";
import { sous } from "./sous.js";

describe("the session token from inside a step", () => {
  it("refuses a token with no file with 66 and outside_grant, whatever the command", async () => {
    const { paths } = world();
    const env = { SOUS_SESSION_TOKEN: `${RUN_A}.${"0".repeat(64)}` };
    refused(await sous(paths, ["show", RUN_A, "--json"], { env }), "show with a token that has no file");
    refused(await sous(paths, ["list", "--json"], { env }), "list with a token that has no file");
  });

  it("refuses a token once its program closed", async () => {
    const { paths, token, env } = world();
    const alive = await sous(paths, ["show", RUN_A, "--json"], { env });
    assert.equal(alive.code, 0, alive.out);
    closeSessionToken(paths, token);
    refused(await sous(paths, ["show", RUN_A, "--json"], { env }), "show after the program closed");
  });

  it("reads the session's own run, and refuses another run by its id or a prefix of it, naming only what it may reach", async () => {
    const { paths, env } = world();
    const own = await sous(paths, ["show", RUN_A, "--json"], { env });
    assert.equal(own.code, 0, own.out);
    assert.equal((JSON.parse(own.out) as { runId?: string }).runId, RUN_A);
    const other = refused(await sous(paths, ["show", RUN_B, "--json"], { env }), "show of another run");
    assert.ok(other.message.includes(RUN_A), `the refusal names the session's own run: ${other.message}`);
    assert.equal(other.call, `sous show ${RUN_A} --json`);
    for (const argv of [
      ["show", RUN_B.slice(0, 6), "--json"],
      ["log", RUN_B, "--json"],
      ["step", RUN_B, "go", "--json"],
      ["inbox", RUN_B, "--json"],
    ]) {
      const got = await sous(paths, argv, { env });
      refused(got, `sous ${argv.join(" ")}`);
      if (argv[1] !== RUN_B) assert.ok(!got.out.includes(RUN_B), `a prefix never shows the other run's id:\n${got.out}`);
    }
  });

  it("reads a run whose record says this session started it, and refuses one another session started", async () => {
    const { paths, projectDir, env } = world();
    record(paths, projectDir, "mx1ccccc-child1", { startedByRun: RUN_A, startedBySession: LEAD });
    record(paths, projectDir, "mx1ddddd-child2", { startedByRun: RUN_A, startedBySession: { scope: RUN_A, key: "reviewer", label: "reviewer" } });
    const child = await sous(paths, ["show", "mx1ccccc-child1", "--json"], { env });
    assert.equal(child.code, 0, child.out);
    refused(await sous(paths, ["show", "mx1ddddd-child2", "--json"], { env }), "show of a run another session started");
  });

  it("lists only the runs in the session's reach", async () => {
    const { paths, projectDir, env } = world();
    record(paths, projectDir, "mx1ccccc-child1", { startedByRun: RUN_A, startedBySession: LEAD });
    const listed = await sous(paths, ["list", "--json"], { env });
    assert.equal(listed.code, 0, listed.out);
    assert.ok(listed.out.includes(RUN_A) && listed.out.includes("mx1ccccc-child1"), listed.out);
    assert.ok(!listed.out.includes(RUN_B), `the list leaves out a run out of reach:\n${listed.out}`);
  });

  it("refuses by default a tell to a step of its own run, and writes nothing", async () => {
    const { paths, env } = world();
    const at = new Date().toISOString();
    const agents = [{ id: 1, label: "impl", prompt: "Build it.", status: "done" as const, startedAt: at, endedAt: at }];
    plantState(paths, { runId: RUN_A, workflowName: "one", script: "return 1", status: "running", eventStreamId: "0123456789abcdef0123456789abcdef", eventSeq: 0, phases: [], agents, logs: [], startedAt: at, updatedAt: at }, "");
    const error = refused(await sous(paths, ["tell", RUN_A, "--step", "impl", "Change course.", "--json"], { env }), "a tell to another session of its own run");
    assert.ok(error.message.includes("impl"), error.message);
    assert.deepEqual(readActions(paths, { act: "tell" }), [], "the refused tell adds no line");
  });

  it("refuses a stop of its whole run and a stop of another session's step, and writes nothing", async () => {
    const { paths, env } = world();
    refused(await sous(paths, ["stop", RUN_A, "--json"], { env }), "a stop of its own run");
    refused(await sous(paths, ["stop", RUN_A, "--step", "impl", "--json"], { env }), "a stop of another session's step");
    refused(await sous(paths, ["stop", RUN_B, "--json"], { env }), "a stop of another run");
    assert.deepEqual(readActions(paths, { act: "stop" }), [], "the refused stops add no line");
  });

  it("refuses an answer to a question of another run", async () => {
    const { paths, env } = world();
    const id = `${RUN_B}--0`;
    writeFileSync(
      join(paths.inbox, `${id}.json`),
      JSON.stringify({ id, runId: RUN_B, scope: RUN_B, callIndex: 0, hash: "h0", workflow: "one", prompt: "Which color?", kind: "select", choices: ["red", "blue"], breakpoint: false, askedAt: new Date().toISOString() }),
    );
    refused(await sous(paths, ["answer", id, "red", "--json"], { env }), "an answer to another run's question");
    assert.deepEqual(readActions(paths, { act: "answer" }), [], "the refused answer adds no line");
  });
});
