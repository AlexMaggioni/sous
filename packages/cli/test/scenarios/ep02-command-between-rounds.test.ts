// Engine-protocol scenario 2, a command between two rounds. The room of scenario 1 talks for one
// round and pauses. Member a then sends `/canary2` with `in`, and a second talk with a new goal
// goes on from the transcript as it stands. b, who decides, returns the second code word. The
// second talk's result covers the whole room: its transcript holds the first talk's messages and
// its rounds count both talks. The project is the calculator fixture, so the canaries are project
// skills. The fakes stand in for the programs: a's report turns tell b the first word and then the
// second, and b decides only when its turn's text holds a's message with the second word.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { addCalculator, CODE_WORDS } from "../helpers/calculator.js";
import { fakeWorld, type FakeRule } from "../helpers/fake-world.js";
import { linesOf, sentCalls } from "../helpers/sent.js";

const FIRST = CODE_WORDS.canary;
const SECOND = CODE_WORDS.canary2;
const GOAL = "Member a knows a code word. Get it to b, who returns it.";
const SECOND_GOAL = "Now b returns the second code word.";
const ROUND_1 = "I sent you the first word.";

const WORKFLOW = `export const meta = { name: 'word', description: 'A command between two rounds' }
const a = session({ label: 'a', model: 'claude/haiku' }), b = session({ label: 'b', model: 'codex/gpt-fake' })
const r = room({ name: 'word', goal: ${JSON.stringify(GOAL)},
  members: [a, b], decider: b, schema: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] } })
await a.send('/canary', { in: r })
const first = await r.talk({ rounds: 1 })
await a.send('/canary2', { in: r })
const second = await r.talk({ goal: ${JSON.stringify(SECOND_GOAL)} })
return { first, second }`;

/** A rule for the turns of the member `label`. */
const of = (label: string, rule: FakeRule): FakeRule => ({ system: `Task label: ${label}\\b`, ...rule });
const says = (to: string, text: string) => ({ messages: [{ to, text }], done: false });

/** Each command gets its word only as the command. a's first report turn tells b the first word
 *  and its second the second. a speaks in round 1 and is then done. b decides once its text holds
 *  a's message with the second word, and until then decides nothing. */
const RULES: FakeRule[] = [
  of("a", { match: "\\n/canary$", slash: true, answer: FIRST }),
  of("a", { match: "\\n/canary2$", slash: true, answer: SECOND }),
  of("a", { match: "^Report on the task", times: 1, answer: says("b", FIRST) }),
  of("a", { match: "^Report on the task", answer: says("b", SECOND) }),
  of("a", { match: "^Round 1\\.", answer: says("b", ROUND_1) }),
  of("a", { answer: { messages: [], done: true } }),
  of("b", { match: `\\[a to b\\] ${SECOND}`, answer: { messages: [], done: true, decision: { word: SECOND } } }),
  of("b", { answer: { messages: [], done: false, decision: null } }),
];

interface Talk {
  ended: string;
  decision: { word: string } | null;
  rounds: number;
  transcript: Array<{ round: number; from: string; to: string; text: string }>;
}

describe("a command between two rounds of a room on the fakes", () => {
  it("the first talk pauses after one round, and the second returns the second word over the whole room", async (t) => {
    const world = fakeWorld(t, { rules: RULES });
    addCalculator(world.projectDir);
    world.workflow("word", WORKFLOW);

    const run = await world.sous("run", "word", "--wait", "--json");

    assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
    const [record] = listRecords(world.paths);
    assert.equal(readState(world.paths, record!.runId)?.status, "completed");
    const { first, second } = (JSON.parse(run.stdout) as { result: { first: Talk; second: Talk } }).result;
    assert.deepEqual([first.ended, first.rounds, first.decision], ["paused", 1, null]);
    assert.deepEqual(first.transcript, [
      { round: 0, from: "a", to: "b", text: FIRST },
      { round: 1, from: "a", to: "b", text: ROUND_1 },
    ]);

    assert.equal(second.ended, "decided");
    assert.deepEqual(second.decision, { word: SECOND });
    // The command between the talks speaks under the last round run, and the second talk's one
    // round comes after the first talk's.
    assert.deepEqual(second.transcript, [...first.transcript, { round: 1, from: "a", to: "b", text: SECOND }]);
    assert.equal(second.rounds, first.rounds + 1);
    assert.deepEqual(readState(world.paths, record!.runId)?.rooms?.[0]?.talks.map((talk) => talk.rounds), [1, 1], "each talk ran one round");

    // The second command, too, went as typed, with the room's text only in its note.
    const command = sentCalls(world.paths, record!.runId).find((call) => call.prompt === "/canary2");
    assert.ok(command?.note, "the run recorded the second command with a note");
    const line = linesOf(world.log(), "a").find((turn) => (turn.texts as string[] | undefined)?.at(-1) === "/canary2");
    assert.deepEqual(line?.texts, [command.note, "/canary2"]);
    assert.equal(line!.rule, 1, "the fake read the second command");
  });
});
