// A step's sous command follows its session's grant, through the token the run's worker gives the
// step's program (DESIGN "Grants" and "Children"). The script's `can` decides: `run: false`
// refuses `sous run`, `say` lets `sous tell --step` reach a session and `stop` lets `sous stop
// --step` reach it. A helper may tell the session that started it, and a helper of a parent with
// `run: false` starts no workflow either.
//
// The runs are worker processes of their own on the fake programs in test/fakes. Each fake turn
// runs the sous command from its own shell, as a model's Bash call would, and writes the exit code
// and what sous printed next to the fakes' log.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { cliFile } from "../src/cli.js";
import type { Machine } from "../src/commands/index.js";
import { fakeWorld, type FakeRule, type FakeWorld } from "./helpers/fake-world.js";
import { sous } from "./sous.js";

const q = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;
/** The sous command line a fake's shell runs. */
const SOUS = [process.execPath, cliFile()].map(q).join(" ");
/** The run id of the step's own run, from its token. */
const RUN = `"\${SOUS_SESSION_TOKEN%%.*}"`;

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
const working = { tool: "report", args: { status: "working" } };
const bash = (command: string) => ({ tool: "Bash", args: { command } });
/** A rule for the turns of the session or helper with this label. */
const by = (label: string, rule: object): FakeRule => ({ system: `Task label: ${label}\\b`, ...rule });

/** A shell line that runs sous with `args` and keeps its output in `<name>.out` and its exit code in `<name>.code`, in the world's folder. */
const kept = (world: FakeWorld, name: string, args: string) => `${SOUS} ${args} > ${q(join(world.dir, `${name}.out`))} 2>&1; echo $? > ${q(join(world.dir, `${name}.code`))}`;

/**
 * The same, tried again while the step it names does not run or takes no message yet, up to 60
 * times, so a tell waits for the other session's turn to start.
 */
const retried = (world: FakeWorld, name: string, args: string) => {
  const out = q(join(world.dir, `${name}.out`));
  return `i=0; while :; do ${SOUS} ${args} > ${out} 2>&1; c=$?; if grep -Eq 'step_not_running|turn_not_steerable' ${out} && [ $i -lt 60 ]; then i=$((i+1)); sleep 0.5; else break; fi; done; echo $c > ${q(join(world.dir, `${name}.code`))}`;
};

/** The exit code and output a kept command left, once its code file is there. Fails after 60 seconds. */
async function result(world: FakeWorld, name: string): Promise<{ code: number; out: string }> {
  const file = join(world.dir, `${name}.code`);
  for (let i = 0; i < 1200 && !existsSync(file); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(existsSync(file), `the step never ran sous for ${name}. The fakes' log:\n${JSON.stringify(world.log(), null, 1).slice(-4000)}`);
  // The shell writes the code after the output, and the file may be empty for a moment.
  let code = "";
  for (let i = 0; i < 100 && !(code = readFileSync(file, "utf8").trim()); i++) await new Promise((r) => setTimeout(r, 20));
  return { code: Number(code), out: readFileSync(join(world.dir, `${name}.out`), "utf8") };
}

/** The JSON error code sous printed, if any. */
const errorCode = (out: string): string | undefined => {
  try {
    return (JSON.parse(out) as { error?: { code?: string } }).error?.code;
  } catch {
    return undefined;
  }
};

const CHILD = "export const meta = { name: 'child', description: 'Does nothing' }\nreturn 'done'";

/** Start the workflow `name`, approve `child` first, and give the run's id. */
async function start(world: FakeWorld, name: string): Promise<string> {
  world.workflow("child", CHILD);
  const approved = await world.sous("workflows", "approve", "child", "--by", "person", "--json");
  assert.equal(approved.code, 0, approved.stdout + approved.stderr);
  const started = await world.sous("run", name, "--json");
  assert.equal(started.code, 0, started.stdout + started.stderr);
  return (JSON.parse(started.stdout) as { runId: string }).runId;
}

/** The runs of the home other than `runId`. */
const otherRuns = (world: FakeWorld, runId: string) => listRecords(world.paths).filter((record) => record.runId !== runId);

describe("a step's sous command follows its session's grant", () => {
  it("run: false refuses sous run, and say and stop let the session tell and stop the step they name", async (t) => {
    const world = fakeWorld(t);
    t.after(() => writeFileSync(join(world.dir, "release"), ""));
    world.workflow(
      "job",
      `export const meta = { name: 'job', description: 'A lead with a grant over a reviewer', place: 'none' }
const reviewer = session({ label: 'reviewer' })
const review = reviewer.send('Review.').catch(() => 'stopped')
const lead = session({ label: 'lead', can: { run: false, say: [reviewer], stop: [reviewer] } })
const led = await lead.send('Lead.')
return { led, review: await review }`,
    );
    world.rules([
      by("reviewer", { tool: "echo working", hold: "release", calls: [done("reviewed")], answer: "Reviewed." }),
      by("lead", {
        calls: [bash([kept(world, "run", `run child --json --project ${q(world.projectDir)}`), retried(world, "tell", `tell ${RUN} --step reviewer HERON-7731 --json`), kept(world, "stop", `stop ${RUN} --step reviewer --json`)].join("; ")), done("led")],
        answer: "Led.",
      }),
    ]);
    const runId = await start(world, "job");

    const run = await result(world, "run");
    assert.equal(run.code, 66, run.out);
    assert.equal(errorCode(run.out), "outside_grant", run.out);
    assert.deepEqual(otherRuns(world, runId), [], "no run started");

    const tell = await result(world, "tell");
    assert.equal(tell.code, 0, tell.out);

    const stop = await result(world, "stop");
    assert.equal(stop.code, 0, stop.out);
  });

  it("a helper tells the session that started it, and a helper of a parent with run: false starts no workflow", async (t) => {
    const world = fakeWorld(t);
    world.workflow(
      "helped",
      `export const meta = { name: 'helped', description: 'A lead and one helper', place: 'none' }
const lead = session({ label: 'lead', can: { start: true, run: false } })
return await lead.send('Start one helper named aide.')`,
    );
    world.rules([
      by("lead", { match: "^Start one helper", calls: [{ tool: "start", args: { name: "aide", prompt: "Help the lead." } }, working], answer: "Working." }),
      by("aide", { calls: [bash([kept(world, "tell", `tell ${RUN} --step lead PLOVER-2208 --json`), kept(world, "run", `run child --json --project ${q(world.projectDir)}`)].join("; ")), done("helped")], answer: "Helped." }),
      by("lead", { calls: [done("led")], answer: "Led." }),
    ]);
    const runId = await start(world, "helped");

    const tell = await result(world, "tell");
    assert.equal(tell.code, 0, tell.out);
    const run = await result(world, "run");
    assert.equal(run.code, 66, run.out);
    assert.equal(errorCode(run.out), "outside_grant", run.out);
    assert.deepEqual(otherRuns(world, runId), [], "no run started");

    const ended = await world.sous("wait", runId, "--timeout", "60", "--json");
    assert.equal(ended.code, 0, ended.stdout + ended.stderr);
    const lead = world.log().filter((line) => line.system?.includes("Task label: lead"));
    assert.ok(
      lead.some((line) => JSON.stringify(line).includes("PLOVER-2208")),
      `the lead read the helper's message:\n${JSON.stringify(lead, null, 1)}`,
    );
  });

  it("a stop or a tell of a helper that ended is refused with step_not_running, as for any step that ended", async (t) => {
    const world = fakeWorld(t);
    t.after(() => writeFileSync(join(world.dir, "release"), ""));
    world.workflow(
      "helped",
      `export const meta = { name: 'helped', description: 'A lead and one helper', place: 'none' }
const lead = session({ label: 'lead', can: { start: true } })
return await lead.send('Start one helper named aide.')`,
    );
    // The lead waits for the helper's turn, stops it, then stops it again until it has ended.
    const aideShown = `i=0; until ${SOUS} show ${RUN} --json | grep -q '"aide"' || [ $i -ge 120 ]; do i=$((i+1)); sleep 0.5; done`;
    const out = q(join(world.dir, "stop.out"));
    const again = `i=0; while :; do ${SOUS} stop ${RUN} --step aide --json > ${out} 2>&1; c=$?; if [ $c -eq 0 ] && [ $i -lt 60 ]; then i=$((i+1)); sleep 0.5; else break; fi; done; echo $c > ${q(join(world.dir, "stop.code"))}`;
    world.rules([
      by("lead", {
        match: "^Start one helper",
        calls: [{ tool: "start", args: { name: "aide", prompt: "Help the lead." } }, bash([aideShown, kept(world, "first", `stop ${RUN} --step aide --json`), again, kept(world, "tell", `tell ${RUN} --step aide WREN-5512 --json`)].join("; ")), working],
        answer: "Working.",
      }),
      by("aide", { tool: "echo working", hold: "release", calls: [done("helped")], answer: "Helped." }),
      by("lead", { calls: [done("led")], answer: "Led." }),
    ]);
    await start(world, "helped");

    const first = await result(world, "first");
    assert.equal(first.code, 0, first.out);
    for (const name of ["stop", "tell"]) {
      const got = await result(world, name);
      assert.equal(got.code, 65, got.out);
      assert.equal(errorCode(got.out), "step_not_running", got.out);
    }
  });

  it("the session sous join opens carries the step's grant", async (t) => {
    const world = fakeWorld(t);
    t.after(() => writeFileSync(join(world.dir, "release"), ""));
    world.workflow(
      "joined",
      `export const meta = { name: 'joined', description: 'One session the person steps into', place: 'none' }
const impl = session({ label: 'impl', can: { run: false } })
return await impl.send('Build it.')`,
    );
    world.rules([{ match: "^Build it", tool: "echo working", hold: "release", answer: "Built." }, { answer: "Built." }]);
    const runId = await start(world, "joined");
    for (let i = 0; i < 1200 && !held(world, runId); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(held(world, runId), `the step's turn never ran:\n${JSON.stringify(readState(world.paths, runId), null, 1)}`);

    // The person's program runs sous run from its shell, with the environment sous join gives it.
    const ran: Array<{ code: number | null; out: string }> = [];
    const printed: string[] = [];
    const machine = terminal((program) => {
      const got = spawnSync(process.execPath, [cliFile(), "run", "child", "--json", "--project", world.projectDir], { env: { ...program.env, SOUS_HOME: world.paths.home }, encoding: "utf8" });
      ran.push({ code: got.status, out: got.stdout + got.stderr });
      return 0;
    }, printed);
    const joined = await sous(world.paths, ["join", runId, "impl", "--json"], { machine });
    assert.equal(joined.code, 0, printed.join("\n"));
    assert.equal(ran.length, 1, "the person's program opened");
    assert.equal(ran[0]!.code, 66, ran[0]!.out);
    assert.equal(errorCode(ran[0]!.out), "outside_grant", ran[0]!.out);
    assert.deepEqual(otherRuns(world, runId), [], "no run started");
  });

  it("with no grant saved for the session, the program sous join opens starts no workflow", async (t) => {
    const world = fakeWorld(t);
    t.after(() => writeFileSync(join(world.dir, "release"), ""));
    world.workflow(
      "joined",
      `export const meta = { name: 'joined', description: 'One session the person steps into', place: 'none' }
const impl = session({ label: 'impl' })
return await impl.send('Build it.')`,
    );
    world.rules([{ match: "^Build it", tool: "echo working", hold: "release", answer: "Built." }, { answer: "Built." }]);
    const runId = await start(world, "joined");
    for (let i = 0; i < 1200 && !held(world, runId); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(held(world, runId), `the step's turn never ran:\n${JSON.stringify(readState(world.paths, runId), null, 1)}`);
    // The run's saved grants are gone, as in a run from before sous saved them.
    rmSync(join(world.paths.records, `${runId}.grants.jsonl`), { force: true });

    const ran: Array<{ code: number | null; out: string }> = [];
    const printed: string[] = [];
    const machine = terminal((program) => {
      const got = spawnSync(process.execPath, [cliFile(), "run", "child", "--json", "--project", world.projectDir], { env: { ...program.env, SOUS_HOME: world.paths.home }, encoding: "utf8" });
      ran.push({ code: got.status, out: got.stdout + got.stderr });
      return 0;
    }, printed);
    const joined = await sous(world.paths, ["join", runId, "impl", "--json"], { machine });
    assert.equal(joined.code, 0, printed.join("\n"));
    assert.equal(ran.length, 1, "the person's program opened");
    assert.equal(ran[0]!.code, 66, ran[0]!.out);
    assert.equal(errorCode(ran[0]!.out), "outside_grant", ran[0]!.out);
    assert.deepEqual(otherRuns(world, runId), [], "no run started");
  });
});

/** The step's turn runs, and its program has the prompt. */
const held = (world: FakeWorld, runId: string) =>
  Boolean(readState(world.paths, runId)?.agents?.some((agent) => agent.status === "running" && agent.session !== undefined && agent.session.delivered !== false)) &&
  world.log().some((line) => line.prompt === "Build it.");

/** A terminal whose openProgram calls `open` in place of the program. */
function terminal(open: (program: Parameters<Machine["openProgram"]>[0]) => number, printed: string[]): Machine {
  const no = (): never => {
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
    openProgram: async (program) => open(program),
    privateFolder() {
      const dir = mkdtempSync(join(tmpdir(), "sous-grant-join-"));
      return {
        write(name, text) {
          const file = join(dir, name);
          writeFileSync(file, text, { mode: 0o600 });
          return file;
        },
        remove: () => rmSync(dir, { recursive: true, force: true }),
      };
    },
    out: (line) => printed.push(line),
    write: (text) => printed.push(text),
    err: (line) => printed.push(line),
  };
}
