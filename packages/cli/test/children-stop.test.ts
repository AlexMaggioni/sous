// The person's commands on a lead's helpers (DESIGN "Children" and "Grants", scenario 11 of
// ACCEPTANCE.md). `sous show --json` names each step's parent session, `sous join <run> <child>`
// opens the child's session, `sous stop --step <lead>` stops the lead and its children also while
// the lead waits for them between its turns, and `sous stop --step <child>` stops that child alone:
// its reason goes to the lead's queue, and the run goes on. A parent's own SOUS_SESSION_TOKEN may
// stop its child, since its children come from the run's child lines at each check, and another
// session's token is refused with outside_grant.
//
// The runs are worker processes of their own on the fake programs in test/fakes. A rule keyed by a
// session's label answers its turns. A child that works holds its turn until a file next to the
// fakes' log exists, or until its turn is stopped.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { loadRecord, type HomePaths } from "@sous-run/engine";
import { openSessionToken, readState, testHome } from "@sous-run/engine/testing";
import type { Machine } from "../src/commands/index.js";
import { sous } from "./sous.js";

const FAKES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fakes");
for (const name of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_EXECUTABLE", "CODEX_PATH", "FAKE_VERSION"]) delete process.env[name];

const PERSON: NodeJS.ProcessEnv = {};
const PROMPT = "Start one helper named fix-add to fix add and one named fix-subtract to fix subtract. Wait for both, then report done.";
const WORKFLOWS = {
  helpers: `export const meta = { name: 'helpers', description: 'A lead and its helpers', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 2, model: 'haiku' } } })
return await lead.send(${JSON.stringify(PROMPT)})`,
};

type SessionRef = { scope: string; key: string; label: string };

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
const working = { tool: "report", args: { status: "working" } };
const start = (name: string, prompt: string) => ({ tool: "start", args: { name, prompt } });
/** A rule for the turns of the session or child with this label. */
const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });

/** The lead starts both helpers and waits for them; its turn after their messages reports done. */
const LEAD = [
  by("lead", { match: "^Start one helper", calls: [start("fix-add", "Fix add in calc.js."), start("fix-subtract", "Fix subtract in calc.js."), working], answer: "Working." }),
  by("lead", { match: "new messages", calls: [done("Both fixed.")], answer: "Both fixed." }),
];
/** A helper that works until the file `release` exists next to the fakes' log, then reports done. */
const helper = (label: string, release: string, result: string) => by(label, { hold: release, calls: [done(result)], answer: result });

/** The fakes' log and rules, in a folder of their own, and the file that releases a held helper. */
function fakePlace(rules: object[]) {
  const dir = mkdtempSync(join(tmpdir(), "sous-children-stop-"));
  process.env.FAKE_LOG = join(dir, "fake.log");
  process.env.FAKE_RULES = join(dir, "rules.json");
  writeFileSync(process.env.FAKE_RULES, JSON.stringify(rules));
  return { release: (name: string) => writeFileSync(join(dir, name), ""), done: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Start a run of the lead and its helpers with `rules`, on a worker process of its own. */
async function startRun(rules: object[]) {
  const place = fakePlace(rules);
  const { paths, projectDir } = testHome(WORKFLOWS, { claudePath: join(FAKES, "claude"), codexPath: join(FAKES, "codex") });
  const run = await sous(paths, ["run", "helpers", "--json", "--project", projectDir], { env: PERSON });
  assert.equal(run.code, 0, run.out);
  return { paths, runId: json(run).runId as string, place };
}

/** The JSON sous printed. */
function json(printed: { code: number; out: string }): Record<string, any> {
  let parsed: unknown;
  assert.doesNotThrow(() => (parsed = JSON.parse(printed.out)), `sous printed no JSON object (exit ${printed.code}):\n${printed.out}`);
  return parsed as Record<string, any>;
}

/** Poll a read until it holds, or 20 seconds pass. */
async function until(ready: () => Promise<boolean> | boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await ready()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting for ${what}`);
}

interface ShownStep {
  label: string;
  status: string;
  parent?: { label: string; turn: number };
}

/** What `sous show --json` gives of the run. */
async function show(paths: HomePaths, runId: string): Promise<{ status: string; pauseReason?: string; steps: ShownStep[] }> {
  const printed = await sous(paths, ["show", runId, "--json"], { env: PERSON });
  assert.equal(printed.code, 0, printed.out);
  return json(printed) as { status: string; pauseReason?: string; steps: ShownStep[] };
}

/** The last step `sous show --json` lists with this label. */
const stepNamed = (steps: ShownStep[], label: string) => steps.filter((step) => step.label === label).at(-1);

/** Both helpers' turns run, and the lead's first turn has ended. */
async function helpersWork(paths: HomePaths, runId: string): Promise<void> {
  await until(async () => {
    const { steps } = await show(paths, runId);
    return stepNamed(steps, "lead")?.status === "done" && ["fix-add", "fix-subtract"].every((label) => stepNamed(steps, label)?.status === "running");
  }, "both helpers to work while the lead waits");
}

/** The worker ended: it clears its pid last. */
const ended = (paths: HomePaths, runId: string) => loadRecord(paths, runId)?.pid === undefined;

/** Wait for the worker to end. A worker that does not end is stopped, and the test fails. */
async function workerEnds(paths: HomePaths, runId: string): Promise<void> {
  try {
    await until(() => ended(paths, runId), "the worker to end");
  } catch (error) {
    await sous(paths, ["stop", runId, "--json"], { env: PERSON });
    throw error;
  }
}

/** Stop a run whose worker still runs after a failed test, then drop the fakes' folder. */
async function cleanUp(paths: HomePaths, runId: string, place: { done(): void }): Promise<void> {
  if (!ended(paths, runId)) {
    await sous(paths, ["stop", runId, "--json"], { env: PERSON });
    await until(() => ended(paths, runId), "the stopped worker to end").catch(() => {});
  }
  place.done();
}

/** The child lines of the run, as its folder keeps them. */
function childLines(paths: HomePaths, runId: string): Array<{ kind: string; line?: { name: string; parent: SessionRef }; name?: string; how?: string }> {
  const file = join(paths.records, `${runId}.children.jsonl`);
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
}

/** The session a token file of the run names with this label, from the token files the worker keeps while a program runs. */
function sessionOf(paths: HomePaths, runId: string, label: string): SessionRef | undefined {
  for (const name of readdirSync(paths.records).filter((file) => file.startsWith(`${runId}.session-`))) {
    const { session } = JSON.parse(readFileSync(join(paths.records, name), "utf8")) as { session: SessionRef };
    if (session.label === label) return session;
  }
  return undefined;
}

/** A terminal that records the program sous join opens, and runs nothing. */
function terminal(): { machine: Machine; opened: Array<{ args: string[]; cwd: string }> } {
  const no = (): never => {
    throw new Error("the terminal machine does not do this");
  };
  const opened: Array<{ args: string[]; cwd: string }> = [];
  const machine: Machine = {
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
    openProgram: async (program) => (opened.push({ args: program.args, cwd: program.cwd }), 0),
    privateFolder() {
      const dir = mkdtempSync(join(tmpdir(), "sous-children-join-"));
      return { write: (name, text) => (writeFileSync(join(dir, name), text, { mode: 0o600 }), join(dir, name)), remove: () => rmSync(dir, { recursive: true, force: true }) };
    },
    out: () => {},
    write: () => {},
    err: () => {},
  };
  return { machine, opened };
}

describe("the person's commands on a lead's helpers", () => {
  it("sous show --json lists three sessions, two with parent lead, each done", async () => {
    const { paths, runId, place } = await startRun([...LEAD, by("fix-add", { calls: [done("Add fixed.")], answer: "Add fixed." }), by("fix-subtract", { calls: [done("Subtract fixed.")], answer: "Subtract fixed." })]);
    try {
      await workerEnds(paths, runId);
      const shown = await show(paths, runId);
      assert.equal(shown.status, "completed", JSON.stringify(shown));
      const sessions = [...new Set(shown.steps.map((step) => step.label))].sort();
      assert.deepEqual(sessions, ["fix-add", "fix-subtract", "lead"]);
      for (const label of sessions) assert.equal(stepNamed(shown.steps, label)?.status, "done", `${label} reported done: ${JSON.stringify(shown.steps)}`);
      const leadTurn = (readState(paths, runId)?.journal ?? []).filter((row) => row.call?.label === "lead").sort((a, b) => a.index - b.index)[0]?.index;
      assert.notEqual(leadTurn, undefined, "the lead has a row");
      for (const step of shown.steps) {
        const parent = step.label === "lead" ? undefined : { label: "lead", turn: leadTurn };
        assert.deepEqual(step.parent, parent, `the parent of ${step.label}: ${JSON.stringify(shown.steps)}`);
      }
    } finally {
      await cleanUp(paths, runId, place);
    }
  });

  it("sous join <run> fix-add opens the child's session", async () => {
    const { paths, runId, place } = await startRun([...LEAD, by("fix-add", { calls: [done("Add fixed.")], answer: "Add fixed." }), by("fix-subtract", { calls: [done("Subtract fixed.")], answer: "Subtract fixed." })]);
    try {
      await workerEnds(paths, runId);
      const step = await sous(paths, ["step", runId, "fix-add", "--json"], { env: PERSON });
      assert.equal(step.code, 0, step.out);
      const session = json(step).session as { id: string; join: string };
      assert.ok(session?.id, `fix-add has a session: ${step.out}`);
      assert.equal(session.join, `sous join ${runId} fix-add`);

      const here = terminal();
      const joined = await sous(paths, ["join", runId, "fix-add", "--json"], { env: PERSON, machine: here.machine });
      assert.equal(joined.code, 0, joined.out);
      assert.equal(here.opened.length, 1, "one program opened");
      assert.ok(here.opened[0]!.args.includes(session.id), `the program opened in fix-add's session ${session.id}: ${JSON.stringify(here.opened[0]!.args)}`);
    } finally {
      await cleanUp(paths, runId, place);
    }
  });

  it("sous stop --step lead while the children work stops all three", async () => {
    const { paths, runId, place } = await startRun([...LEAD, helper("fix-add", "release-add", "Add fixed."), helper("fix-subtract", "release-subtract", "Subtract fixed.")]);
    try {
      await helpersWork(paths, runId);
      const stopped = await sous(paths, ["stop", runId, "--step", "lead", "--json"], { env: PERSON });
      assert.equal(stopped.code, 0, stopped.out);
      assert.equal(json(stopped).stopping, true, stopped.out);
      await workerEnds(paths, runId);
      const shown = await show(paths, runId);
      assert.deepEqual([shown.status, shown.pauseReason], ["paused", "step_stopped"], JSON.stringify(shown));
      for (const label of ["lead", "fix-add", "fix-subtract"]) assert.notEqual(stepNamed(shown.steps, label)?.status, "running", `${label} stopped: ${JSON.stringify(shown.steps)}`);
      assert.deepEqual(childLines(paths, runId).filter((entry) => entry.kind === "end"), [], "a pause ends no child, for a resume");
    } finally {
      await cleanUp(paths, runId, place);
    }
  });

  it("sous stop --step fix-add stops that child alone; the lead's queue gets its reason", async () => {
    const { paths, runId, place } = await startRun([...LEAD, helper("fix-add", "release-add", "Add fixed."), helper("fix-subtract", "release-subtract", "Subtract fixed.")]);
    try {
      await helpersWork(paths, runId);
      const stopped = await sous(paths, ["stop", runId, "--step", "fix-add", "--json"], { env: PERSON });
      assert.equal(stopped.code, 0, stopped.out);
      assert.equal(json(stopped).stopping, true, stopped.out);
      await until(async () => (await show(paths, runId)).steps.filter((step) => step.label === "lead").length === 2, "the lead's turn that reads fix-add's message");
      assert.equal(stepNamed((await show(paths, runId)).steps, "fix-subtract")?.status, "running", "fix-subtract goes on");
      place.release("release-subtract");
      await workerEnds(paths, runId);

      const shown = await show(paths, runId);
      assert.equal(shown.status, "completed", `the run goes on: ${JSON.stringify(shown)}`);
      assert.deepEqual(
        childLines(paths, runId).filter((entry) => entry.kind === "end").map(({ name, how }) => ({ name, how })),
        [
          { name: "fix-add", how: "stopped" },
          { name: "fix-subtract", how: "parent_ended" },
        ],
        "fix-add was stopped; fix-subtract ended when the lead's step ended",
      );
      const rows = (readState(paths, runId)?.journal ?? []).filter((row) => row.call?.label === "lead").sort((a, b) => a.index - b.index);
      const heard = rows.flatMap((row) => row.deliveries ?? []).filter((message) => message.from.kind === "child" && message.from.session.label === "fix-add");
      assert.equal(heard.length, 1, `the lead read one message from fix-add: ${JSON.stringify(rows.map((row) => row.deliveries))}`);
      assert.equal(heard[0]!.from.kind === "child" && heard[0]!.from.event, "failed");
      assert.match(heard[0]!.text, /stopped/, "its reason says it was stopped");
    } finally {
      await cleanUp(paths, runId, place);
    }
  });

  it("a parent's own SOUS_SESSION_TOKEN may stop its child; another session's is refused with outside_grant", async () => {
    const { paths, runId, place } = await startRun([...LEAD, helper("fix-add", "release-add", "Add fixed."), helper("fix-subtract", "release-subtract", "Subtract fixed.")]);
    try {
      await helpersWork(paths, runId);
      const lead = childLines(paths, runId).find((entry) => entry.line?.name === "fix-add")?.line?.parent;
      assert.ok(lead, "fix-add's line names its parent");
      const sibling = sessionOf(paths, runId, "fix-subtract");
      assert.ok(sibling, "fix-subtract's program has a token");
      // Each token's grant is the one its session had when it opened, with no children listed.
      const other = await sous(paths, ["stop", runId, "--step", "fix-add", "--json"], { env: { SOUS_SESSION_TOKEN: openSessionToken(paths, runId, sibling) } });
      assert.equal(other.code, 66, other.out);
      assert.equal(json(other).error?.code, "outside_grant", other.out);
      assert.equal(stepNamed((await show(paths, runId)).steps, "fix-add")?.status, "running", "a refused stop stops nothing");

      const own = await sous(paths, ["stop", runId, "--step", "fix-add", "--json"], { env: { SOUS_SESSION_TOKEN: openSessionToken(paths, runId, lead) } });
      assert.equal(own.code, 0, own.out);
      assert.equal(json(own).stopping, true, own.out);
      await until(() => childLines(paths, runId).some((entry) => entry.kind === "end" && entry.name === "fix-add"), "fix-add to end");
      place.release("release-subtract");
      await workerEnds(paths, runId);
      assert.equal((await show(paths, runId)).status, "completed");
    } finally {
      await cleanUp(paths, runId, place);
    }
  });
});
