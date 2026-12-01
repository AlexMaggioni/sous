// Capstone 5, "Step in", on the stand-ins. The fake claude plays both steps of the workflow in
// helpers/step-in.ts, in the calculator with all bugs but divide's fixed. rename's turn first ends
// with no call, so sous's stop hook refuses the stop, and then it asks the person for a name: the
// one recovery of scenario 7. divide fixes divide once the file `go` exists. The person runs
// `sous join <run> rename` in this process. The terminal's openProgram plays the joined program
// and the person in it: it checks that sous's server lists report, lets divide go, waits until
// divide has ended, renames power to raise in calc.js and calc-test.js as the agent would once the
// person gave the name, and calls sous's report with done from the joined session.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readRun, stepView } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import type { Machine } from "../src/commands/index.js";
import { FIXES } from "./helpers/calculator.js";
import { capstoneProject, until } from "./helpers/capstones.js";
import { fakeWorld, type FakeWorld } from "./helpers/fake-world.js";
import { askRecoveries, checkStepIn, fixOthers, NAME, STEP_IN, WORKFLOW } from "./helpers/step-in.js";
import { sous } from "./sous.js";

const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });
const ASKED = "What name should power get?";
const LOOKED = "I looked at calc.js.";

/** The fixture's calc.js with divide fixed, as the divide step's edit leaves it. */
const fixedCalc = (project: string) => readFileSync(join(project, "calc.js"), "utf8").replace(FIXES.divide.bug, FIXES.divide.fix);

/** Rename power, the function and each call of it, keeping the word in prose and test names. */
const renamed = (text: string) => text.replace(/\bpower\b(?=\s*[(,}])/g, NAME);

/** One JSON-RPC call to sous's server at `url`, with the joined program's token. */
async function rpc(url: string, token: string, method: string, params: unknown): Promise<{ result?: { isError?: boolean; content?: unknown; tools?: Array<{ name: string }> }; error?: unknown }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return (await response.json()) as { result?: { isError?: boolean; content?: unknown }; error?: unknown };
}

/** A terminal whose openProgram is the joined program, played as `play` says, and exits 0. */
function terminal(play: (program: { args: string[]; env: Record<string, string | undefined>; cwd: string }) => Promise<void>): Machine {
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
      await play(program);
      return 0;
    },
    privateFolder() {
      const dir = mkdtempSync(join(tmpdir(), "sous-step-in-test-"));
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

describe("capstone 5, step in, on the stand-ins", () => {
  it("the person joins rename and gives raise, rename reports from the joined session, and divide ends first", { timeout: 120_000 }, async (t) => {
    const world: FakeWorld = fakeWorld(t);
    capstoneProject(world.projectDir, world.paths, { name: STEP_IN, workflow: WORKFLOW });
    fixOthers(world.projectDir);
    world.rules([
      by("rename", { match: "^Stop hook feedback", calls: [{ tool: "report", args: { status: "question", message: ASKED } }], answer: ASKED }),
      by("rename", { calls: [], answer: LOOKED }),
      by("divide", { hold: "go", files: { "calc.js": fixedCalc(world.projectDir) }, calls: [{ tool: "report", args: { status: "done", result: "divide keeps its fraction" } }], answer: "Fixed." }),
    ]);

    const run = await world.sous("run", STEP_IN, "--json");
    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    const runId = (JSON.parse(run.stdout) as { runId: string }).runId;
    await until(() => readRun(world.paths, runId).status === "asks", 60_000, () => `the run never asked: ${JSON.stringify(readRun(world.paths, runId), null, 2)}`);
    // Scenario 7: rename's turn ended with no call once, the stop hook refused the stop, and the
    // agent asked in the same turn. That is one recovery in the journal.
    assert.deepEqual(askRecoveries(readState(world.paths, runId)), { refusedStops: 1, statusQuestions: 0, refusedCalls: 0 }, "the turn that asked counts one refused stop");

    const machine = terminal(async (program) => {
      const file = program.args[program.args.indexOf("--mcp-config") + 1]!;
      const url = String((JSON.parse(readFileSync(file, "utf8")) as { mcpServers: { sous: { url: string } } }).mcpServers.sous.url);
      const token = program.env.SOUS_TOKEN ?? "";
      const listed = await rpc(url, token, "tools/list", {});
      assert.ok(listed.result?.tools?.some((tool) => tool.name === "report"), `the joined program lists report of the server sous: ${JSON.stringify(listed)}`);
      // divide works while the person is in, and ends before the person gives the name.
      writeFileSync(join(world.dir, "go"), "go\n");
      await until(() => stepView(world.paths, runId, "divide").endedAt, 60_000, () => `divide never ended: ${JSON.stringify(stepView(world.paths, runId, "divide"))}`);
      for (const name of ["calc.js", "calc-test.js"]) writeFileSync(join(program.cwd, name), renamed(readFileSync(join(program.cwd, name), "utf8")));
      const reply = await rpc(url, token, "tools/call", { name: "report", arguments: { status: "done", result: { name: NAME } } });
      assert.ok(reply.result && !reply.result.isError, `the joined report was taken: ${JSON.stringify(reply)}`);
    });
    const joined = await sous(world.paths, ["join", runId, "rename", "--json"], { machine });
    assert.equal(joined.code, 0, joined.out);

    const waited = await world.sous("wait", runId, "--timeout", "60", "--json");
    assert.equal(waited.code, 0, `${waited.stdout}\n${waited.stderr}`);
    const result = (JSON.parse(waited.stdout) as { result?: unknown }).result;
    for (const line of await checkStepIn(world.paths, runId, world.projectDir, result)) t.diagnostic(line);
  });
});
