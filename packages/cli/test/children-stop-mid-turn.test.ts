// `sous stop --step lead` while the lead's turn still runs, after it started two helpers and
// reported working (DESIGN "Children", the second run of scenario 11 in ACCEPTANCE.md). The lead
// does not end its turn: it sleeps in it, as Codex's clock.sleep does. The stop stops the lead and
// both helpers. The run pauses with step_stopped and no step runs. A pause ends no child, so no
// helper's line has an end and a resume can run them again. The three programs are gone.
//
// The run is a worker process of its own on the fake programs in test/fakes. A rule keyed by a
// session's label answers its turns. A helper holds its turn until a file next to the fakes' log
// exists, which this test never writes, or until its turn is stopped.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadRecord, type HomePaths } from "@sous-run/engine";
import { heldHome, json, until } from "./helpers/held.js";
import { sous } from "./sous.js";

for (const name of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_EXECUTABLE", "CODEX_PATH", "FAKE_VERSION"]) delete process.env[name];

const PERSON: NodeJS.ProcessEnv = {};
const HELPERS = ["fix-add", "fix-subtract"];
const PROMPT = "Start one helper named fix-add to fix add and one named fix-subtract to fix subtract. Wait for both, then report done.";
const WORKFLOWS = {
  helpers: `export const meta = { name: 'helpers', description: 'A lead and its helpers', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 2, model: 'haiku' } } })
return await lead.send(${JSON.stringify(PROMPT)})`,
};

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
/** A rule for the turns of the session or child with this label. */
const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });

/** The lead starts both helpers, reports working, and then sleeps in the same turn for a minute.
 *  Each helper holds its turn until its release file exists. */
const RULES = [
  by("lead", {
    match: "^Start one helper",
    calls: [
      { tool: "start", args: { name: "fix-add", prompt: "Fix add in calc.js." } },
      { tool: "start", args: { name: "fix-subtract", prompt: "Fix subtract in calc.js." } },
      { tool: "report", args: { status: "working" } },
    ],
    sleep: { ms: 60_000 },
    answer: "Working.",
  }),
  ...HELPERS.map((label) => by(label, { hold: `release-${label}`, calls: [done(`${label} done.`)], answer: `${label} done.` })),
];

interface ShownStep {
  label: string;
  status: string;
}

/** What `sous show --json` gives of the run. */
async function show(paths: HomePaths, runId: string): Promise<{ status: string; pauseReason?: string; steps: ShownStep[] }> {
  const printed = await sous(paths, ["show", runId, "--json"], { env: PERSON });
  assert.equal(printed.code, 0, printed.out);
  return json(printed) as { status: string; pauseReason?: string; steps: ShownStep[] };
}

/** The last step `sous show --json` lists with this label. */
const stepNamed = (steps: ShownStep[], label: string) => steps.filter((step) => step.label === label).at(-1);

/** The worker ended: it clears its pid last. */
const ended = (paths: HomePaths, runId: string) => loadRecord(paths, runId)?.pid === undefined;

/** The fakes' log lines. */
function fakeLines(dir: string): Array<Record<string, unknown>> {
  const log = join(dir, "fake.log");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>) : [];
}

/** The end lines of the run's child lines, as its folder keeps them. */
function endLines(paths: HomePaths, runId: string): Array<{ name: string; how: string }> {
  const file = join(paths.records, `${runId}.children.jsonl`);
  const entries = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { kind: string; name?: string; how?: string }) : [];
  return entries.filter((entry) => entry.kind === "end").map((entry) => ({ name: entry.name!, how: entry.how! }));
}

/** The processes under `root` that run the fake claude, as `ps` lists them now. */
function fakeClaudesUnder(root: number): number[] {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,command="], { encoding: "utf8" })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((match) => match !== null)
    .map(([, pid, ppid, command]) => ({ pid: Number(pid), ppid: Number(ppid), command: command! }));
  const under = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of rows) if (under.has(row.ppid) && !under.has(row.pid)) (under.add(row.pid), (grew = true));
  }
  return rows.filter((row) => under.has(row.pid) && /test\/fakes\/claude\b/.test(row.command)).map((row) => row.pid);
}

/** Whether a process of this pid runs. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("sous stop --step lead while the lead's turn still runs", () => {
  it("stops the lead and both helpers: the run pauses with step_stopped, no step runs, no helper's line ends, and their programs are gone", { timeout: 120_000 }, async () => {
    const { paths, projectDir, dir } = heldHome(WORKFLOWS, RULES);
    const run = await sous(paths, ["run", "helpers", "--json", "--project", projectDir], { env: PERSON });
    assert.equal(run.code, 0, run.out);
    const runId = json(run).runId as string;
    try {
      // The lead's turn line comes once its calls are made, and its sleep then starts.
      await until(async () => fakeLines(dir).some((line) => line.prompt === PROMPT && Array.isArray(line.calls)), "the lead's calls");
      await until(async () => {
        const { steps } = await show(paths, runId);
        return ["lead", ...HELPERS].every((label) => stepNamed(steps, label)?.status === "running");
      }, "both helpers to work while the lead's turn runs");
      const worker = loadRecord(paths, runId)?.pid;
      assert.ok(worker, "the run has a worker");
      const programs = fakeClaudesUnder(worker);
      assert.equal(programs.length, 3, `the lead's and both helpers' programs run: ${JSON.stringify(programs)}`);

      const stopped = await sous(paths, ["stop", runId, "--step", "lead", "--json"], { env: PERSON });
      assert.equal(stopped.code, 0, stopped.out);
      assert.equal(json(stopped).stopping, true, stopped.out);
      await until(async () => ended(paths, runId), "the stopped worker to end");

      const shown = await show(paths, runId);
      assert.deepEqual([shown.status, shown.pauseReason], ["paused", "step_stopped"], JSON.stringify(shown));
      assert.deepEqual(shown.steps.filter((step) => step.status === "running"), [], `no step runs: ${JSON.stringify(shown.steps)}`);
      assert.deepEqual(endLines(paths, runId), [], "a pause ends no child, for a resume");
      assert.deepEqual(programs.filter(alive), [], "the lead's and the helpers' programs are gone");
    } finally {
      for (const label of HELPERS) writeFileSync(join(dir, `release-${label}`), "");
      if (!ended(paths, runId)) {
        await sous(paths, ["stop", runId, "--json"], { env: PERSON });
        await until(async () => ended(paths, runId), "the stopped worker to end").catch(() => {});
      }
    }
  });
});
