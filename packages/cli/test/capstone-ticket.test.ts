// Capstone 1, ticket to pull request, on the stand-in programs. The person turns on the trigger of
// the workflow ticket, which watches a board file through the fake source board.mjs. A ticket that
// says add subtracts lands on the board, and the next round of the service starts one run for it.
// An implementer session on Claude fixes the line and adds no test. A reviewer on Codex answers
// fix, since the change has no test, and the same implementer session gets its notes and adds a
// test. The reviewer then answers ship, and a code step writes pull-request.json beside the board
// file with the run's branch. The run's worktree commits what is left when the run ends, so the
// branch sous/<run> holds the fix.
//
// The test calls the service's round itself, as trigger.test.ts does, with a launcher that starts
// each worker as a process of its own on the stand-ins. The other four functions of the fixture
// are fixed in the project before the run, so `npm test` on the branch tests the ticket's one-line
// fix. The stand-ins' rules make the edits: the implementer's first turn fixes add, its fix turn
// appends a test of add, and the reviewer answers fix once and then ship.
//
// Scenario 5 is the reviewer's step, the one with a schema: each of its results is the result of
// the last accepted report of its turn, and what sous sent the program carries no output schema.
// The run's record has the prompt as written and the schema only as text in the note, and the
// stand-in codex logged no output schema.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { listClaims, listRecords, previewOn, workerProcess, type Launcher } from "@sous-run/engine";
import { readState, round } from "@sous-run/engine/testing";
import { cliFile } from "../src/cli.js";
import { applyFix, FIXES, FUNCTIONS } from "./helpers/calculator.js";
import { capstoneProject } from "./helpers/capstones.js";
import { fakeWorld, type FakeRule, type FakeWorld } from "./helpers/fake-world.js";
import { turnsOf } from "./helpers/live-run.js";
import { sentCalls } from "./helpers/sent.js";

/** capstones/1.js of the engine protocol's proofs, as written there. BOARD_FILE is the board's full path. */
const WORKFLOW = `export const meta = {
  name: "ticket",
  description: "Fix a bug ticket from the board, have the other program review it, and open a pull request",
  on: { source: "board", watch: { file: "BOARD_FILE", label: "bug" }, every: "30s" },
  place: "worktree",
}

// Capstone 1, ticket to pull request. BOARD_FILE is the full path of the board's JSON file, which
// the trigger watches through .sous/sources/board.mjs. Put it in before you turn the trigger on.
// The pull request is pull-request.json beside the board file.

const ticket = args.event.text.title
const implementer = session({ label: "implementer", model: "claude/haiku", effort: "low" })
await implementer.send(\`A ticket from the board says:\\n\${ticket}\\n\\nFix the one line of calc.js that holds this bug. Add no test, and commit nothing.\`)

const verdict = {
  type: "object",
  properties: { next: { type: "string", enum: ["fix", "ship"] }, notes: { type: "string" } },
  required: ["next", "notes"],
  additionalProperties: false,
}
let review
for (let round = 1; round <= 3; round++) {
  review = await agent(
    'Review the change in this folder that is not committed yet: run git status and git diff. When the change adds no test, answer next "fix", with notes that ask for a test of the fixed function. Else answer next "ship".',
    { label: "reviewer", model: "codex/gpt-6-luna", effort: "low", schema: verdict },
  )
  if (review.next === "ship") break
  await implementer.send(\`The reviewer answered fix. Do what its notes ask, a new test included, and commit nothing:\\n\${review.notes}\`, { label: "fix" })
}
if (review.next !== "ship") throw new Error(\`the reviewer still answers fix after 3 rounds: \${review.notes}\`)

const branch = (await sh("git rev-parse --abbrev-ref HEAD", { label: "branch" })).stdout.trim()
const pullRequest = { branch, base: "main", title: \`Fix: \${ticket}\`, ticket: args.event.url }
await js('require("node:fs").writeFileSync(input.file, JSON.stringify(input.pullRequest, null, 2) + "\\\\n")', { file: "BOARD_FILE".replace(/[^/]*$/, "pull-request.json"), pullRequest }, { label: "pull request" })
return pullRequest
`;

const SOURCE = join(import.meta.dirname, "fixtures", "sources", "board.mjs");
const TICKET = { id: 7, label: "bug", title: "add subtracts: add(2, 3) gives -1, not 5" };
const NOTES = "Add a test of add with negative numbers.";
const ADDED_TEST = 'test("add takes negative numbers", () => {\n  assert.equal(add(-2, -3), -5);\n});\n';
/** The reviewer's prompt and schema, as the workflow writes them. */
const REVIEW = 'Review the change in this folder that is not committed yet: run git status and git diff. When the change adds no test, answer next "fix", with notes that ask for a test of the fixed function. Else answer next "ship".';
const VERDICT = {
  type: "object",
  properties: { next: { type: "string", enum: ["fix", "ship"] }, notes: { type: "string" } },
  required: ["next", "notes"],
  additionalProperties: false,
};
/** The words that put a step's schema in its turn's note (WORDS.schemaNote in the engine). */
const SCHEMA_NOTE = "The result of mcp__sous__report must fit this JSON schema:";

// A stand-in's edit is a node one-liner in the program's folder, as a model's Bash call would be.
const edit = (code: string) => `node -e ${JSON.stringify(code)}`;
const RULES: FakeRule[] = [
  { match: "A ticket from the board says", program: "claude", run: edit(`const fs=require("fs");fs.writeFileSync("calc.js",fs.readFileSync("calc.js","utf8").replace(${JSON.stringify(FIXES.add.bug)},${JSON.stringify(FIXES.add.fix)}))`) },
  { match: "The reviewer answered fix", program: "claude", run: edit(`require("fs").appendFileSync("calc-test.js",${JSON.stringify(`\n${ADDED_TEST}`)})`) },
  { match: "Review the change", program: "codex", times: 1, answer: { next: "fix", notes: NOTES } },
  { match: "Review the change", program: "codex", answer: { next: "ship", notes: "The fix has its test." } },
];

/** The project, with the capstone's workflow on a board file in the world's folder, and the four other bugs fixed. */
function ticketWorld(t: { after(fn: () => void): void }) {
  const world = fakeWorld(t, { rules: RULES });
  const board = join(world.dir, "board.json");
  const save = (items: unknown[]) => writeFileSync(board, JSON.stringify({ items }));
  save([]);
  capstoneProject(world.projectDir, world.paths, { name: "ticket", workflow: WORKFLOW.replaceAll('"BOARD_FILE"', JSON.stringify(board)) });
  for (const name of FUNCTIONS.filter((name) => name !== "add")) applyFix(world.projectDir, name);
  world.git("commit", "--quiet", "-am", "Fix all but add");
  mkdirSync(join(world.projectDir, ".sous", "sources"), { recursive: true });
  copyFileSync(SOURCE, join(world.projectDir, ".sous", "sources", "board.mjs"));
  return { world, board, save };
}

/** Starts each worker as sous does, a process of its own, with the world's stand-ins in its environment. */
function workers(world: FakeWorld): Launcher {
  const start = workerProcess(cliFile);
  return (paths, runId, mode) => {
    const saved = { ...process.env };
    try {
      for (const name of ["NODE_TEST_CONTEXT", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID"]) delete process.env[name];
      Object.assign(process.env, { FAKE_LOG: world.logFile, FAKE_RULES: join(world.dir, "rules.json") });
      start(paths, runId, mode);
    } finally {
      for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
      Object.assign(process.env, saved);
    }
  };
}

/** `npm test` in a checkout of `branch`, apart from the project. */
function npmTestOn(world: FakeWorld, branch: string): { code: number | null; out: string } {
  const dir = join(mkdtempSync(join(world.dir, "branch-")), "checkout");
  world.git("worktree", "add", "--quiet", "--detach", dir, branch);
  try {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const ran = spawnSync("npm", ["test"], { cwd: dir, env, encoding: "utf8" });
    return { code: ran.status, out: `${ran.stdout}${ran.stderr}` };
  } finally {
    world.git("worktree", "remove", "--force", dir);
  }
}

describe("capstone 1, ticket to pull request, on the stand-ins", () => {
  it("a ticket on the board starts one run with one claim; the reviewer answers fix once, then ship; the same implementer session gets the notes; pull-request.json names sous/<run> and that branch's calc.js adds", async (t) => {
    const { world, save } = ticketWorld(t);
    const launch = workers(world);
    let clock = Date.now();
    const tick = () => round(world.paths, { launch, tell: () => {}, now: new Date((clock += 10 * 60_000)) });

    // The person turns the trigger on with the terms they read. Turning it on polls the board
    // once, and that poll notes where the board stands.
    const { terms } = previewOn(world.paths, { workflow: "ticket", projectDir: world.projectDir });
    const on = await world.sous("trigger", "on", "ticket", "--terms", terms, "--json");
    assert.equal(on.code, 0, `${on.stdout}\n${on.stderr}`);
    assert.deepEqual((await tick()).started, [], "a round before the ticket lands starts nothing");

    save([TICKET]);
    const started = (await tick()).started;
    assert.equal(started.length, 1, `one run for the ticket: ${started.join(", ")}`);
    assert.deepEqual((await tick()).started, [], "a later round starts nothing more for the same ticket");

    const records = listRecords(world.paths);
    assert.equal(records.length, 1, "one run id");
    const runId = records[0]!.runId;
    const waited = await world.sousWith({ timeoutMs: 120_000 }, "wait", runId, "--json");
    assert.equal(waited.code, 0, `the run completes: ${waited.stdout}\n${waited.stderr}\n${readFileSync(join(world.paths.logs, `${runId}.log`), "utf8")}`);

    const claims = listClaims(world.paths);
    assert.deepEqual(
      claims.map((claim) => [claim.key, claim.runId, claim.again.length]),
      [[`board/item/${TICKET.id}`, runId, 0]],
      "one claim, for the ticket, naming the one run",
    );

    const state = readState(world.paths, runId)!;
    const reviews = turnsOf(state, "reviewer").map((turn) => (turn.result as { result?: { next?: string } }).result?.next);
    assert.deepEqual(reviews, ["fix", "ship"], "the reviewer answers fix once, then ship");

    // Scenario 5, on the reviewer's step: its result is its last accepted report's result, and
    // the schema went to the program only as text in the note.
    assert.ok(WORKFLOW.includes(`'${REVIEW}'`), "the workflow has the reviewer's prompt as REVIEW");
    const reviewerRows = (state.journal ?? []).filter((row) => row.call?.kind === "agent" && row.call.label === "reviewer");
    assert.equal(reviewerRows.length, 2, "two reviewer rows");
    for (const row of reviewerRows) {
      const reports = (row.toolCalls ?? []).filter((call) => call.tool === "report" && call.subagent === undefined && call.reply.accepted);
      assert.ok(reports.length > 0, `reviewer call ${row.index} made an accepted report`);
      const last = reports.at(-1)!.args as { status?: unknown; result?: unknown };
      assert.equal(last.status, "done", `reviewer call ${row.index}'s last accepted report is done`);
      assert.deepEqual((row.result as { result?: unknown }).result, last.result, `reviewer call ${row.index}'s result is its last report's result`);
    }
    const sent = sentCalls(world.paths, runId).filter((call) => call.label === "reviewer");
    assert.equal(sent.length, 2, "sous sent the reviewer two calls");
    for (const call of sent) {
      assert.equal(call.prompt, REVIEW, `reviewer call ${call.index} has the prompt as written`);
      assert.ok(call.note?.includes(`${SCHEMA_NOTE} ${JSON.stringify(VERDICT)}`), `reviewer call ${call.index} has the schema as text in its note:\n${call.note}`);
    }

    const turns = world.log().filter((line) => line.prompt !== undefined);
    const reviewer = turns.filter((line) => line.prompt!.includes("Review the change"));
    assert.deepEqual(reviewer.map((line) => line.program), ["codex", "codex"], "the reviewer runs on Codex");
    assert.deepEqual(reviewer.map((line) => line.schema ?? null), [null, null], "the stand-in codex got no output schema for the reviewer");
    const implementer = turns.filter((line) => line.program === "claude");
    assert.equal(implementer.length, 2, `two implementer turns: ${implementer.map((line) => line.prompt).join("\n---\n")}`);
    const [first, fix] = implementer;
    assert.ok(first!.prompt!.includes(TICKET.title), "the implementer's first prompt holds the ticket");
    assert.equal(fix!.sessionId, first!.sessionId, "the fix goes on in the implementer's first session");
    assert.ok(fix!.prompt!.includes(NOTES), "the fix's prompt holds the reviewer's notes");
    assert.equal(new Set([...implementer, ...reviewer].map((line) => line.cwd)).size, 1, "the implementer and the reviewer work in one folder");
    assert.ok(first!.cwd!.startsWith(world.paths.worktrees), `${first!.cwd} is the run's worktree`);

    const branch = `sous/${runId}`;
    const pullRequest = JSON.parse(readFileSync(join(world.dir, "pull-request.json"), "utf8")) as { branch?: string };
    assert.equal(pullRequest.branch, branch, "pull-request.json beside the board file names the run's branch");

    const calc = world.git("show", `${branch}:calc.js`);
    const add = calc.slice(calc.indexOf("export function add("), calc.indexOf("export function subtract("));
    assert.ok(add.includes(FIXES.add.fix) && !add.includes(FIXES.add.bug), `the branch's add adds:\n${add}`);
    assert.ok(world.git("show", `${branch}:calc-test.js`).includes(ADDED_TEST.trim()), "the branch holds the test the reviewer asked for");
    const tested = npmTestOn(world, branch);
    assert.equal(tested.code, 0, `npm test passes on the branch:\n${tested.out}`);
    assert.equal(world.git("status", "--porcelain"), "", "the person's checkout did not change");
    assert.equal(execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: world.projectDir, encoding: "utf8" }).trim(), "main");
  });
});
