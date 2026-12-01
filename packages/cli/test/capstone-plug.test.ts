// Capstone 6, pull the plug, on the stand-ins. Capstone 2's workflow runs twice on each stand-in:
// once with nobody cutting it off, and once with its worker killed by its pid in round 2 of the
// room's talk, then `sous resume`. The workflow is the capstone's, proof/last/capstones/2.js in the
// docs folder, copied here, and the stand-ins play the members by capstone 2's rules
// (test/helpers/pages.ts).
//
// The kill point is ACCEPTANCE scenario 20's: after the second answer of round 2. Round 2 has three
// turns, which run at once, as the room's turns are "together". One more rule holds contact's
// round 2 turn before its say and report, until its release file exists. The test waits until
// home's and about's round 2 rows are in the journal and contact's round 2 turn has reached its
// stand-in, then kills the worker and the stand-ins under it. Only then does it write the release
// file. The uncut run has the file from the start, so its contact does not wait, and the hold
// changes nothing else: the rule makes the same calls as capstone 2's.
//
// The checks are capstone 6's line of ACCEPTANCE.md and scenario 20's:
// 1. The resumed run's pages pass capstone 2's check (test/helpers/pages.ts).
// 2. The room's transcript equals the uncut run's, and the journals are equal by session and
//    turn, in journalByTurn's normal form.
// 3. No turn that had a journal row before the kill called its stand-in again: over all the
//    member's sessions, the stand-in's own session files hold the text of each such turn once, and
//    its log has one finished turn for it. The stand-ins finished after the kill only the turns
//    whose rows came after it, and contact's round 2 turn ran again from its start.
// 4. The kill landed in round 2: at the kill, the journal had round 2 rows for home and about and
//    none for contact, the run had not ended, and contact's round 2 turn had reached its stand-in
//    and not finished.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { listRecords, type HomePaths } from "@sous-run/engine";
import { journalByTurn, processAlive, readState } from "@sous-run/engine/testing";
import { capstoneProject, processesUnder, sessionPrompts, until } from "./helpers/capstones.js";
import { fakeWorld, type FakeLine, type FakeWorld } from "./helpers/fake-world.js";
import { checkPages, DECIDED, of, PAGES, PAGES_RULES, type Page } from "./helpers/pages.js";
import { says } from "./helpers/room-calls.js";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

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

/** The file that lets contact's round 2 turn go on. */
const RELEASE = "release-contact";
/** The member whose round 2 turn the cut run holds, and the members whose round 2 rows come before the kill. */
const HELD: Page = "contact";
const ANSWERED: Page[] = ["home", "about"];
/** A room turn's note starts with its round. */
const ROUND_2 = /^Round 2\./;

/** Capstone 2's rules, after one that holds contact's round 2 turn with capstone 2's calls for it. */
const RULES = [of(HELD, { match: ROUND_2.source, hold: RELEASE, ...says([["all", `${DECIDED} is fine with me.`]], true) }), ...PAGES_RULES];

interface Result {
  color: string;
  ended: string;
  rounds: number;
  transcript: Array<{ round: number; from: string; to: string; text: string }>;
}

type Journal = NonNullable<NonNullable<ReturnType<typeof readState>>["journal"]>;

/** The stand-in's finished turns: a turn's log line has its outcome once it has made its calls. */
const finished = (world: FakeWorld): FakeLine[] => world.log().filter((line) => line.prompt !== undefined && line.outcome !== undefined);
/** The member a stand-in turn belongs to, from its system text. */
const memberOf = (line: FakeLine) => PAGES.find((name) => new RegExp(`Task label: ${name}\\b`).test(line.system ?? ""));

/** The run's journal rows of one member, oldest first. */
const rowsOf = (journal: Journal, label: string) => journal.filter((row) => row.call?.label === label).sort((a, b) => a.index - b.index);

/** What the uncut run and the cut and resumed run gave on one stand-in. */
interface Runs {
  whole: { result: Result; journal: Journal; runId: string };
  cut: { result: Result; journal: Journal; runId: string; world: FakeWorld };
  /** At the kill: the journal, whether the run had ended, and the stand-in's finished and started turns. */
  atKill: { journal: Journal; status: string | undefined; finished: FakeLine[]; heldSent: number };
  program: "claude" | "codex";
}

/** The run's worker, then each stand-in under it, killed by pid with SIGKILL, as a machine that loses power. */
async function pullThePlug(paths: HomePaths, runId: string): Promise<void> {
  const pid = listRecords(paths).find((record) => record.runId === runId)?.pid;
  assert.ok(pid, `run ${runId} has a worker pid`);
  const standIns = processesUnder(pid);
  process.kill(pid, "SIGKILL");
  for (const { pid: one } of standIns) {
    try {
      process.kill(one, "SIGKILL");
    } catch {
      // It ended with the worker.
    }
  }
  await until(() => !processAlive(pid), 10_000, () => `the worker ${pid} is still alive`);
}

/** The prompts contact's sessions got that start round 2, a cut turn's included, as each turn writes its text to the session's file when it starts. */
function heldSent(world: FakeWorld, program: "claude" | "codex"): number {
  const ids = [...new Set(world.log().filter((line) => line.prompt !== undefined && memberOf(line) === HELD).map((line) => String(line.sessionId)))];
  return ids.flatMap((id) => sessionPrompts(program, id, { fakes: world.dir })).filter((text) => ROUND_2.test(text)).length;
}

async function plug(t: { after(fn: () => void): void }, program: "claude" | "codex", model: string): Promise<Runs> {
  // The run nobody cuts off.
  const uncut = fakeWorld(t, { rules: RULES });
  writeFileSync(join(uncut.dir, RELEASE), "");
  capstoneProject(uncut.projectDir, uncut.paths, { name: "pages", workflow: WORKFLOW });
  const ran = await uncut.sousWith({ timeoutMs: 300_000 }, "run", "pages", "--model", model, "--wait", "--json");
  assert.equal(ran.code, 0, `${ran.stdout}\n${ran.stderr}`);
  const wholeId = listRecords(uncut.paths)[0]!.runId;
  const whole = { result: (JSON.parse(ran.stdout) as { result: Result }).result, journal: readState(uncut.paths, wholeId)?.journal ?? [], runId: wholeId };

  // The run whose worker is killed in round 2.
  const world = fakeWorld(t, { rules: RULES });
  capstoneProject(world.projectDir, world.paths, { name: "pages", workflow: WORKFLOW });
  const started = await world.sousWith({ timeoutMs: 120_000 }, "run", "pages", "--model", model, "--json");
  assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
  const runId = listRecords(world.paths)[0]!.runId;
  await until(
    () => {
      const journal = readState(world.paths, runId)?.journal ?? [];
      const answered = ANSWERED.every((label) => rowsOf(journal, label).some((row) => ROUND_2.test(row.note ?? "")));
      return answered && heldSent(world, program) === 1;
    },
    240_000,
    () => `home's and about's round 2 rows, and contact's round 2 turn at its stand-in: ${JSON.stringify((readState(world.paths, runId)?.journal ?? []).map((row) => [row.call?.label, row.note?.split("\n")[0]]))}`,
  );
  await pullThePlug(world.paths, runId);
  const atKill = { journal: readState(world.paths, runId)?.journal ?? [], status: readState(world.paths, runId)?.status, finished: finished(world), heldSent: heldSent(world, program) };

  writeFileSync(join(world.dir, RELEASE), "");
  const resumed = await world.sousWith({ timeoutMs: 300_000 }, "resume", runId, "--wait", "--json");
  assert.equal(resumed.code, 0, `${resumed.stdout}\n${resumed.stderr}`);
  assert.equal(readState(world.paths, runId)?.status, "completed");
  const cut = { result: (JSON.parse(resumed.stdout) as { result: Result }).result, journal: readState(world.paths, runId)?.journal ?? [], runId, world };
  return { whole, cut, atKill, program };
}

for (const [program, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-fake"],
] as const) {
  describe(`capstone 6, pull the plug, on the stand-in ${program}`, () => {
    const cleanups: Array<() => void> = [];
    after(() => cleanups.forEach((fn) => fn()));
    let runs: Runs;
    // The codex runs take about 20 s each alone, and over a minute on a loaded machine.
    before(async () => (runs = await plug({ after: (fn) => cleanups.push(fn) }, program, model)), { timeout: 900_000 });

    test("the kill landed in round 2, after home's and about's answers and before contact's", (t) => {
      const { atKill, cut } = runs;
      const round2 = atKill.journal.filter((row) => ROUND_2.test(row.note ?? "")).map((row) => row.call?.label);
      // The evidence, which proof/last/c6.mjs prints.
      const rows = (journal: Journal) => journal.map((row) => `${row.call?.label}: ${(row.note ?? "").split("\n")[0]!.slice(0, 40)}`);
      t.diagnostic(
        `capstone-plug ${JSON.stringify({ program, atKill: { status: atKill.status, rows: rows(atKill.journal), finishedTurns: atKill.finished.length, contactRound2Sent: atKill.heldSent }, after: { rows: cut.journal.length, finishedTurns: finished(cut.world).length, contactRound2Sent: heldSent(cut.world, program) } })}`,
      );
      assert.deepEqual(round2.sort(), [...ANSWERED].sort(), "at the kill, the journal had round 2 rows for home and about only");
      assert.equal(rowsOf(atKill.journal, HELD).length, 2, "and contact's make-page and round 1 rows");
      assert.notEqual(atKill.status, "completed", "the run had not ended");
      assert.equal(atKill.heldSent, 1, "contact's round 2 turn had reached its stand-in");
      assert.equal(atKill.finished.filter((line) => memberOf(line) === HELD && ROUND_2.test(line.prompt ?? "")).length, 0, "and had not finished");
    });

    test("after the resume, the pages pass capstone 2's check", () => {
      const { cut } = runs;
      assert.deepEqual([cut.result.color, cut.result.ended, cut.result.rounds], [DECIDED, "decided", 2], "home decided about's color in round 2");
      checkPages(cut.world.projectDir, cut.result.color);
    });

    test("the room's transcript equals the uncut run's, and so does the journal, by session and turn", () => {
      const { whole, cut } = runs;
      assert.deepEqual(cut.result.transcript, whole.result.transcript);
      assert.deepEqual(journalByTurn(cut.journal, cut.runId), journalByTurn(whole.journal, whole.runId));
    });

    test("no turn that had a journal row before the kill called its stand-in again", () => {
      const { atKill, cut } = runs;
      // Each finished turn at the kill had its row then, so the rows name the same turns.
      const rows = atKill.journal.filter((row) => row.call?.kind === "agent");
      assert.equal(atKill.finished.length, rows.length, "each turn that finished before the kill had its row");
      for (const label of PAGES) {
        const ids = rowsOf(atKill.journal, label).map((row) => row.session?.sessionId);
        const lines = atKill.finished.filter((line) => memberOf(line) === label);
        assert.deepEqual(lines.map((line) => line.sessionId), ids, `${label}'s finished turns at the kill are in the sessions of its rows`);
      }
      // A turn a broken resume ran again may run in a new session, so each member's turns are
      // counted over all its sessions, by the whole text the stand-in got.
      const after = finished(cut.world);
      const sessionsOf = (label: Page) => [...new Set(after.filter((one) => memberOf(one) === label).map((one) => String(one.sessionId)))];
      for (const line of atKill.finished) {
        const label = memberOf(line)!;
        const sent = sessionsOf(label)
          .flatMap((id) => sessionPrompts(program, id, { fakes: cut.world.dir }))
          .filter((text) => text === line.prompt).length;
        const ran = after.filter((one) => memberOf(one) === label && one.prompt === line.prompt).length;
        assert.deepEqual({ sent, ran }, { sent: 1, ran: 1 }, `${label}'s turn reached its stand-in once and finished once: ${line.prompt?.split("\n")[0]}`);
      }
      // The stand-ins finished, after the kill, only the turns that had no row then: contact's
      // round 2 turn, from its start, and its restyle.
      assert.equal(after.length - atKill.finished.length, cut.journal.length - atKill.journal.length, "the turns finished after the kill are the rows added after it");
      assert.equal(after.filter((one) => memberOf(one) === HELD && ROUND_2.test(one.prompt ?? "")).length, 1, "contact's round 2 turn finished once at its stand-in");
      assert.equal(heldSent(cut.world, program), 2, "it reached its stand-in twice: once cut off, once from its start");
    });
  });
}
