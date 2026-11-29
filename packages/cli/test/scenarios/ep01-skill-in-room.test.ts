// Engine-protocol scenario 1, a skill in a room. Member a of a room of two sends `/canary` with
// `in`, then the room talks, and b, who decides, returns the code word. The command reaches a's
// program as typed, and the room's text goes in the turn's note, a text of its own before the
// prompt. The run records both: the prompt in the call's agent entry, the note in its journal row.
// The project is the calculator fixture, so the canary is a project skill. The fakes stand in for
// the programs: a's command is answered only when it arrives as the command, and b decides only
// when its turn's text holds a's message with the word.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { addCalculator, CODE_WORDS } from "../helpers/calculator.js";
import { fakeWorld, type FakeRule } from "../helpers/fake-world.js";
import { linesOf, sentCalls } from "../helpers/sent.js";

const WORD = CODE_WORDS.canary;
const GOAL = "Member a knows a code word. Get it to b, who returns it.";
const MODELS = { claude: "claude/haiku", codex: "codex/gpt-fake" } as const;
type Program = keyof typeof MODELS;
/** The text each program gets for the prompt `/canary`. Codex reads no slash command from text, so
 *  there the step sends the project skill's $ name with the skill. */
const SAID = { claude: "/canary", codex: "$canary" } as const;

/** The workflow of scenario 1, with a on `first` and b on `second`. */
const workflow = (first: Program, second: Program) => `export const meta = { name: 'word', description: 'A skill in a room' }
const a = session({ label: 'a', model: '${MODELS[first]}' }), b = session({ label: 'b', model: '${MODELS[second]}' })
const r = room({ name: 'word', goal: ${JSON.stringify(GOAL)},
  members: [a, b], decider: b, schema: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] } })
await a.send('/canary', { in: r })
return await r.talk()`;

/** A rule for the turns of the member `label`. */
const of = (label: string, rule: FakeRule): FakeRule => ({ system: `Task label: ${label}\\b`, ...rule });

/** a's command gets the word only as the command its program reads. Its report turn, the answer
 *  of the send, tells b the word. a says nothing in round 1. b decides once its text holds a's
 *  message, and until then decides nothing. */
const rules = (first: Program): FakeRule[] => [
  of("a", first === "claude" ? { match: "\\n/canary$", slash: true, answer: WORD } : { match: "\\n\\$canary$", answer: WORD }),
  of("a", { match: "^Report on the task", answer: { messages: [{ to: "b", text: WORD }], done: false } }),
  of("a", { answer: { messages: [], done: true } }),
  of("b", { match: `\\[a to b\\] ${WORD}`, answer: { messages: [], done: true, decision: { word: WORD } } }),
  of("b", { answer: { messages: [], done: false, decision: null } }),
];

for (const [first, second] of [
  ["claude", "codex"],
  ["codex", "claude"],
] as const) {
  describe(`a skill in a room, with a on the fake ${first} and b on the fake ${second}`, () => {
    it("b returns the word, and a's first turn got /canary as typed with the room's text only in its note", async (t) => {
      const world = fakeWorld(t, { rules: rules(first) });
      addCalculator(world.projectDir);
      world.workflow("word", workflow(first, second));

      const run = await world.sous("run", "word", "--wait", "--json");

      assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
      const [record] = listRecords(world.paths);
      assert.equal(readState(world.paths, record!.runId)?.status, "completed");
      const { result } = JSON.parse(run.stdout) as { result: { ended: string; decision: { word: string }; rounds: number; transcript: unknown[] } };
      assert.equal(result.decision.word, WORD);
      assert.deepEqual([result.ended, result.rounds], ["decided", 1]);
      assert.deepEqual(result.transcript, [{ round: 0, from: "a", to: "b", text: WORD }]);

      // The run's record of a's first turn: the prompt as typed, the room's text in the note.
      const [command] = sentCalls(world.paths, record!.runId);
      assert.equal(command!.label, "a");
      assert.equal(command!.prompt, "/canary");
      assert.ok(command!.note?.includes(`Goal:\n${GOAL}`), `the note holds the room's goal:\n${command!.note}`);
      assert.ok(command!.note?.includes("How the room works:"), `the note holds the room's rules:\n${command!.note}`);

      // The program got the same: the note as a text of its own, then the command, and the
      // command's rule answered it.
      const [line] = linesOf(world.log(), "a");
      assert.deepEqual(line!.texts, [command!.note, SAID[first]]);
      assert.equal(line!.rule, 0, "the fake read the command");
      const skills = (line!.skills as Array<{ name: string }> | undefined)?.map((skill) => skill.name);
      assert.deepEqual(skills, first === "codex" ? ["canary"] : undefined, "Codex got the project skill with its $ name");
    });
  });
}
