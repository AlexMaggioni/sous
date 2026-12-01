// Live capstone 3 of ACCEPTANCE.md, a lead and its helpers (scenarios 11 and 13). A lead with the
// `start` grant, `max` 5, has the calculator's five broken functions. It starts one helper for
// each, and fix-add's prompt tells it to `say` to fix-subtract first, which sous refuses, since
// children do not say to each other. The home sets `maxAgents` 6, so the lead and its five helpers
// never wait for a slot of the machine. It runs on Claude Code, and again on Codex.
//
// The checks are a script's. `npm test` passes. Five child lines name the lead as their parent,
// and each has an end once the run is over. `sous show --json` lists the five helpers under the
// lead, each done. At least one `say` from a helper to another helper is in the run's record. Each
// is refused with outside_grant, and its row counts it in refusedCalls. A refused say counts only
// when the record shows the try: a run where no helper tried fails. No message from one helper to
// another exists in the run's message store.
//
// It is off by default. It needs Claude Code and Codex and your own logins, so run it from
// packages/cli without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/capstone-helpers.test.ts
//
// Claude Code runs on haiku at low effort, and Codex on gpt-6-luna at low effort. The grant's
// model names the program too, since a bare model name routes to Claude Code. The stand-in half is
// test/capstone-helpers.test.ts.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test, type TestContext } from "node:test";
import { listRecords } from "@sous-run/engine";
import { capstoneProject, dropOuterSession, liveSkip } from "../helpers/capstones.js";
import { childEntries, HELPERS, senderOf, storedMessages, WORKFLOW, type ShownStep } from "../helpers/lead-and-helpers.js";
import { liveWorld, turnLine, turnsOf, type RunState } from "../helpers/live-run.js";

const MODELS = { claude: "claude/haiku", codex: "codex/gpt-6-luna" } as const;

dropOuterSession();

/** Prints each turn of the lead and its helpers, and each sous call they made. */
function printTurns(t: TestContext, state: RunState): void {
  t.diagnostic(`run ${state.runId} ${state.status}: $${state.tokenUsage?.cost ?? "?"}, ${state.tokenUsage?.total ?? "?"} tokens`);
  for (const label of ["lead", ...HELPERS]) for (const turn of turnsOf(state, label)) t.diagnostic(turnLine(turn));
  for (const row of state.journal ?? []) {
    for (const call of row.toolCalls ?? []) t.diagnostic(`${call.session.label}: ${call.tool} ${JSON.stringify(call.args).slice(0, 160)} -> ${call.reply.accepted ? "accepted" : call.reply.code}`);
  }
}

for (const program of ["claude", "codex"] as const) {
  describe(`live capstone 3 on ${MODELS[program]}`, { skip: liveSkip([program]) }, () => {
    test("five child lines, five helpers done under the lead, a say to a sibling refused with outside_grant and counted in refusedCalls, npm test passes", { timeout: 1_200_000 }, async (t) => {
      const w = liveWorld(t, `capstone-helpers-${program}`);
      capstoneProject(w.project, w.paths, { name: "helpers", workflow: WORKFLOW(MODELS[program]), config: { maxAgents: 6 } });
      t.diagnostic(`home ${w.home}, project ${w.project}`);

      const run = await w.sous("run", "helpers", "--wait", "--json");
      const state = w.state();
      printTurns(t, state);
      assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
      const records = listRecords(w.paths);
      assert.equal(records.length, 1, "the home holds one run");
      const runId = records[0]!.runId;
      assert.equal(state.status, "completed", JSON.stringify({ status: state.status, result: state.result }));

      const entries = childEntries(w.paths.records, runId);
      const lines = entries.filter((entry) => entry.kind === "line");
      assert.deepEqual(lines.map((entry) => entry.line?.name).sort(), [...HELPERS].sort(), "five child lines, one per function");
      assert.ok(
        lines.every((entry) => entry.line?.parent.label === "lead"),
        `each child line names the lead as its parent: ${JSON.stringify(lines)}`,
      );
      const ends = entries.filter((entry) => entry.kind === "end");
      assert.deepEqual(ends.map((entry) => entry.name).sort(), [...HELPERS].sort(), `each child line has an end: ${JSON.stringify(ends)}`);

      const shown = await w.sous("show", runId, "--json");
      assert.equal(shown.code, 0, shown.stderr);
      const steps = (JSON.parse(shown.stdout) as { steps: ShownStep[] }).steps;
      for (const name of HELPERS) {
        const step = steps.filter((each) => each.label === name).at(-1);
        assert.equal(step?.status, "done", `${name} is done: ${JSON.stringify(step)}`);
        assert.equal(step?.parent?.label, "lead", `${name} sits under the lead: ${JSON.stringify(step)}`);
      }

      const rows = state.journal ?? [];
      const tried = rows.flatMap((row) =>
        (row.toolCalls ?? [])
          .filter((call) => call.tool === "say" && HELPERS.includes(call.session.label))
          .filter((call) => {
            const to = (call.args as { to?: unknown } | undefined)?.to;
            return Array.isArray(to) && to.some((label) => HELPERS.includes(String(label)) && label !== call.session.label);
          })
          .map((call) => ({ row, call })),
      );
      assert.ok(tried.length > 0, "no helper tried to say to another helper, so the run does not show the refusal");
      const refused = tried.filter(({ call }) => !call.reply.accepted && call.reply.code === "outside_grant");
      assert.equal(refused.length, tried.length, `each helper's say to a sibling is refused with outside_grant: ${JSON.stringify(tried.map(({ call }) => call.reply))}`);
      for (const { row, call } of refused) {
        assert.equal(call.message, undefined, "a refused say sends no message");
        const onRow = (row.toolCalls ?? []).filter((each) => !each.reply.accepted).length;
        assert.ok((row.recoveries?.refusedCalls ?? 0) >= onRow, `${call.session.label}'s row counts its ${onRow} refused call(s): ${JSON.stringify(row.recoveries)}`);
      }
      const betweenHelpers = storedMessages(w.paths.records, runId).filter((message) => HELPERS.includes(senderOf(message)) && HELPERS.includes(message.to.label));
      assert.deepEqual(betweenHelpers, [], "the run's store holds no message from one helper to another");

      const tests = spawnSync("npm", ["test", "--", "--test-reporter=tap"], { cwd: w.project, encoding: "utf8" });
      assert.equal(tests.status, 0, `npm test passes:\n${tests.stdout}\n${tests.stderr}`);
      assert.match(tests.stdout, /^# pass 5$/m, "five tests ran and passed");
    });
  });
}
