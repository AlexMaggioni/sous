// Live capstone 6, pull the plug. Capstone 2's workflow runs on Claude Code, and again on Codex: three
// members make a page each in a room, the room talks until home decides one color, and contact
// restyles every page with it. The workflow is the capstone's, proof/last/capstones/2.js in the
// docs folder, copied here. The test reads the run's journal while the run runs, and as soon as a
// row of round 1 of the talk is in it, kills the worker by its pid, with the programs under it.
// Then `sous resume`.
//
// The kill point is ACCEPTANCE capstone 6's: in the middle of a round, after an answer of the
// round and before the round ends. Live it is round 1, as live members agree in round 1 and never
// reach round 2; the stand-in test, test/capstone-plug.test.ts, keeps scenario 20's round 2. The
// test knows the kill landed there from the journal it read at the kill: at least one row of
// round 1, fewer than three, and the run not ended. A room whose home decides in its make-page
// turn runs no round; the test then fails with the talk it saw, as the kill point never came.
//
// The checks, after the resume:
// 1. The pages pass capstone 2's check (test/helpers/pages.ts).
// 3. No prompt of a turn that finished before the kill appears twice in its program's own session
//    files: Claude Code's session files under CLAUDE_CONFIG_DIR, or Codex's rollouts under
//    CODEX_HOME. A resume that ran a turn again may run it in a new session, so each turn is counted
//    over every session its member has, in the journal's rows and the run's agents, at the kill
//    and at the end.
//    A room turn's text is its note, which starts with its round. Claude Code keeps a slash
//    command's note apart, as its own meta line, so a make-page turn is found there by its command.
//
// It is off by default. It needs Claude Code and Codex and your own logins, so run it from
// packages/cli without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/capstone-plug.test.ts
//
// Claude Code runs on haiku at low effort, and Codex on gpt-6-luna at low effort.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { listRecords } from "@sous-run/engine";
import { processAlive, readState } from "@sous-run/engine/testing";
import { capstoneProject, dropOuterSession, liveSkip, pause, processesUnder, until } from "../helpers/capstones.js";
import { liveWorld, programPrompts, turnLine, turnsOf, type RunState } from "../helpers/live-run.js";
import { checkPages, PAGES } from "../helpers/pages.js";
import { sentCalls } from "../helpers/sent.js";

const MODELS = { claude: "claude/haiku", codex: "codex/gpt-6-luna" } as const;

/** Capstone 2's workflow, as proof/last/capstones/2.js has it. */
const WORKFLOW = `export const meta = {
  name: 'pages',
  description: 'Three members each make a web page, agree in a room on one background color, and one member restyles every page',
  place: 'folder',
}

const PAGES = ['home', 'about', 'contact']
const COLOR = { type: 'object', properties: { color: { type: 'string', pattern: '^#[0-9a-f]{6}$' } }, required: ['color'] }
const GOAL =
  'Agree on one background color for the three pages. Each member: tell all the background color of your own page, as a six-digit hex code. home: decide one color for every page, as a six-digit hex code in lower case.'

const members = PAGES.map((page) => session({ label: page, effort: 'low' }))
const style = room({ name: 'style', goal: GOAL, members, decider: members[0], schema: COLOR, maxRounds: 4 })
for (const [i, member] of members.entries()) await member.send(\`/make-page \${PAGES[i]}\`, { in: style })
const talk = await style.talk()
if (!talk.decision) throw new Error(\`the room ended \${talk.ended} with no color\`)
await members[2].send(\`/restyle \${talk.decision.color}\`, { in: style })
return { color: talk.decision.color, ended: talk.ended, rounds: talk.rounds, transcript: talk.transcript }
`;

/** A room turn's note starts with its round. The kill lands in round 1. */
const ROUND_1 = /^Round 1\./;

interface Result {
  color: string;
  ended: string;
  rounds: number;
  transcript: Array<{ round: number; from: string; to: string; text: string }>;
}

type Journal = NonNullable<RunState["journal"]>;
const firstLine = (text: string | undefined) => (text ?? "").split("\n")[0]!.slice(0, 80);
const rowsLine = (journal: Journal) => journal.map((row) => `${row.call?.label}: ${firstLine(row.note)}`).join(" | ");

dropOuterSession();

for (const program of ["claude", "codex"] as const) {
  describe(`live capstone 6, pull the plug, on ${MODELS[program]}`, { skip: liveSkip([program]) }, () => {
    test("killed in round 1 after an answer and resumed, the pages pass capstone 2's check, and no prompt of a finished turn appears twice in its member's session files", { timeout: 1_800_000 }, async (t) => {
      const world = liveWorld(t, `capstone-plug-${program}`);
      capstoneProject(world.project, world.paths, { name: "pages", workflow: WORKFLOW });
      t.diagnostic(`home ${world.home}, project ${world.project}`);

      const start = Date.now();
      const started = await world.sous("run", "pages", "--model", MODELS[program], "--json");
      assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
      const { runId } = listRecords(world.paths)[0]!;

      // Read the journal while the run runs, until a row of round 1 or the run's end.
      let journal: Journal = [];
      let status: string | undefined;
      for (;;) {
        const state = readState(world.paths, runId);
        journal = state?.journal ?? [];
        status = state?.status;
        if (journal.some((row) => ROUND_1.test(row.note ?? "")) || (status !== undefined && status !== "running")) break;
        if (Date.now() - start > 1_200_000) assert.fail(`no row of round 1 after 20 minutes: ${rowsLine(journal)}`);
        await pause(100);
      }
      if (!journal.some((row) => ROUND_1.test(row.note ?? ""))) {
        const state = readState(world.paths, runId);
        const result = (state as { result?: Partial<Result> } | undefined)?.result;
        for (const message of result?.transcript ?? []) t.diagnostic(`  round ${message.round}, ${message.from} to ${message.to}: ${message.text}`);
        assert.fail(`round 1 never came: the run ended ${status}, the talk ended ${result?.ended} after ${result?.rounds} rounds, rows ${rowsLine(journal)}`);
      }

      // Pull the plug: the worker by its pid, then each program under it.
      const pid = listRecords(world.paths).find((record) => record.runId === runId)?.pid;
      assert.ok(pid, "the run has a worker pid");
      const programs = processesUnder(pid);
      process.kill(pid, "SIGKILL");
      for (const one of programs) {
        try {
          process.kill(one.pid, "SIGKILL");
        } catch {
          // It ended with the worker.
        }
      }
      await until(() => !processAlive(pid), 10_000, () => `the worker ${pid} is still alive`);
      const atKill = readState(world.paths, runId)!;
      const round1 = (atKill.journal ?? []).filter((row) => ROUND_1.test(row.note ?? "")).map((row) => row.call?.label);
      t.diagnostic(`killed the worker ${pid} and ${programs.length} processes under it after ${Date.now() - start} ms; the run ${atKill.status}; rows at the kill: ${rowsLine(atKill.journal ?? [])}`);
      assert.ok(round1.length >= 1 && round1.length < PAGES.length, `the kill landed in round 1 after an answer and before the round ended: round 1 rows ${JSON.stringify(round1)}`);
      assert.notEqual(atKill.status, "completed", "the run had not ended");
      const finishedAtKill = sentCalls(world.paths, runId);

      const resumed = await world.sous("resume", runId, "--wait", "--json");
      const state = world.state();
      t.diagnostic(`run ${state.runId} ${state.status}: $${state.tokenUsage?.cost ?? "?"}, ${state.tokenUsage?.total ?? "?"} tokens, ${Date.now() - start} ms`);
      for (const label of PAGES) for (const turn of turnsOf(state, label)) t.diagnostic(turnLine(turn));
      assert.equal(resumed.code, 0, `${resumed.stdout}\n${resumed.stderr}`);
      assert.equal(state.status, "completed");

      // Check 1.
      const result = (JSON.parse(resumed.stdout) as { result: Result }).result;
      t.diagnostic(`the talk ended ${result.ended} after ${result.rounds} rounds, color ${result.color}`);
      for (const message of result.transcript) t.diagnostic(`  round ${message.round}, ${message.from} to ${message.to}: ${message.text}`);
      const texts = checkPages(world.project, result.color);
      for (const name of PAGES) t.diagnostic(`pages/${name}.html:\n${texts[name]}`);

      // Check 3.
      const sessionOf = new Map((atKill.journal ?? []).map((row) => [row.index, row.session?.sessionId]));
      const sessionsOf = (label: string) =>
        [
          ...new Set(
            [...(atKill.journal ?? []), ...(state.journal ?? [])]
              .filter((row) => row.call?.label === label)
              .map((row) => row.session?.sessionId)
              .concat([...atKill.agents, ...state.agents].filter((agent) => agent.label === label).map((agent) => agent.session?.sessionId)),
          ),
        ].filter((id): id is string => typeof id === "string");
      for (const label of PAGES) t.diagnostic(`${label}'s sessions: ${JSON.stringify(sessionsOf(label))}`);
      const counts: Array<{ label: string; index: number; turn: string; sent: number }> = [];
      for (const call of finishedAtKill) {
        assert.ok(sessionOf.get(call.index), `turn ${call.index} of ${call.label} has a session`);
        const messages = sessionsOf(call.label).flatMap((sessionId) => programPrompts(program, sessionId));
        const command = program === "claude" && call.prompt?.startsWith("/") ? call.prompt.split(" ") : undefined;
        const holds = command
          ? (text: string) => text.includes(`<command-name>${command[0]}</command-name>`) && text.includes(`<command-args>${command.slice(1).join(" ")}</command-args>`)
          : (text: string) => text.includes(call.note ?? call.prompt ?? "");
        counts.push({ label: call.label, index: call.index, turn: firstLine(command ? call.prompt : call.note), sent: messages.filter(holds).length });
      }
      t.diagnostic(`each finished turn at the kill, by how many messages of its member's sessions hold it: ${JSON.stringify(counts)}`);
      assert.ok(counts.length > PAGES.length, "the kill came after the make-page turns and at least one turn of the talk");
      for (const count of counts) assert.equal(count.sent, 1, `${count.label}'s turn ${count.index} (${count.turn}) is in its member's sessions once`);
    });
  });
}
