// Scenario 12 of ACCEPTANCE.md, children and their limits, through sous. A lead with
// `start: { max: 1, model: "haiku" }` calls start twice at once, then once with model opus. Its
// worker process is killed after the first child's line is written, before that child launches,
// and `sous resume` goes on. The lead's turn runs again, as the turn that was cut off goes on in its
// session: its start with the same name gives the same child back, the second start is refused for max and the third for its model, and the run
// has one child.
//
// The first worker is a process of its own on the fake programs in test/fakes (fixtures/child-line-crash.ts).
// The resumed worker runs in this process, on the same fakes.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { PERSON, createRun, inProcess } from "@sous-run/engine/testing";
import { heldHome, json } from "./helpers/held.js";
import { sous } from "./sous.js";

for (const name of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_EXECUTABLE", "CODEX_PATH", "FAKE_VERSION"]) delete process.env[name];

const WORKFLOWS = {
  team: `export const meta = { name: 'team', description: 'a lead and its helpers', place: 'none' }
const lead = session({ label: 'lead', model: 'claude/haiku', can: { start: { max: 1, model: 'haiku' } } })
return await lead.send('Start the helpers.')`,
};

/** A rule for the turns of the session or child with this label. */
const by = (label: string, rule: object) => ({ system: `Task label: ${label}\\b`, ...rule });
const start = (name: string, prompt: string, model?: string) => ({ tool: "start", args: { name, prompt, ...(model === undefined ? {} : { model }) } });
const done = (result: string) => ({ tool: "report", args: { status: "done", result } });

/**
 * The lead's turn starts its helpers. The resumed worker goes on in the turn that was cut off, in
 * its session, with "Continue the task.", and the lead, which never saw a reply, starts them again.
 */
const RULES = [
  by("A", { calls: [done("A done.")], answer: "A done." }),
  by("lead", { match: "new messages", calls: [done("A came back.")], answer: "A came back." }),
  by("lead", { match: "Start the helpers|Continue the task", calls: [start("A", "Do A."), start("B", "Do B."), start("C", "Do C.", "opus"), { tool: "report", args: { status: "working" } }], answer: "Working." }),
];

interface LogLine {
  outcome?: string;
  appendSystemPrompt?: string | null;
  developerInstructions?: string | null;
  calls?: Array<{ tool: string; args: { name?: string }; reply?: { text?: string; isError?: boolean } }>;
}

/** The fakes' turn lines of the session or child with this label. */
function turnsOf(dir: string, label: string): LogLine[] {
  const log = join(dir, "fake.log");
  const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as LogLine) : [];
  return lines.filter((line) => line.outcome !== undefined && new RegExp(`Task label: ${label}\\b`).test(line.appendSystemPrompt ?? line.developerInstructions ?? ""));
}

describe("scenario 12: children and their limits", () => {
  it("lead with max 1 and haiku calls start twice at once and once with opus; the worker is killed after the first line; after sous resume the second and third replies name the limit, the same name gives the same child back, and the run has one child", { timeout: 120_000 }, async () => {
    const { paths, projectDir, dir } = heldHome(WORKFLOWS, RULES);
    const record = createRun(paths, { who: PERSON, workflow: "team", projectDir, inputs: {} });
    const worker = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "fixtures", "child-line-crash.ts"), paths.home, record.runId], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    worker.stdout.on("data", (chunk: Buffer) => (out += chunk.toString("utf8")));
    worker.stderr.on("data", (chunk: Buffer) => (err += chunk.toString("utf8")));
    const [code, signal] = (await once(worker, "exit")) as [number | null, string | null];
    assert.equal(signal, "SIGKILL", `the worker killed itself: code ${code}, stdout ${out}, stderr ${err}`);
    assert.equal(out, "LINE_WRITTEN A\n", "the worker died after A's line, before any other start");

    const workers = inProcess({});
    const resumed = await sous(paths, ["resume", record.runId], { launch: workers.launch });
    assert.equal(resumed.code, 0, resumed.out);
    const ended = await workers.ended(record.runId);
    assert.equal(ended?.status, "completed", JSON.stringify(ended?.logs));
    assert.equal(ended?.result, "A came back.");

    // The lead's turn that ran again, after the resume: each of its starts got a reply.
    const answered = turnsOf(dir, "lead").filter((line) => (line.calls ?? []).some((call) => call.tool === "start" && call.reply?.text !== undefined && call.reply.isError !== undefined));
    assert.equal(answered.length, 1, `the lead's turn ran again once: ${JSON.stringify(answered)}`);
    const replies = (answered[0]!.calls ?? []).filter((call) => call.tool === "start").map((call) => call.reply);
    assert.match(replies[0]?.text ?? "", /^A is your helper already/, "the same name gives the same child back");
    assert.notEqual(replies[0]?.isError, true);
    assert.equal(replies[1]?.isError, true, `B is refused: ${replies[1]?.text}`);
    assert.match(replies[1]?.text ?? "", /lets 1 helper of yours run at one time/, "B's reply names the limit");
    assert.equal(replies[2]?.isError, true, `C is refused: ${replies[2]?.text}`);
    assert.match(replies[2]?.text ?? "", /only the model haiku, not opus/, "C's reply names the model");

    assert.equal(turnsOf(dir, "A").length, 1, "A ran once");
    assert.deepEqual(turnsOf(dir, "B"), [], "B never ran");
    assert.deepEqual(turnsOf(dir, "C"), [], "C never ran");
    const show = json(await sous(paths, ["show", record.runId, "--json"]));
    const labels = (show.steps as Array<{ label: string }>).map((step) => step.label);
    assert.deepEqual(labels.filter((label) => label === "A" || label === "B" || label === "C"), ["A"], `the run has one child: ${JSON.stringify(labels)}`);
  });
});
