// The worker gives each session's program a SOUS_SESSION_TOKEN in place of SOUS_RUN_ID, and each
// script step's command one too, with the default grant. The token's file exists while the
// program or the command runs, and goes when it closes. A worker that starts removes the token
// files a crash left.

import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { HomePaths } from "../../src/runs/home.js";
import { callerOf, openSessionToken, savedGrant } from "../../src/runs/session-tokens.js";
import type { AgentSessionRef } from "../../src/workflow-result.js";
import { workflowHash } from "../../src/runs/approvals.js";
import { joinTarget } from "../../src/runs/join.js";
import { updateRecord } from "../../src/runs/records.js";
import { createRun } from "../../src/runs/launch.js";
import { withSessionTokens } from "../../src/runs/step-tokens.js";
import { runWorker } from "../../src/runs/worker.js";
import type { Steps } from "../../src/steps/steps.js";
import { PERSON, fakeRunner } from "../../src/testing.js";
import { deadPid } from "../helpers/process.js";
import { quiet, setup } from "./fixture.js";

const WORKFLOW = `export const meta = { name: 'two', description: 'Two sessions and a code step', place: 'none' }
await agent("First.", { label: "lead" })
await agent("Second.", { label: "other" })
const code = await sh('printf %s "$SOUS_SESSION_TOKEN"; printf "|%s" "$SOUS_RUN_ID"', { label: "code" })
return code.stdout`;

const KEYS = `export const meta = { name: 'keys', description: 'Steps of one label, a handle, a nested run and a code step', place: 'none' }
await agent("One.", { label: "same" })
await agent("Two.", { label: "same" })
const lead = session({ label: "lead" })
await lead.send("Hi.", { until: "turn" })
await workflow("child", {}, { label: "c" })
const code = await sh('printf %s "$SOUS_SESSION_TOKEN"', { label: "code" })
return code.stdout`;

const CHILD = `export const meta = { name: 'child', description: 'One step of the same label' }
return await agent("Nested.", { label: "same" })`;

/** The token files of the records folder. */
const tokenFiles = (paths: HomePaths) => readdirSync(paths.records).filter((name) => name.includes(".session-"));

describe("the worker's session tokens", () => {
  it("gives each agent step's program a token of its own, whose file names the session while the step runs", async () => {
    const { paths, projectDir } = setup({ two: WORKFLOW });
    const { runId } = createRun(paths, { who: PERSON, workflow: "two", projectDir, inputs: {} });
    const seen: Array<{ label?: string; token?: string; session?: string; runId?: string }> = [];
    const { runner } = fakeRunner((call) => {
      const env = call.options.env as Record<string, string> | undefined;
      const token = env?.SOUS_SESSION_TOKEN;
      const caller = token ? callerOf(paths, token) : undefined;
      seen.push({ label: call.label, token, session: caller?.session.label, runId: caller?.runId });
      assert.equal(env?.SOUS_RUN_ID, undefined, "the program gets no SOUS_RUN_ID");
      return "ok";
    });
    const result = await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(result?.status, "completed", JSON.stringify(result));
    assert.deepEqual(
      seen.map(({ label, session, runId: id }) => ({ label, session, runId: id })),
      [
        { label: "lead", session: "lead", runId },
        { label: "other", session: "other", runId },
      ],
    );
    assert.ok(seen.every(({ token }) => token?.startsWith(`${runId}.`)), JSON.stringify(seen));
    assert.notEqual(seen[0]!.token, seen[1]!.token, "each session has a token of its own");
    assert.deepEqual(tokenFiles(paths), [], "each token's file went when its program closed");
    for (const { token } of seen) assert.throws(() => callerOf(paths, token!), (error: { code?: string }) => error.code === "outside_grant");
  });

  it("saves, on a resume, the grant each replayed session has in the script as it is now", async () => {
    const script = (can: string) => `export const meta = { name: 'narrowed', description: 'A session, then a step that fails once', place: 'none' }
const lead = session({ label: 'lead'${can} })
await lead.send('One.', { until: 'turn' })
return await agent('Two.', { label: 'other' })`;
    const { paths, projectDir } = setup({ narrowed: script("") });
    const { runId } = createRun(paths, { who: PERSON, workflow: "narrowed", projectDir, inputs: {} });
    const control = { fails: true };
    const { runner, calls } = fakeRunner((call) => {
      if (call.prompt === "Two." && control.fails) throw new Error("the worker died");
      return "ok";
    });
    const first = await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(first?.status, "paused", JSON.stringify(first));
    const lead = { scope: runId, key: "lead", label: "lead" };
    assert.equal(savedGrant(paths, runId, lead).run, "any", "the first go saves the grant of its script");

    // The person narrows the session's grant, then resumes with --latest: its turn replays, since
    // can stays out of a step's hash, and no turn of it runs.
    const narrowed = script(", can: { run: false }");
    writeFileSync(join(projectDir, ".sous", "workflows", "narrowed.js"), narrowed);
    updateRecord(paths, runId, { resumeLatest: true, latestHash: workflowHash(narrowed) });
    control.fails = false;
    const after = await runWorker(runId, "resume", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(after?.status, "completed", JSON.stringify(after));
    assert.equal(calls.filter((call) => call.prompt === "One.").length, 1, "the resume replays the session's turn");
    assert.equal(savedGrant(paths, runId, lead).run, false, "sous join reads the grant of the script the run goes on with");
  });

  it("gives a script step's command a token of the run with the default grant, and no SOUS_RUN_ID", async () => {
    const { paths, projectDir } = setup({ two: WORKFLOW });
    const { runId } = createRun(paths, { who: PERSON, workflow: "two", projectDir, inputs: {} });
    const result = await runWorker(runId, "start", { paths, inner: fakeRunner(() => "ok").runner, pollMs: 20, log: quiet });
    assert.equal(result?.status, "completed", JSON.stringify(result));
    const [token, runVar] = String(result?.result).split("|");
    assert.ok(token?.startsWith(`${runId}.`), `the command had a token of its run: ${String(result?.result)}`);
    assert.equal(runVar, "", "the command had no SOUS_RUN_ID");
    assert.deepEqual(tokenFiles(paths), [], "the token's file went when the command ended");
    assert.throws(() => callerOf(paths, token!), (error: { code?: string }) => error.code === "outside_grant");
  });

  it("removes, when it starts, the token files a crash left", async () => {
    const { paths, projectDir } = setup({ two: WORKFLOW });
    const { runId } = createRun(paths, { who: PERSON, workflow: "two", projectDir, inputs: {} });
    // The worker that opened it crashed, so the process the file names has ended.
    const left = openSessionToken(paths, runId, { scope: runId, key: "lead", label: "lead" }, { pid: deadPid() });
    let during: string | undefined;
    const { runner } = fakeRunner(() => {
      try {
        callerOf(paths, left);
        during = "alive";
      } catch (error) {
        during = (error as { code?: string }).code;
      }
      return "ok";
    });
    await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(during, "outside_grant", "the token a crash left was gone before the first step ran");
  });

  it("names each session by its scope and the engine's key, so two agent() steps of one label get sessions of their own", async () => {
    const { paths, projectDir } = setup({ keys: KEYS, child: CHILD });
    const { runId } = createRun(paths, { who: PERSON, workflow: "keys", projectDir, inputs: {} });
    const seen = new Map<string, { scope: string; key: string; label: string }>();
    const { runner } = fakeRunner((call) => {
      const token = (call.options.env as Record<string, string> | undefined)?.SOUS_SESSION_TOKEN;
      seen.set(call.prompt, callerOf(paths, token!).session);
      return "ok";
    });
    const result = await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(result?.status, "completed", JSON.stringify(result));
    assert.deepEqual(seen.get("One."), { scope: runId, key: " agent 1", label: "same" });
    assert.deepEqual(seen.get("Two."), { scope: runId, key: " agent 2", label: "same" });
    assert.deepEqual(seen.get("Hi."), { scope: runId, key: "lead", label: "lead" });
    const nested = seen.get("Nested.");
    assert.ok(nested && nested.scope !== runId && nested.label === "same" && /^ agent \d+$/.test(nested.key), `the nested step's session is of its own scope: ${JSON.stringify(nested)}`);
  });

  it("gives a join target the engine's key of the step's session, which sous join's token names", async () => {
    const { paths, projectDir } = setup({ keys: KEYS, child: CHILD });
    const { runId } = createRun(paths, { who: PERSON, workflow: "keys", projectDir, inputs: {} });
    let n = 0;
    const { runner } = fakeRunner((call) => {
      const open = call.options.onSessionOpen as ((ref: AgentSessionRef) => void) | undefined;
      open?.({ sessionId: `s-${++n}`, backendId: "claude", poolKey: "claude", cwd: "/", reopen: { load: true, resume: true, list: true, fork: true } });
      return "ok";
    });
    const result = await runWorker(runId, "start", { paths, inner: runner, pollMs: 20, log: quiet });
    assert.equal(result?.status, "completed", JSON.stringify(result));
    assert.equal(joinTarget(paths, runId, "same", { call: 1 }).key, " agent 1");
    assert.equal(joinTarget(paths, runId, "same", { call: 2 }).key, " agent 2");
    assert.equal(joinTarget(paths, runId, "lead").key, "lead");
  });

  it("gives a code step's command a key of its call that no script can name", () => {
    const { paths } = setup({});
    const runId = "mx1aaaaa-runa01";
    const steps = withSessionTokens(paths, runId, {} as Steps, { cwd: paths.scratch });
    const first = steps.codeSession({ scope: runId, callIndex: 4, label: "code" });
    const second = steps.codeSession({ scope: `${runId}/c`, callIndex: 5, label: "code" });
    assert.deepEqual(callerOf(paths, first.env.SOUS_SESSION_TOKEN!).session, { scope: runId, key: " code 4", label: "code" });
    assert.deepEqual(callerOf(paths, second.env.SOUS_SESSION_TOKEN!).session, { scope: `${runId}/c`, key: " code 5", label: "code" });
    first.close();
    second.close();
  });
});
