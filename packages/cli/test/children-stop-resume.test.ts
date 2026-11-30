// A run paused on a lead that waits for its helpers, through `sous stop --step lead`, and then
// resumed (DESIGN "Children"). The pause ends no child, so each helper's line has no end. The resumed
// worker replays the lead's turn that started them and runs each helper again, once. Their done
// messages reach the lead, and the end of the lead's step writes each helper's end line. fix-add is
// let go before the resume and fix-subtract only once the lead has read fix-add's message, so the
// lead reads them in two turns, in that order, and reports done after the second.
//
// The runs are worker processes of their own on the fake programs in test/fakes. A helper holds its
// turn until a file next to the fakes' log exists, or until its turn is stopped.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadRecord, type HomePaths } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { heldHome, json, until } from "./helpers/held.js";
import { sous } from "./sous.js";

for (const name of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_EXECUTABLE", "CODEX_PATH", "FAKE_VERSION"]) delete process.env[name];

const PERSON: NodeJS.ProcessEnv = {};
const HELPERS = ["fix-add", "fix-subtract"];
const WORKFLOWS = {
  helpers: `export const meta = { name: 'helpers', description: 'A lead and its helpers', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 2, model: 'haiku' } } })
return await lead.send('Start the helpers, wait for both, then report done.')`,
};

const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
/** A rule for the turns of the session or child with this label. */
const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });

/** The lead starts both helpers and waits. Its turn with fix-subtract's message reports done, and a
 *  turn with other messages works on. Each helper holds its turn until its release file exists,
 *  then reports done. */
const RULES = [
  by("lead", { match: "From fix-subtract", calls: [done("Both fixed.")], answer: "Both fixed." }),
  by("lead", { match: "new messages", calls: [{ tool: "report", args: { status: "working" } }], answer: "Working." }),
  by("lead", {
    match: "^Start the helpers",
    calls: [
      { tool: "start", args: { name: "fix-add", prompt: "Fix add in calc.js." } },
      { tool: "start", args: { name: "fix-subtract", prompt: "Fix subtract in calc.js." } },
      { tool: "report", args: { status: "working" } },
    ],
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

/** The fakes' turn lines of the session or child with this label. */
function turnsOf(dir: string, label: string): Array<{ prompt?: string }> {
  const log = join(dir, "fake.log");
  const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { prompt?: string; appendSystemPrompt?: string | null; developerInstructions?: string | null }) : [];
  return lines.filter((line) => line.prompt !== undefined && new RegExp(`Task label: ${label}\\b`).test(line.appendSystemPrompt ?? line.developerInstructions ?? ""));
}

/** The end lines of the run's child lines, as its folder keeps them. */
function endLines(paths: HomePaths, runId: string): Array<{ name: string; how: string }> {
  const file = join(paths.records, `${runId}.children.jsonl`);
  const entries = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { kind: string; name?: string; how?: string }) : [];
  return entries.filter((entry) => entry.kind === "end").map((entry) => ({ name: entry.name!, how: entry.how! }));
}

describe("a run paused on a lead that waits for its helpers", () => {
  it("sous resume runs each helper again once, the lead reads both results, and the end of the lead's step writes both end lines", { timeout: 120_000 }, async () => {
    const { paths, projectDir, dir } = heldHome(WORKFLOWS, RULES);
    const run = await sous(paths, ["run", "helpers", "--json", "--project", projectDir], { env: PERSON });
    assert.equal(run.code, 0, run.out);
    const runId = json(run).runId as string;
    try {
      await until(async () => {
        const { steps } = await show(paths, runId);
        return stepNamed(steps, "lead")?.status === "done" && HELPERS.every((label) => stepNamed(steps, label)?.status === "running");
      }, "both helpers to work while the lead waits");
      const stopped = await sous(paths, ["stop", runId, "--step", "lead", "--json"], { env: PERSON });
      assert.equal(stopped.code, 0, stopped.out);
      await until(async () => ended(paths, runId), "the stopped worker to end");
      const paused = await show(paths, runId);
      assert.deepEqual([paused.status, paused.pauseReason], ["paused", "step_stopped"], JSON.stringify(paused));
      assert.deepEqual(endLines(paths, runId), [], "a pause ends no child, for a resume");

      const before = Object.fromEntries(["lead", ...HELPERS].map((label) => [label, turnsOf(dir, label).length]));
      writeFileSync(join(dir, "release-fix-add"), "");
      const resumed = await sous(paths, ["resume", runId, "--json"], { env: PERSON });
      assert.equal(resumed.code, 0, resumed.out);
      await until(async () => turnsOf(dir, "lead").length > before.lead!, "the lead's turn with fix-add's message");
      writeFileSync(join(dir, "release-fix-subtract"), "");
      await until(async () => ended(paths, runId), "the resumed worker to end");

      const state = readState(paths, runId);
      assert.equal(state?.status, "completed", JSON.stringify(await show(paths, runId)));
      for (const label of HELPERS) assert.equal(turnsOf(dir, label).length - before[label]!, 1, `${label} ran again once after the resume`);
      assert.equal(turnsOf(dir, "lead").length - before.lead!, 2, "the lead's turn that started the helpers replays, and only its two turns with their messages run");
      const rows = (state?.journal ?? []).filter((row) => row.call?.label === "lead").sort((a, b) => a.index - b.index);
      const heard = rows.flatMap((row) => row.deliveries ?? []).flatMap((message) => (message.from.kind === "child" ? [`${message.from.session.label} ${message.from.event}`] : []));
      assert.deepEqual(heard, ["fix-add done", "fix-subtract done"], "the lead read each helper's result once, in the order they came");
      assert.deepEqual(
        endLines(paths, runId).sort((a, b) => a.name.localeCompare(b.name)),
        HELPERS.map((name) => ({ name, how: "parent_ended" })),
        "the end of the lead's step ended both helpers",
      );
    } finally {
      for (const label of HELPERS) writeFileSync(join(dir, `release-${label}`), "");
      if (!ended(paths, runId)) {
        await sous(paths, ["stop", runId, "--json"], { env: PERSON });
        await until(async () => ended(paths, runId), "the stopped worker to end").catch(() => {});
      }
    }
  });
});
