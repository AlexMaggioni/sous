// Live capstone 1, ticket to pull request. The person turns on the trigger of the workflow ticket,
// which watches a board file through the fake source board.mjs, and starts the service. A ticket
// that says add subtracts lands on the board, and the service's next poll, at most 30 seconds
// later, starts one run. An implementer session on Claude Code fixes the line and is told to add no
// test. A reviewer on Codex is told to answer fix when the change has no test, else ship. Each fix
// goes back to the same implementer session with the reviewer's notes. On ship, a code step writes
// pull-request.json beside the board file, and the run's worktree commits what is left when the
// run ends, so the branch sous/<run> holds the fix.
//
// The checks are a script's: one run and one claim naming it, after one more poll of the service,
// the reviewer's turns on Codex with at least one fix among its answers and ship last, every
// implementer turn in one Claude Code session whose kept prompts hold each fix's notes, one folder
// for both programs, the run's worktree, pull-request.json naming sous/<run>, and `npm test`
// passing on that branch. The other four functions of the fixture are fixed in the project before
// the run, so `npm test` tests the ticket's fix.
//
// Scenario 5 is the reviewer's step, the one with a schema: each of its results is the result of
// the last accepted report of its turn, and what sous sent the program carries no output schema.
// The run's record has the prompt as written and the schema only as text in the note, and no
// Codex rollout of the reviewer keeps an output schema in a turn context.
//
// It is off by default. It needs Claude Code, Codex and your own logins, so run it from
// packages/cli without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/capstone-ticket.test.ts
//
// Claude Code runs on haiku at low effort, and Codex on gpt-6-luna at low effort.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { daemonLog, listClaims, listRecords, previewOn } from "@sous-run/engine";
import { applyFix, FIXES, FUNCTIONS } from "../helpers/calculator.js";
import { capstoneProject, dropOuterSession, liveSkip, until } from "../helpers/capstones.js";
import { liveWorld, nativeSchemas, programPrompts, type RunState } from "../helpers/live-run.js";
import { sentCalls } from "../helpers/sent.js";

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

const SOURCE = join(import.meta.dirname, "..", "fixtures", "sources", "board.mjs");
const TICKET = { id: 7, label: "bug", title: "add subtracts: add(2, 3) gives -1, not 5" };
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

dropOuterSession();

/** One agent turn of the run, as its journal row keeps it. */
interface Turn {
  index: number;
  label: string;
  program?: string;
  model?: string;
  effort?: string;
  sessionId?: string;
  cwd?: string;
  result?: { next?: string; notes?: string };
  /** The args of the turn's last accepted report, a subagent's left out. */
  report?: { status?: unknown; result?: unknown };
}

/** The run's agent turns, in the order they ran: the label, program, model, session, folder, structured result and last report of each. */
function turnsIn(state: RunState): Turn[] {
  return (state.journal ?? [])
    .filter((row) => row.call?.kind === "agent" && row.session)
    .sort((a, b) => a.index - b.index)
    .map((row) => ({
      index: row.index,
      label: row.call!.label ?? "",
      program: row.session?.backendId,
      model: row.session?.model,
      effort: row.session?.effort,
      sessionId: row.session?.sessionId,
      cwd: row.session?.cwd,
      result: (row.result as { result?: Turn["result"] } | undefined)?.result,
      report: (row.toolCalls ?? []).filter((call) => call.tool === "report" && call.subagent === undefined && call.reply.accepted).at(-1)?.args as Turn["report"],
    }));
}

describe("live capstone 1, ticket to pull request", () => {
  test("a ticket on the board starts one run with one claim; the reviewer on Codex answers fix at least once, then ship; the same implementer session gets the notes; pull-request.json names sous/<run>, whose npm test passes", { skip: liveSkip(["claude", "codex"]), timeout: 30 * 60_000 }, async (t) => {
    const world = liveWorld(t, "ticket");
    const board = join(dirname(world.project), "board.json");
    const save = (items: unknown[]) => writeFileSync(board, JSON.stringify({ items }));
    save([]);
    capstoneProject(world.project, world.paths, { name: "ticket", workflow: WORKFLOW.replaceAll('"BOARD_FILE"', JSON.stringify(board)) });
    for (const name of FUNCTIONS.filter((name) => name !== "add")) applyFix(world.project, name);
    world.git("commit", "--quiet", "-am", "Fix all but add");
    mkdirSync(join(world.project, ".sous", "sources"), { recursive: true });
    copyFileSync(SOURCE, join(world.project, ".sous", "sources", "board.mjs"));

    // The person turns the trigger on with the terms they read, which polls the board once, and
    // starts the service.
    const { terms } = previewOn(world.paths, { workflow: "ticket", projectDir: world.project });
    const on = await world.sous("trigger", "on", "ticket", "--terms", terms, "--json");
    assert.equal(on.code, 0, `${on.stdout}\n${on.stderr}`);
    const service = await world.sous("daemon", "start", "--json");
    assert.equal(service.code, 0, `${service.stdout}\n${service.stderr}`);
    t.after(() => world.sous("daemon", "stop"));

    save([TICKET]);
    const runId = await until(() => listRecords(world.paths)[0]?.runId, 3 * 60_000, () => `a run for the ticket, from the service's poll:\n${readFileSync(daemonLog(world.paths), "utf8")}`);
    const waited = await world.sous("wait", runId, "--timeout", "1500", "--json");
    const log = () => readFileSync(join(world.paths.logs, `${runId}.log`), "utf8");
    assert.equal(waited.code, 0, `the run completes: ${waited.stdout}\n${waited.stderr}\n${log()}`);

    // One more poll after the run: the ticket on the board stays claimed, so it starts nothing.
    const ended = Date.now();
    const lastGood = await until(
      async () => {
        const listed = await world.sous("trigger", "list", "--json");
        const at = (JSON.parse(listed.stdout) as { triggers?: Array<{ lastGood?: string }> }).triggers?.[0]?.lastGood;
        return at !== undefined && Date.parse(at) > ended ? at : undefined;
      },
      3 * 60_000,
      () => `a poll of the board after the run:\n${readFileSync(daemonLog(world.paths), "utf8")}`,
    );
    console.log(`the service polled the board again at ${lastGood}`);

    const runs = listRecords(world.paths).map((record) => record.runId);
    assert.deepEqual(runs, [runId], "one run id");
    const claims = listClaims(world.paths).map((claim) => [claim.key, claim.runId, claim.again.length]);
    assert.deepEqual(claims, [[`board/item/${TICKET.id}`, runId, 0]], "one claim, for the ticket, naming the one run");

    const turns = turnsIn(world.state());
    for (const turn of turns) console.log(`${turn.label}: ${turn.model ?? turn.program} effort ${turn.effort ?? "?"}, session ${turn.sessionId} in ${turn.cwd}${turn.result ? `, ${JSON.stringify(turn.result)}` : ""}`);
    const reviews = turns.filter((turn) => turn.label === "reviewer");
    assert.ok(reviews.length >= 1 && reviews.every((turn) => turn.program === "codex"), "the reviewer runs on Codex");
    const answers = reviews.map((turn) => turn.result?.next);
    assert.ok(answers.includes("fix"), `the reviewer answers fix at least once: ${answers.join(", ")}`);
    assert.equal(answers.at(-1), "ship", "the reviewer's last answer is ship");

    // Scenario 5, on the reviewer's step: its result is its last accepted report's result, and
    // the schema went to the program only as text in the note.
    assert.ok(WORKFLOW.includes(`'${REVIEW}'`), "the workflow has the reviewer's prompt as REVIEW");
    for (const review of reviews) {
      assert.ok(review.report, `reviewer call ${review.index} made an accepted report`);
      assert.equal(review.report.status, "done", `reviewer call ${review.index}'s last accepted report is done`);
      assert.deepEqual(review.result, review.report.result, `reviewer call ${review.index}'s result is its last report's result`);
    }
    const sent = sentCalls(world.paths, runId).filter((call) => call.label === "reviewer");
    assert.equal(sent.length, reviews.length, "sous sent one call for each reviewer turn");
    for (const call of sent) {
      assert.equal(call.prompt, REVIEW, `reviewer call ${call.index} has the prompt as written`);
      assert.ok(call.note?.includes(`${SCHEMA_NOTE} ${JSON.stringify(VERDICT)}`), `reviewer call ${call.index} has the schema as text in its note:\n${call.note}`);
    }
    for (const review of reviews) assert.deepEqual(nativeSchemas("codex", review.sessionId!), [], `the Codex rollout of reviewer call ${review.index} shows no output schema`);

    const implementer = turns.filter((turn) => turn.label === "implementer" || turn.label === "fix");
    assert.equal(implementer.filter((turn) => turn.label === "fix").length, answers.filter((answer) => answer === "fix").length, "one fix turn for each fix answer");
    assert.ok(implementer.every((turn) => turn.program === "claude"), "the implementer runs on Claude Code");
    const sessions = [...new Set(implementer.map((turn) => turn.sessionId))];
    assert.equal(sessions.length, 1, `every implementer turn goes on in its first session: ${sessions.join(", ")}`);
    const kept = programPrompts("claude", sessions[0]!);
    for (const review of reviews.filter((turn) => turn.result?.next === "fix")) {
      assert.ok(review.result!.notes?.trim(), `reviewer call ${review.index} answered fix with notes`);
      assert.ok(kept.some((prompt) => prompt.includes(review.result!.notes!)), `the implementer's session holds the notes:\n${review.result!.notes}`);
    }
    const folders = [...new Set([...implementer, ...reviews].map((turn) => turn.cwd))];
    assert.equal(folders.length, 1, `the implementer and the reviewer work in one folder: ${folders.join(", ")}`);
    assert.ok(folders[0]!.startsWith(world.paths.worktrees), `${folders[0]} is the run's worktree`);

    const branch = `sous/${runId}`;
    const pullRequest = JSON.parse(readFileSync(join(dirname(board), "pull-request.json"), "utf8")) as { branch?: string };
    console.log(`pull-request.json: ${JSON.stringify(pullRequest)}`);
    assert.equal(pullRequest.branch, branch, "pull-request.json beside the board file names the run's branch");

    const calc = world.git("show", `${branch}:calc.js`);
    const add = calc.slice(calc.indexOf("export function add("), calc.indexOf("export function subtract("));
    assert.ok(!add.includes(FIXES.add.bug), `the branch's add no longer subtracts:\n${add}`);
    const checkout = join(mkdtempSync(join(dirname(world.project), "branch-")), "checkout");
    world.git("worktree", "add", "--quiet", "--detach", checkout, branch);
    const tested = spawnSync("npm", ["test"], { cwd: checkout, encoding: "utf8" });
    console.log(`npm test on ${branch}: exit ${tested.status}\n${tested.stdout.split("\n").filter((line) => /^ℹ (tests|pass|fail)/.test(line)).join("\n")}`);
    assert.equal(tested.status, 0, `npm test passes on the branch:\n${tested.stdout}${tested.stderr}`);
  });
});
