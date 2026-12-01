// What the script wrote for a room counts in the hash of each of its turns: the room's goal, a
// talk's goal, each member's role and the room's opening text. sous's own words around them stay
// out. So a resume after the script changed one of them runs the room's turns again, and a resume
// with other words for sous's text replays them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NEW_MESSAGES, OPENS } from "../../src/room/prompt.js";
import { fakePlace, type FakePlace } from "../helpers/fake-steps.js";
import { journalResume } from "../helpers/journal-resume.js";
import { plain, run, says, turn } from "../helpers/room-fakes.js";

for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[name];

/** What the script writes for the room. Each test changes one part of it. */
interface Written {
  goal: string;
  role: string;
  opening: string;
  talkGoal: string;
}

const BASE: Written = { goal: "Agree on a plan.", role: "You write the plan.", opening: "Here is a first draft.", talkGoal: "Now agree on a name." };

/** Two talks of one round each. The second talk gives a goal of its own. */
const body = (written: Written) => `const a = session({ label: 'a', model: 'claude/haiku' })
const b = session({ label: 'b', model: 'claude/haiku' })
const r = room({ name: 'plan', goal: ${JSON.stringify(written.goal)}, members: [{ session: a, role: ${JSON.stringify(written.role)} }, b], opening: [{ from: 'a', to: 'b', text: ${JSON.stringify(written.opening)} }] })
const first = await r.talk({ rounds: 1 })
const second = await r.talk({ rounds: 1, goal: ${JSON.stringify(written.talkGoal)} })
return [first.ended, second.ended]`;

/** Each member speaks to the other and stays in the talk. */
const RULES = [turn("a", null, says([["b", "Fine."]], false)), turn("b", null, says([["a", "Fine."]], false))];

/** Runs the room as `written` says and gives each turn's hash by member and turn, such as "a 1". `sent` gets the fakes after the run. */
async function hashes(written: Written, extra = {}, sent: (place: FakePlace) => void = () => {}): Promise<Map<string, string>> {
  const place = fakePlace(RULES);
  const { result, journal } = await run(place, body(written), extra);
  assert.deepEqual(plain(result.result), ["paused", "paused"], result.logs.join("\n"));
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  for (const entry of journal) {
    const label = entry.call?.kind === "agent" ? entry.call.label : "?";
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    out.set(`${label} ${count}`, entry.hash);
  }
  assert.deepEqual([...out.keys()].sort(), ["a 1", "a 2", "b 1", "b 2"], "each member took one turn in each talk");
  sent(place);
  return out;
}

/** The turns whose hash differs between two runs. */
function changed(before: Map<string, string>, after: Map<string, string>): string[] {
  return [...before.keys()].filter((key) => before.get(key) !== after.get(key)).sort();
}

describe("a room turn's hash", () => {
  it("takes the room's goal, so every turn of the room hashes apart when the script changes it", async () => {
    const base = await hashes(BASE);
    assert.deepEqual(changed(base, await hashes({ ...BASE, goal: "Agree on a budget." })), ["a 1", "a 2", "b 1", "b 2"]);
  });

  it("takes each member's role", async () => {
    const base = await hashes(BASE);
    assert.deepEqual(changed(base, await hashes({ ...BASE, role: "You check the plan." })), ["a 1", "a 2", "b 1", "b 2"]);
  });

  it("takes the room's opening text", async () => {
    const base = await hashes(BASE);
    assert.deepEqual(changed(base, await hashes({ ...BASE, opening: "Here is another draft." })), ["a 1", "a 2", "b 1", "b 2"]);
  });

  it("takes a talk's goal from that talk on, and leaves the turns before it as they were", async () => {
    const base = await hashes(BASE);
    assert.deepEqual(changed(base, await hashes({ ...BASE, talkGoal: "Now agree on a date." })), ["a 2", "b 2"]);
  });

  it("leaves out sous's own words around what the script wrote", async () => {
    const words = {
      opens: "The talk starts.",
      newMessages: "There is more to read.",
      firstNote: (_room: unknown, label: string) => `Other rules for ${label}.`,
      laterNote: (_room: unknown, label: string) => `Other messages for ${label}.`,
      newGoal: (goal: string) => `Another goal: ${goal}`,
    };
    const prompts = (place: FakePlace) => place.lines().map((line) => line.texts?.[1]);
    let today: unknown[] = [];
    const base = await hashes(BASE, {}, (place) => (today = prompts(place)));
    let other: unknown[] = [];
    assert.deepEqual(changed(base, await hashes(BASE, { rooms: { words } }, (place) => (other = prompts(place)))), []);
    assert.deepEqual([...new Set(today)].sort(), [NEW_MESSAGES, OPENS].sort(), "without other words, the turns get today's prompts");
    assert.deepEqual([...new Set(other)].sort(), [words.newMessages, words.opens].sort(), "the run with other words sends them");
  });

  it("runs the room's turns again on a resume after the script changed the goal", async () => {
    const place = fakePlace(RULES);
    const { journal } = await run(place, body(BASE));
    const ran = place.lines().length;
    assert.equal(ran, 4, "the first run ran four turns");
    const again = await run(place, body({ ...BASE, goal: "Agree on a budget." }), journalResume(journal));
    assert.deepEqual(plain(again.result.result), ["paused", "paused"], again.logs.join("\n"));
    assert.equal(place.lines().length, ran + 4, "each turn runs again");
  });
});
