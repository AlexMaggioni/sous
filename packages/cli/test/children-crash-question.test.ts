// A helper's question that a crashed worker left, and the end of its parent's step in the resumed
// worker (DESIGN "Children"). The lead starts asker and sleeps in the same turn, so the turn has
// no journal row. Asker asks the person, and the worker dies. The resumed worker runs the lead's
// turn again. This time the lead starts no helper and reports working, and its step fails on its
// one turn, so asker's line never launches in that worker. The lead's step ends asker's line with
// parent_ended, and asker's question must leave the inbox with it.
//
// The script catches the lead's failure and runs a step that holds until its release file exists,
// so the test reads the inbox while the run is still open: a run that ends removes all its
// questions, and would hide a question the end of the lead's step did not withdraw.
//
// The runs are worker processes of their own on the fake programs in test/fakes. A rule keyed by a
// session's label answers its turns.

import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadRecord, type HomePaths } from "@sous-run/engine";
import { heldHome, json, until } from "./helpers/held.js";
import { killWorker } from "./helpers/worker.js";
import { sous } from "./sous.js";

for (const name of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_EXECUTABLE", "CODEX_PATH", "FAKE_VERSION"]) delete process.env[name];

const PERSON: NodeJS.ProcessEnv = {};
const ASK = "Start one helper named asker to find the file. Wait for it, then report done.";
const RELEASE = "release-after";
const WORKFLOWS = {
  crash: `export const meta = { name: 'crash', description: 'A lead whose helper asks, then a step after it', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 1, model: 'haiku' } } })
try {
  await lead.send(${JSON.stringify(ASK)}, { maxTurns: 1 })
} catch {}
const after = session({ label: 'after', model: 'claude/haiku' })
return await after.send('Finish up.')`,
};

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
/** A rule for the turns of the session or child with this label. */
const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });

/** The lead's first turn starts asker and sleeps for a minute; each later one reports working.
 *  Asker asks the person. The step after the lead holds until its release file exists. */
const ASKER_RULE = 2;
const RULES = [
  by("lead", { match: "^Start one helper named asker", times: 1, calls: [{ tool: "start", args: { name: "asker", prompt: "Find the file." } }], sleep: { ms: 60_000 }, answer: "Working." }),
  by("lead", { calls: [{ tool: "report", args: { status: "working" } }], answer: "Working." }),
  by("asker", { status: [{ status: "question", message: "Which file?" }] }),
  by("after", { hold: RELEASE, calls: [done("Finished.")], answer: "Finished." }),
];

/** asker's questions that `sous inbox --json` lists. */
async function askersQuestions(paths: HomePaths, runId: string): Promise<unknown[]> {
  const printed = await sous(paths, ["inbox", "--json"], { env: PERSON });
  assert.equal(printed.code, 0, printed.out);
  return (json(printed).questions as Array<{ runId: string; step?: string }>).filter((question) => question.runId === runId && question.step === "asker");
}

/** How many turns asker's program answered, by the fakes' log. */
function askerTurns(dir: string): number {
  const log = join(dir, "fake.log");
  const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { rule?: number }) : [];
  return lines.filter((line) => line.rule === ASKER_RULE).length;
}

/** The end lines of the run's child lines, as its folder keeps them. */
function endLines(paths: HomePaths, runId: string): Array<{ name: string; how: string }> {
  const file = join(paths.records, `${runId}.children.jsonl`);
  const entries = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { kind: string; name?: string; how?: string }) : [];
  return entries.filter((entry) => entry.kind === "end").map((entry) => ({ name: entry.name!, how: entry.how! }));
}

/** Whether a step of `sous show --json` with this label runs. */
async function runs(paths: HomePaths, runId: string, label: string): Promise<boolean> {
  const printed = await sous(paths, ["show", runId, "--json"], { env: PERSON });
  return printed.code === 0 && (json(printed).steps as Array<{ label: string; status: string }>).some((step) => step.label === label && step.status === "running");
}

/** The worker ended: it clears its pid last. */
const ended = (paths: HomePaths, runId: string) => loadRecord(paths, runId)?.pid === undefined;

describe("a helper's question after a crash", () => {
  it("leaves the inbox when the resumed lead's step ends the helper's line", { timeout: 120_000 }, async () => {
    const { paths, projectDir, dir } = heldHome(WORKFLOWS, RULES);
    const run = await sous(paths, ["run", "crash", "--json", "--project", projectDir], { env: PERSON });
    assert.equal(run.code, 0, run.out);
    const runId = json(run).runId as string;
    try {
      await until(async () => (await askersQuestions(paths, runId)).length === 1, "asker's question in the inbox");
      await killWorker({ paths }, runId);
      assert.equal((await askersQuestions(paths, runId)).length, 1, "the crash leaves asker's question");

      const resumed = await sous(paths, ["resume", runId, "--json"], { env: PERSON });
      assert.equal(resumed.code, 0, resumed.out);
      await until(() => runs(paths, runId, "after"), "the step after the lead");
      assert.deepEqual(endLines(paths, runId), [{ name: "asker", how: "parent_ended" }], "the lead's step ended asker's line");
      assert.equal(askerTurns(dir), 1, "asker ran in the first worker only");
      assert.deepEqual(await askersQuestions(paths, runId), [], "asker's question left the inbox with its line");
    } finally {
      writeFileSync(join(dir, RELEASE), "");
      if (!ended(paths, runId)) {
        await until(async () => ended(paths, runId), "the worker to end").catch(async () => {
          await sous(paths, ["stop", runId, "--json"], { env: PERSON });
        });
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
