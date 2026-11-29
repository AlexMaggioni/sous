// A room's words are sous's own: its rules, the messages in its notes and the prompts
// "The room opens." and "You have new messages.". They stay out of the call's hash, so a run
// resumed with other words replays every turn and calls no program.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OPENS } from "../../src/room/prompt.js";
import type { JournalEntry } from "../../src/workflow.js";
import { fakePlace } from "../helpers/fake-steps.js";
import { journalResume } from "../helpers/journal-resume.js";
import { linesOf, plain, run, says, wordsOf } from "../helpers/room-fakes.js";

for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[name];

const BODY = `const a = session({ label: 'a', model: 'claude/haiku' })
const b = session({ label: 'b', model: 'claude/haiku' })
const r = room({ name: 'word', goal: 'Agree on a word.', members: [a, b], decider: b })
await a.send('Read the brief first.', { in: r })
const first = await r.talk()
const second = await r.talk({ goal: 'Agree on a colour too.' })
return { first, second }`;

/** Other words for every part of the room's text. */
const OTHER = {
  opens: "The talk starts.",
  newMessages: "There is more to read.",
  firstNote: (_room: unknown, label: string) => `Other rules for ${label}.`,
  laterNote: (_room: unknown, label: string) => `Other messages for ${label}.`,
  newGoal: (goal: string) => `Another goal: ${goal}`,
  decideNow: () => "Decide, please.",
};

/** The stand-ins' answers: a's send, then both talks. Each talk's first round decides. */
const RULES = [
  { system: "Task label: a\\b", match: "Read the brief first\\.$", ...says([["b", "I read it."]], true) },
  { system: "Task label: a\\b", ...says([["b", "Plum."]], false) },
  { system: "Task label: b\\b", ...says([["a", "Plum it is."]], false, { decision: "plum" }) },
];

describe("a room's words", () => {
  it("come from the room's dependencies, and stay out of the call's hash", async () => {
    const place = fakePlace(RULES);
    const journal: JournalEntry[] = [];
    const before = await run(place, BODY, { onAgentJournal: (entry) => journal.push(entry) });
    const ran = place.lines().length;
    assert.equal(linesOf(place, "b")[0]?.texts?.[1], OPENS, "without other words, the room opens with today's prompt");
    assert.ok(ran >= 5, `the first run ran the send and both talks: ${ran} turns`);
    const again = await run(place, BODY, { ...journalResume(journal), rooms: { words: OTHER } });
    assert.deepEqual(plain(again.result.result), plain(before.result.result), "the resumed run returns the same talks");
    assert.equal(place.lines().length, ran, "no stand-in is called");
    assert.deepEqual(
      (plain(again.result.result) as { second: { transcript: unknown[] } }).second.transcript,
      [
        { round: 0, from: "a", to: "b", text: "I read it." },
        { round: 1, from: "a", to: "b", text: "Plum." },
        { round: 1, from: "b", to: "a", text: "Plum it is." },
        { round: 2, from: "a", to: "b", text: "Plum." },
        { round: 2, from: "b", to: "a", text: "Plum it is." },
      ],
      "the replay rebuilt the transcript from the say calls of the rows",
    );

    // The same run from the start with the other words sends them, so the resume above had other words to hash.
    const fresh = fakePlace(RULES);
    await run(fresh, BODY, { rooms: { words: OTHER } });
    // The members of a round speak at once, so each member's turns are read on their own.
    const [a, b] = [linesOf(fresh, "a"), linesOf(fresh, "b")];
    assert.deepEqual(a.map((line) => wordsOf(line)), [
      ["Other rules for a.", "Read the brief first."],
      ["Other messages for a.", OTHER.opens],
      ["Other messages for a.\n\nAnother goal: Agree on a colour too.", OTHER.newMessages],
    ]);
    assert.deepEqual(b.map((line) => wordsOf(line)), [
      ["Other rules for b.", OTHER.opens],
      ["Other messages for b.\n\nAnother goal: Agree on a colour too.", OTHER.newMessages],
    ]);
  });
});
