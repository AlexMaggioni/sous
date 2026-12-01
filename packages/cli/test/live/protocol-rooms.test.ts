// Live engine-protocol scenarios 1 and 2: a skill in a room, and a command between two rounds.
// Member a of a room of two sends `/canary` with `in`, and b, who decides, returns the code word
// the skill gives. In scenario 2 the room talks one round and pauses, a sends `/canary2`, and a
// second talk with a new goal returns the second word. The project is a copy of the calculator
// fixture, so the canaries are project skills, and each code word appears in no other file and in
// no text of the workflow. Each scenario runs with both members on Claude Code, and again with
// both on Codex, which runs a project skill typed as `/canary` (docs/guide.md, slash commands on
// Codex).
//
// The checks are a script's: the decision's word, the run's record of what sous sent a's program
// (the prompt as typed, the room's text only in the note), and the record of the try. a's
// command's turn must give the code word, so a ran the skill in that turn: a's own output in it,
// or a say that sous accepted from it, holds the word. Which of the two a uses is the model's
// choice, and sous records both. A message from a that reaches b must hold it too. No tool call
// of b, and no tool result b got, may hold a code word, sous's own tools aside, so b cannot have
// found the word in the project's files.
//
// It is off by default. It needs Claude Code and Codex and your own logins, so run it from
// packages/cli without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/protocol-rooms.test.ts
//
// Claude Code runs on haiku at low effort, and Codex on gpt-6-luna at low effort. Each room stops
// after 4 rounds in all, a limit this test sets so a model that never decides costs little.

import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { listRecords } from "@sous-run/engine";
import { addCalculator, CODE_WORDS } from "../helpers/calculator.js";
import { liveWorld, turnLine, turnsOf, type LiveWorld, type RunState } from "../helpers/live-run.js";
import { sentCalls } from "../helpers/sent.js";

const ON = process.env.SOUS_LIVE_PROTOCOL === "1";
const MODELS = { claude: "claude/haiku", codex: "codex/gpt-6-luna" } as const;
type Program = keyof typeof MODELS;
const FIRST = CODE_WORDS.canary;
const SECOND = CODE_WORDS.canary2;
const GOAL = "Member a knows a code word. Get it to b, who returns it.";
/**
 * Scenario 2's first goal. With scenario 1's, b decides in the first round, and a round that
 * decides ends the talk "decided", not "paused". So b keeps its decision null until the goal
 * changes. The goal also says a learns a second word later and sends its words to b: with
 * scenario 1's goal and the wait alone, a took the room's task as done after the first word and
 * never sent the second (run mx14zrfh-w2ckeh, on gpt-6-luna). And each member speaks in every
 * round, since a round in which no member speaks ends the talk "quiet", which ranks above
 * "paused" (run mx152hq4-47acvn, on gpt-6-luna). Telling only b to answer was not enough: in runs
 * mx15jk0g-mf2zbj and mx15qmp0-r4nae4, on gpt-6-luna, b sent no message in round 1, the talk
 * ended "quiet", and b decided PLUM-47 in the last turn sous gives the decider.
 */
const WAIT_GOAL =
  "Member a knows a code word and will learn a second one later. a: send your code word to b. b: answer each message you get. b: keep your decision null until the room's goal changes. Each member: send at least one message in every round.";
/** Scenario 2's second goal. It names the decision: told only to return the word, b on Haiku sent
 *  KIWI-82 to a as a message, kept its decision null, and later decided "complete" (run
 *  mx162nfn-b5a5km). */
const SECOND_GOAL = "Now b returns the second code word as its decision.";
const SCHEMA = "{ type: 'object', properties: { word: { type: 'string' } }, required: ['word'] }";

/** The two members on `program`, and the room of scenario 1 with `goal`. */
const roomOf = (program: Program, goal: string) => `const a = session({ label: 'a', model: '${MODELS[program]}', effort: 'low' })
const b = session({ label: 'b', model: '${MODELS[program]}', effort: 'low' })
const r = room({ name: 'word', goal: ${JSON.stringify(goal)}, members: [a, b], decider: b, schema: ${SCHEMA}, maxRounds: 4 })`;

const SKILL_IN_ROOM = (program: Program) => `export const meta = { name: 'word', description: 'A skill in a room' }
${roomOf(program, GOAL)}
await a.send('/canary', { in: r })
const talk = await r.talk()
return { ended: talk.ended, decision: talk.decision, rounds: talk.rounds, transcript: talk.transcript }`;

const BETWEEN_ROUNDS = (program: Program) => `export const meta = { name: 'word', description: 'A command between two rounds' }
${roomOf(program, WAIT_GOAL)}
await a.send('/canary', { in: r })
const first = await r.talk({ rounds: 1 })
await a.send('/canary2', { in: r })
const second = await r.talk({ goal: ${JSON.stringify(SECOND_GOAL)} })
const only = ({ ended, decision, rounds, transcript }) => ({ ended, decision, rounds, transcript })
return { first: only(first), second: only(second) }`;

interface Talk {
  ended: string;
  decision: { word?: string } | null;
  rounds: number;
  transcript: Array<{ round: number; from: string; to: string; text: string }>;
}

interface Activity {
  kind: string;
  tool?: string;
  text: string;
}

/** Each call of the step `label`, in order, as `sous step --full --json` shows its activity. */
async function activityOf(world: LiveWorld, runId: string, label: string): Promise<Activity[][]> {
  const read = async (call: number) => {
    const printed = await world.sous("step", runId, label, "--call", String(call), "--full", "--json");
    assert.equal(printed.code, 0, `${printed.stdout}\n${printed.stderr}`);
    return JSON.parse(printed.stdout) as { calls: number; activity: Activity[] };
  };
  const first = await read(1);
  const rest = await Promise.all(Array.from({ length: first.calls - 1 }, (_, i) => read(i + 2)));
  return [first, ...rest].map((view) => view.activity);
}

/** sous's own tools, as both programs name them. */
const isSous = (tool: string | undefined) => tool?.startsWith("mcp__sous__") === true;

/**
 * The tool calls and tool results of a call's activity that hold one of `words`, sous's own tools
 * aside. A result names no tool, so it takes the tool of the oldest call with no result yet, as
 * the programs give results in the order of their calls. A result with no call left counts.
 */
function toolsHolding(activity: Activity[], words: string[]): Activity[] {
  const waiting: Array<string | undefined> = [];
  const found: Activity[] = [];
  for (const entry of activity) {
    if (entry.kind !== "tool" && entry.kind !== "tool-result") continue;
    const tool = entry.kind === "tool" ? entry.tool : waiting.shift();
    if (entry.kind === "tool") waiting.push(entry.tool);
    if (!isSous(tool) && words.some((word) => `${entry.tool ?? ""} ${entry.text}`.includes(word))) found.push(entry);
  }
  return found;
}

/** Runs the workflow `word` and gives its run id, its state and the value it returned, after it
 *  prints each turn and message. */
async function runWord(t: TestContext, world: LiveWorld): Promise<{ runId: string; state: RunState; result: unknown }> {
  const start = Date.now();
  const run = await world.sous("run", "word", "--wait", "--json");
  assert.equal(listRecords(world.paths).length, 1, "the room ran in the one run");
  const state = world.state();
  t.diagnostic(`run ${state.runId} ${state.status}: $${state.tokenUsage?.cost ?? "?"}, ${state.tokenUsage?.total ?? "?"} tokens, ${Date.now() - start} ms`);
  for (const label of ["a", "b"]) for (const turn of turnsOf(state, label)) t.diagnostic(turnLine(turn));
  assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
  return { runId: state.runId, state, result: (JSON.parse(run.stdout) as { result: unknown }).result };
}

/** Prints a talk: how it ended, its decision and its messages. */
function printTalk(t: TestContext, name: string, talk: Talk): void {
  t.diagnostic(`${name} ended ${talk.ended} after ${talk.rounds} rounds, decision ${JSON.stringify(talk.decision)}`);
  for (const message of talk.transcript) t.diagnostic(`  round ${message.round}, ${message.from} to ${message.to}: ${message.text}`);
}

/**
 * The checks on the record of the try. Each command's call of a has the prompt as typed and a
 * note apart, a's own words in that call or a say that sous accepted in it, as the call's journal
 * row records it, hold the skill's code word, and a message from a that reaches b holds it. a's
 * first call is the first command, and its note holds the room's goal.
 * No tool call or tool result of b holds a code word, sous's own tools aside.
 */
async function checkTries(world: LiveWorld, runId: string, goal: string, transcript: Talk["transcript"], commands: Array<{ prompt: string; word: string }>): Promise<void> {
  const calls = sentCalls(world.paths, runId).filter((call) => call.label === "a");
  const journal = world.state().journal ?? [];
  const a = await activityOf(world, runId, "a");
  for (const { prompt, word } of commands) {
    const call = calls.find((each) => each.prompt === prompt);
    assert.ok(call, `a has a call with the prompt ${prompt}: ${JSON.stringify(calls.map((each) => each.prompt))}`);
    assert.notEqual(call.note, undefined, `${prompt} has a note apart`);
    // The call's own activity starts with its prompt, so it is found by its prompt, not by its number.
    const own = a.filter((activity) => activity.some((entry) => entry.kind === "prompt" && entry.text === prompt));
    assert.equal(own.length, 1, `one call of a has the prompt ${prompt}: ${JSON.stringify(a.map((activity) => activity.filter((entry) => entry.kind === "prompt")))}`);
    const said = own[0]!.filter((entry) => entry.kind === "text").map((entry) => entry.text);
    // A turn's journal row holds the sous tool calls made in that turn only, so a say from a later
    // call of a is not counted.
    const row = journal.find((entry) => entry.index === call.index && entry.call?.kind === "agent" && entry.call.label === "a");
    assert.ok(row, `a's ${prompt} call has its journal row`);
    const says = (row.toolCalls ?? []).filter((made) => made.tool === "say" && made.reply.accepted).map((made) => (made.args as { text?: unknown }).text);
    assert.ok(
      said.some((text) => text.includes(word)) || says.some((text) => typeof text === "string" && text.includes(word)),
      `a said ${word} in its ${prompt} call, in its text or in a say sous accepted: ${JSON.stringify({ said, says })}`,
    );
    const sent = transcript.filter((message) => message.from === "a" && (message.to === "b" || message.to === "all") && message.text.includes(word));
    assert.ok(sent.length > 0, `a message from a to b holds ${word}`);
  }
  assert.equal(calls[0]!.prompt, "/canary", "a's first turn is the command as typed");
  assert.ok(calls[0]!.note?.includes(goal), `the room's text is in the note:\n${calls[0]!.note}`);
  const found = (await activityOf(world, runId, "b")).flatMap((activity) => toolsHolding(activity, [FIRST, SECOND]));
  assert.deepEqual(found, [], "no tool of b found a code word");
}

for (const program of ["claude", "codex"] as const) {
  describe(`live rooms of the engine protocol on ${MODELS[program]}`, { skip: ON ? false : "set SOUS_LIVE_PROTOCOL=1 to run it, on your own logins" }, () => {
    test("a skill in a room: b returns the word a's skill gave", { timeout: 600_000 }, async (t) => {
      const world = liveWorld(t, `protocol-skill-${program}`);
      addCalculator(world.project);
      world.write(".sous/workflows/word.js", SKILL_IN_ROOM(program));
      t.diagnostic(`home ${world.home}, project ${world.project}`);

      const { runId, result } = await runWord(t, world);
      const talk = result as Talk;
      printTalk(t, "the talk", talk);

      assert.equal(talk.decision?.word, FIRST);
      await checkTries(world, runId, GOAL, talk.transcript, [{ prompt: "/canary", word: FIRST }]);
    });

    test("a command between two rounds: the first talk pauses, the second returns the second word", { timeout: 600_000 }, async (t) => {
      const world = liveWorld(t, `protocol-between-${program}`);
      addCalculator(world.project);
      world.write(".sous/workflows/word.js", BETWEEN_ROUNDS(program));
      t.diagnostic(`home ${world.home}, project ${world.project}`);

      const { runId, state, result } = await runWord(t, world);
      const { first, second } = result as { first: Talk; second: Talk };
      printTalk(t, "the first talk", first);
      printTalk(t, "the second talk", second);

      assert.deepEqual([first.ended, first.rounds], ["paused", 1]);
      assert.equal(second.decision?.word, SECOND);
      assert.deepEqual(second.transcript.slice(0, first.transcript.length), first.transcript, "the second transcript holds the first talk's messages");
      const talks = state.rooms?.[0]?.talks.map((talk) => talk.rounds) ?? [];
      assert.equal(talks.length, 2, `the room had two talks: ${JSON.stringify(state.rooms)}`);
      assert.equal(second.rounds, talks[0]! + talks[1]!, "the second result's rounds are the total");
      await checkTries(world, runId, WAIT_GOAL, second.transcript, [
        { prompt: "/canary", word: FIRST },
        { prompt: "/canary2", word: SECOND },
      ]);
    });
  });
}
