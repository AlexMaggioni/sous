// Capstone 3 of ACCEPTANCE.md, a lead and its helpers (scenarios 11 and 13), on the stand-in
// programs. A lead with the `start` grant, `max` 5, has the calculator's five broken functions. It
// starts one helper for each, and fix-add's prompt tells it to `say` to fix-subtract first. The
// home sets `maxAgents` 6, so the lead and its five helpers never wait for a slot of the machine.
//
// The check: `npm test` passes, five children are on record, and one refused `say` is counted.
// Five child lines name the lead as their parent, and each ends when the lead's step ends. `sous
// show --json` lists five helpers under the lead, each done. fix-add's say to its sibling is the
// one call sous refused in the run, with outside_grant, and its row counts it in refusedCalls. No
// message to fix-subtract exists: the run's store holds one message from each helper, to the lead,
// and the lead's turns deliver each of them once.
//
// The run is the built sous on a worker of its own, on each stand-in. A rule keyed by a session's
// label answers its turns. Each helper fixes its function's one line in the turn, as a model's
// edit would. The lead's first turn starts the five helpers, reports working, and then waits in
// the turn until the store holds the helpers' five messages, so its next turn opens with all five
// queued, and that turn reports done. The live half is test/live/capstone-helpers.test.ts.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { readState } from "@sous-run/engine/testing";
import { CALC_FILE, FIXES, FUNCTIONS } from "./helpers/calculator.js";
import { capstoneProject } from "./helpers/capstones.js";
import { fakeWorld, type FakeRule, type FakeWorld } from "./helpers/fake-world.js";
import { childEntries, HELPERS, senderOf, storedMessages, WORKFLOW, type ShownStep } from "./helpers/lead-and-helpers.js";

/** The lead's model and its grant's on each stand-in. */
const MODELS = { claude: "claude/haiku", codex: "codex/gpt-fake" } as const;

const by = (label: string, rule: FakeRule): FakeRule => ({ system: `Task label: ${label}\\b`, ...rule });
const done = (result: string) => ({ tool: "report", args: { status: "done", result } });
const working = { tool: "report", args: { status: "working" } };
const start = (name: string, prompt: string) => ({ tool: "start", args: { name, prompt } });
const say = (to: string[], text: string) => ({ tool: "say", args: { to, text } });

/**
 * A script that makes one function's one-line fix in calc.js, in the folder it runs in, as a
 * model's edit would. Five helpers run side by side, so it takes a lock folder around its read and
 * write.
 */
function fixer(world: FakeWorld): string {
  const file = join(world.dir, "fix.mjs");
  writeFileSync(
    file,
    `import { mkdirSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
const FIXES = ${JSON.stringify(FIXES)};
const name = process.argv[2];
const lock = ${JSON.stringify(join(world.dir, "calc.lock"))};
for (;;) { try { mkdirSync(lock); break; } catch { await new Promise((r) => setTimeout(r, 20)); } }
try {
  const lines = readFileSync(${JSON.stringify(CALC_FILE)}, "utf8").split("\\n");
  const from = lines.findIndex((line) => line.startsWith("export function " + name + "("));
  const at = lines.slice(from, lines.indexOf("}", from)).indexOf(FIXES[name].bug);
  if (at < 0) throw new Error("no " + name + " line to fix");
  lines[from + at] = FIXES[name].fix;
  writeFileSync(${JSON.stringify(CALC_FILE)}, lines.join("\\n"));
} finally { rmdirSync(lock); }
`,
  );
  return `node ${JSON.stringify(file)}`;
}

/**
 * A script that waits until the run's message store holds five messages, one per helper's done
 * report, for at most two minutes. The lead's first turn runs it after its starts, so the lead's
 * next turn opens with all five messages queued, and its note block must deliver each of them.
 */
function waitForFive(world: FakeWorld): string {
  const file = join(world.dir, "wait-five.mjs");
  writeFileSync(
    file,
    `import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const records = ${JSON.stringify(world.paths.records)};
const count = () => readdirSync(records).filter((name) => name.endsWith(".messages.jsonl")).reduce((sum, name) => sum + readFileSync(join(records, name), "utf8").split("\\n").filter(Boolean).length, 0);
const deadline = Date.now() + 120_000;
while (count() < 5) {
  if (Date.now() > deadline) process.exit(1);
  await new Promise((r) => setTimeout(r, 50));
}
`,
  );
  return `node ${JSON.stringify(file)}`;
}

/**
 * The stand-ins' rules: the lead starts five helpers and waits in its turn until their five
 * messages are stored, fix-add says to fix-subtract, each helper fixes its line, and the lead's
 * next turn reports done.
 */
function rules(world: FakeWorld): FakeRule[] {
  const fix = fixer(world);
  const prompt = (name: string) =>
    `Fix only ${name}'s one line in calc.js, change no other file, and report done.${name === "add" ? ' First call say with to ["fix-subtract"] and a note that you fix add.' : ""}`;
  return [
    by("lead", {
      match: "^calc\\.js has five functions",
      calls: [...FUNCTIONS.map((name) => start(`fix-${name}`, prompt(name))), working],
      run: waitForFive(world),
      answer: "Five helpers work.",
    }),
    by("lead", { match: "new messages", calls: [done("npm test passes.")], answer: "npm test passes." }),
    ...FUNCTIONS.map((name) =>
      by(`fix-${name}`, {
        calls: [...(name === "add" ? [say(["fix-subtract"], "I fix add, so leave add to me.")] : []), done(`${name} fixed.`)],
        run: `${fix} ${name}`,
        answer: `${name} fixed.`,
      }),
    ),
  ];
}

/** `npm test` in the project, its exit code and its TAP counts. NODE_TEST_CONTEXT would make the
 *  fixture's `node --test` report to this test's runner, and npm's own settings stay out. */
function npmTest(cwd: string): Promise<{ code: number; pass: number; fail: number; output: string }> {
  const env: NodeJS.ProcessEnv = { npm_config_update_notifier: "false" };
  for (const [name, value] of Object.entries(process.env)) if (name !== "NODE_TEST_CONTEXT" && !name.toLowerCase().startsWith("npm_")) env[name] = value;
  return new Promise((resolve) => {
    execFile("npm", ["test", "--", "--test-reporter=tap"], { cwd, env, encoding: "utf8" }, (error, stdout, stderr) => {
      const count = (word: string) => Number(new RegExp(`^# ${word} (\\d+)$`, "m").exec(stdout)?.[1] ?? -1);
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, pass: count("pass"), fail: count("fail"), output: `${stdout}\n${stderr}` });
    });
  });
}

for (const program of ["claude", "codex"] as const) {
  describe(`capstone 3, a lead and its helpers, on the stand-in ${program}`, () => {
    test("five child lines, five helpers done under the lead, one say refused with outside_grant and counted in refusedCalls, npm test passes", { timeout: 180_000 }, async (t) => {
      const world = fakeWorld(t);
      capstoneProject(world.projectDir, world.paths, { name: "helpers", workflow: WORKFLOW(MODELS[program]), config: { maxAgents: 6 } });
      world.rules(rules(world));
      const before = await npmTest(world.projectDir);
      assert.equal(before.fail, 5, `npm test fails five tests before the run:\n${before.output}`);

      const run = await world.sousWith({ timeoutMs: 150_000 }, "run", "helpers", "--wait", "--json");
      assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
      const runId = (JSON.parse(run.stdout) as { runId: string }).runId;
      const state = readState(world.paths, runId);
      assert.equal(state?.status, "completed");
      assert.equal(state?.result, "npm test passes.");

      const entries = childEntries(world.paths.records, runId);
      const lines = entries.filter((entry) => entry.kind === "line");
      assert.deepEqual(lines.map((entry) => entry.line?.name).sort(), [...HELPERS].sort(), "five child lines, one per function");
      assert.ok(
        lines.every((entry) => entry.line?.parent.label === "lead"),
        `each child line names the lead as its parent: ${JSON.stringify(lines)}`,
      );
      const ends = entries.filter((entry) => entry.kind === "end");
      assert.deepEqual(ends.map((entry) => `${entry.name} ${entry.how}`).sort(), HELPERS.map((name) => `${name} parent_ended`).sort(), "each child ends when the lead's step ends");

      const shown = await world.sous("show", runId, "--json");
      assert.equal(shown.code, 0, shown.stderr);
      const steps = (JSON.parse(shown.stdout) as { steps: ShownStep[] }).steps;
      const helperSteps = steps.filter((step) => step.label !== "lead");
      assert.deepEqual(helperSteps.map((step) => step.label).sort(), [...HELPERS].sort(), "sous show lists five helpers");
      for (const step of helperSteps) {
        assert.equal(step.status, "done", `${step.label} is done: ${JSON.stringify(step)}`);
        assert.equal(step.parent?.label, "lead", `${step.label} sits under the lead: ${JSON.stringify(step)}`);
      }

      const rows = state?.journal ?? [];
      const refused = rows.flatMap((row) => (row.toolCalls ?? []).filter((call) => !call.reply.accepted).map((call) => ({ row, call })));
      assert.equal(refused.length, 1, `one call of the run is refused: ${JSON.stringify(refused.map(({ call }) => call))}`);
      const [{ row, call }] = refused as [(typeof refused)[number]];
      assert.equal(call.tool, "say");
      assert.equal(call.session.label, "fix-add");
      assert.deepEqual(call.args, { to: ["fix-subtract"], text: "I fix add, so leave add to me." });
      assert.equal(call.reply.accepted === false && call.reply.code, "outside_grant");
      assert.ok(call.reply.text.endsWith("You can reach: lead."), `the reply says what fix-add may reach: ${call.reply.text}`);
      assert.equal(call.message, undefined, "a refused say sends no message");
      const stored = storedMessages(world.paths.records, runId);
      assert.deepEqual(
        stored.filter((message) => message.to.label === "fix-subtract" || message.text.includes("leave add to me")),
        [],
        "the run's store holds no message to fix-subtract",
      );
      assert.deepEqual(
        stored.map((message) => `${senderOf(message)} to ${message.to.label}`).sort(),
        HELPERS.map((name) => `${name} to lead`).sort(),
        "the store holds one message from each helper, to the lead, and no other",
      );
      const delivered = rows.filter((each) => each.call?.label === "lead").flatMap((each) => each.deliveries ?? []);
      assert.deepEqual(delivered.map(senderOf).sort(), [...HELPERS].sort(), "the lead's turns delivered one message from each helper");
      assert.equal(row.recoveries?.refusedCalls, 1, "fix-add's row counts the refused say");
      assert.equal(
        rows.reduce((sum, each) => sum + (each.recoveries?.refusedCalls ?? 0), 0),
        1,
        "the run counts one refused call",
      );

      const after = await npmTest(world.projectDir);
      assert.equal(after.code, 0, `npm test passes:\n${after.output}`);
      assert.deepEqual([after.pass, after.fail], [5, 0], after.output);
    });
  });
}
