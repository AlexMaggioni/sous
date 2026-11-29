// A tell to a step between two turns (DESIGN "The queue", scenario 21 of ACCEPTANCE.md). While
// the step's check runs, the step is in no turn, so no turn can read a message now. The worker
// stores the person's message in the run's queue, the tell exits 0 with delivery "queued", and the
// step's next turn reads it in its note block, so that turn's row lists it as delivered from the
// person. A step's session that tells a step between turns follows say (DESIGN "The CLI from inside
// a step"): its message is stored as from that session, and comes after the person's messages. A
// tell to a step that ended still fails with step_not_running, as before.
//
// The runs are worker processes of their own on the fake programs in test/fakes. The check is a
// command that fails the first time, after it waits on the gate file "gate" in the project, and
// passes the second time, so the step runs two turns with its check between them.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { loadRecord, type HomePaths } from "@sous-run/engine";
import { openSessionToken, readState, TELL_RECEIPTS, testHome } from "@sous-run/engine/testing";
import { sous } from "./sous.js";

const FAKES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fakes");
for (const name of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_EXECUTABLE", "CODEX_PATH", "FAKE_VERSION"]) delete process.env[name];

const PERSON: NodeJS.ProcessEnv = {};
const MESSAGE = "Use the v2 API.";
const LEAD_MESSAGE = "Keep the old endpoint too.";

/** Fails the first time, once the gate file is there, and passes the second time. */
const CHECK = `if [ -f "$SOUS_PROJECT/checked" ]; then exit 0; fi; touch "$SOUS_PROJECT/checked"; while [ ! -f "$SOUS_PROJECT/gate" ]; do sleep 0.1; done; echo "add has no test"; exit 1`;

const workflow = (name: string, body: string) => `export const meta = { name: '${name}', description: '${name}', place: 'none' }\n${body}`;
const WORKFLOWS = {
  checked: workflow("checked", `return await agent('Build it.', { label: 'impl', model: 'codex/gpt-fake', check: ${JSON.stringify(CHECK)} })`),
  after: workflow("after", `await agent('Build it.', { label: 'impl', model: 'codex/gpt-fake' })\nawait sh('while [ ! -f "$SOUS_PROJECT/gate" ]; do sleep 0.1; done', { label: 'wait' })\nreturn 'done'`),
  parallel: workflow(
    "parallel",
    `const [built] = await Promise.all([agent('Build it.', { label: 'impl', model: 'codex/gpt-fake', check: ${JSON.stringify(CHECK)} }), agent('Plan it.', { label: 'impl', model: 'codex/gpt-fake' })])\nreturn built`,
  ),
  twice: workflow("twice",`await agent('Plan it.', { label: 'impl', model: 'codex/gpt-fake' })\nreturn await agent('Build it.', { label: 'impl', model: 'codex/gpt-fake', check: ${JSON.stringify(CHECK)} })`),
};

interface LogLine {
  prompt?: string;
  outcome?: string;
}

/** The fakes' log and rules, in a folder of their own. */
function fakePlace() {
  const dir = mkdtempSync(join(tmpdir(), "sous-tell-between-"));
  process.env.FAKE_LOG = join(dir, "fake.log");
  process.env.FAKE_RULES = join(dir, "rules.json");
  writeFileSync(process.env.FAKE_RULES, "[]");
  const log = process.env.FAKE_LOG;
  return { turns: (): LogLine[] => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as LogLine) : []).filter((line) => line.outcome !== undefined) };
}

/** Start a run of one of the workflows above, on a worker process of its own. */
async function start(name: keyof typeof WORKFLOWS) {
  const place = fakePlace();
  const { paths, projectDir } = testHome(WORKFLOWS, { claudePath: join(FAKES, "claude"), codexPath: join(FAKES, "codex") });
  const run = await sous(paths, ["run", name, "--json", "--project", projectDir], { env: PERSON });
  assert.equal(run.code, 0, run.out);
  return { paths, projectDir, runId: json(run).runId as string, place };
}

/** The JSON sous printed. */
function json(printed: { code: number; out: string }): Record<string, any> {
  let parsed: unknown;
  assert.doesNotThrow(() => (parsed = JSON.parse(printed.out)), `sous printed no JSON object (exit ${printed.code}):\n${printed.out}`);
  return parsed as Record<string, any>;
}

/** The lines of events.jsonl. */
const actions = (paths: HomePaths): Array<{ act: string; by?: string; step?: string; text?: string }> => {
  const file = join(paths.home, "events.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
};

/** Poll a read until it holds, or 20 seconds pass. */
async function until(ready: () => Promise<boolean> | boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await ready()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting for ${what}`);
}

/** What `sous step --json` shows of a step, of its last call or of call `call`, or undefined while it shows nothing. */
async function stepOf(paths: HomePaths, runId: string, step: string, call?: number): Promise<{ status?: string; prompt?: string } | undefined> {
  const printed = await sous(paths, ["step", runId, step, ...(call === undefined ? [] : ["--call", String(call)]), "--json"], { env: PERSON });
  return printed.code === 0 ? (JSON.parse(printed.out) as { status?: string; prompt?: string }) : undefined;
}

/** The number, as sous step --call counts it, of the step's call whose prompt is `prompt`, once sous step shows it among the first two. */
async function callWithPrompt(paths: HomePaths, runId: string, step: string, prompt: string): Promise<number> {
  let found = 0;
  await until(async () => {
    for (const call of [1, 2]) if ((await stepOf(paths, runId, step, call))?.prompt === prompt) found = call;
    return found > 0;
  }, `the call of ${step} with the prompt "${prompt}"`);
  return found;
}

/** The texts of the tell lines in a step's activity, as `sous step --json` shows them, of its last call or of call `call`, or undefined while sous step shows nothing. */
async function tellLines(paths: HomePaths, runId: string, step: string, call?: number): Promise<string[] | undefined> {
  const printed = await sous(paths, ["step", runId, step, ...(call === undefined ? [] : ["--call", String(call)]), "--json"], { env: PERSON });
  if (printed.code !== 0) return undefined;
  const shown = JSON.parse(printed.out) as { activity?: Array<{ kind: string; text: string }> };
  return (shown.activity ?? []).filter((line) => line.kind === "tell").map((line) => line.text);
}

/** The worker ended: it clears its pid last. */
const ended = (paths: HomePaths, runId: string) => loadRecord(paths, runId)?.pid === undefined;

/** Open the gate and wait for the worker to end. A worker that does not end is stopped. */
async function finish(paths: HomePaths, runId: string, projectDir: string): Promise<void> {
  writeFileSync(join(projectDir, "gate"), "");
  try {
    await until(() => ended(paths, runId), "the worker to end");
  } catch {
    await sous(paths, ["stop", runId, "--json"], { env: PERSON });
  }
}

describe("a tell between two turns", () => {
  it("a tell while the step's check runs exits 0, and the next turn's row lists the message as delivered from the person", async () => {
    const { paths, projectDir, runId, place } = await start("checked");
    try {
      await until(() => existsSync(join(projectDir, "checked")), "the step's check to run");
      const before = actions(paths).length;
      const printed = await sous(paths, ["tell", runId, "--step", "impl", MESSAGE, "--json"], { env: PERSON });
      assert.equal(printed.code, 0, printed.out);
      const reply = json(printed);
      assert.equal(reply.told, true, printed.out);
      assert.equal(reply.delivery, "queued", printed.out);
      assert.deepEqual(
        reply.calls.map((call: { delivery: string }) => call.delivery),
        ["queued"],
      );
      const added = actions(paths).slice(before);
      assert.deepEqual(
        added.map(({ act, by, step, text }) => ({ act, by, step, text })),
        [{ act: "tell", by: "person", step: "impl", text: MESSAGE }],
        "the tell adds one line",
      );
      const receipt = TELL_RECEIPTS.queued;
      await until(async () => (await tellLines(paths, runId, "impl"))?.includes(receipt) ?? false, `sous step to show the receipt "${receipt}"`);
    } finally {
      await finish(paths, runId, projectDir);
    }
    const state = readState(paths, runId);
    assert.equal(state?.status, "completed", JSON.stringify(state?.status));
    const rows = (state?.journal ?? []).filter((row) => row.call?.label === "impl").sort((a, b) => a.index - b.index);
    const delivered = rows.flatMap((row) => row.deliveries ?? []);
    assert.deepEqual(
      delivered.map(({ from, text }) => ({ from, text })),
      [{ from: { kind: "person" }, text: MESSAGE }],
      "one row lists the message as delivered from the person",
    );
    const turns = place.turns();
    assert.equal(turns.length, 2, "the step ran two turns, with the check between them");
    assert.ok(!turns[0]!.prompt?.includes(MESSAGE), "the first turn ran before the tell");
    assert.ok(turns[1]!.prompt?.includes(`From the person:\n${MESSAGE}`), `the next turn's note block holds the message:\n${turns[1]!.prompt}`);
  });

  it("a step session's tell between two turns arrives from that session, after the person's message", async () => {
    const { paths, projectDir, runId, place } = await start("checked");
    const lead = { scope: runId, key: "lead", label: "lead" };
    const impl = { scope: runId, key: "impl", label: "impl" };
    try {
      await until(() => existsSync(join(projectDir, "checked")), "the step's check to run");
      // The session "lead" of the run, whose grant lets it say to impl, as the worker writes its token's file.
      const token = openSessionToken(paths, runId, lead, { grant: { session: lead, children: [], say: [impl], stop: [], start: false, run: "any", runs: [] } });
      const fromLead = await sous(paths, ["tell", runId, "--step", "impl", LEAD_MESSAGE, "--json"], { env: { SOUS_SESSION_TOKEN: token, CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s1" } });
      assert.equal(fromLead.code, 0, fromLead.out);
      assert.equal(json(fromLead).delivery, "queued", fromLead.out);
      const fromPerson = await sous(paths, ["tell", runId, "--step", "impl", MESSAGE, "--json"], { env: PERSON });
      assert.equal(fromPerson.code, 0, fromPerson.out);
      assert.equal(json(fromPerson).delivery, "queued", fromPerson.out);
    } finally {
      await finish(paths, runId, projectDir);
    }
    const state = readState(paths, runId);
    assert.equal(state?.status, "completed", JSON.stringify(state?.status));
    const delivered = (state?.journal ?? []).filter((row) => row.call?.label === "impl").flatMap((row) => row.deliveries ?? []);
    assert.deepEqual(
      delivered.map(({ from, text }) => ({ from, text })),
      [
        { from: { kind: "person" }, text: MESSAGE },
        { from: { kind: "agent", session: lead }, text: LEAD_MESSAGE },
      ],
      "the person's message first, then the session's, as from that session",
    );
    const turns = place.turns();
    assert.equal(turns.length, 2, "the step ran two turns, with the check between them");
    assert.ok(turns[1]!.prompt?.includes(`From the person:\n${MESSAGE}\n\nFrom lead:\n${LEAD_MESSAGE}`), `the next turn's note block holds both messages, the person's first:\n${turns[1]!.prompt}`);
  });

  it("a queued tell's receipt shows under the call between its turns, and not under an earlier call of the same label", async () => {
    const { paths, projectDir, runId } = await start("twice");
    try {
      await until(() => existsSync(join(projectDir, "checked")), "the second call's check to run");
      const printed = await sous(paths, ["tell", runId, "--step", "impl", MESSAGE, "--json"], { env: PERSON });
      assert.equal(printed.code, 0, printed.out);
      assert.equal(json(printed).delivery, "queued", printed.out);
      const receipt = TELL_RECEIPTS.queued;
      await until(async () => (await tellLines(paths, runId, "impl", 2))?.includes(receipt) ?? false, `sous step --call 2 to show the receipt "${receipt}"`);
      assert.deepEqual(await tellLines(paths, runId, "impl", 1), [], "the first call, which ended before the tell, shows no tell line");
    } finally {
      await finish(paths, runId, projectDir);
    }
  });

  it("with two parallel calls of the label, the receipt and the reply's call name the call between its turns, not the later call that ended", async () => {
    const { paths, projectDir, runId } = await start("parallel");
    try {
      await until(() => existsSync(join(projectDir, "checked")), "Build's check to run");
      const build = await callWithPrompt(paths, runId, "impl", "Build it.");
      const plan = await callWithPrompt(paths, runId, "impl", "Plan it.");
      assert.notEqual(build, plan);
      await until(async () => (await stepOf(paths, runId, "impl", plan))?.status === "done", "Plan to end");
      const printed = await sous(paths, ["tell", runId, "--step", "impl", MESSAGE, "--json"], { env: PERSON });
      assert.equal(printed.code, 0, printed.out);
      const reply = json(printed);
      assert.equal(reply.delivery, "queued", printed.out);
      const receipt = TELL_RECEIPTS.queued;
      await until(async () => (await tellLines(paths, runId, "impl", build))?.includes(receipt) ?? false, `sous step --call ${build} to show the receipt "${receipt}"`);
      assert.deepEqual(await tellLines(paths, runId, "impl", plan), [], "Plan, which ended before the tell, shows no tell line");
      assert.deepEqual(
        reply.calls.map((call: { call: number }) => call.call),
        [build],
        `the reply names Build's call, ${build}: ${printed.out}`,
      );
    } finally {
      await finish(paths, runId, projectDir);
    }
    const state = readState(paths, runId);
    assert.equal(state?.status, "completed", JSON.stringify(state?.status));
    const delivered = (state?.journal ?? []).filter((row) => row.call?.label === "impl").flatMap((row) => row.deliveries ?? []);
    assert.deepEqual(
      delivered.map(({ text }) => text),
      [MESSAGE],
      "Build's next turn read the message",
    );
  });

  it("a tell to a step that ended still exits 65 with step_not_running and adds no line", async () => {
    const { paths, projectDir, runId } = await start("after");
    try {
      await until(async () => (await stepOf(paths, runId, "wait"))?.status === "running", "the code step after impl to run");
      const before = actions(paths).length;
      const printed = await sous(paths, ["tell", runId, "--step", "impl", MESSAGE, "--json"], { env: PERSON });
      assert.equal(printed.code, 65, printed.out);
      assert.equal(json(printed).error?.code, "step_not_running", printed.out);
      assert.equal(actions(paths).length, before, "a refused tell adds no line");
    } finally {
      await finish(paths, runId, projectDir);
    }
  });
});
