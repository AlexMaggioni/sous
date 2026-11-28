// A send with `in` that sous refuses after the room let it in leaves the room as it was: the room
// counts no send, the member no turn, and the talk after it runs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fakePlace } from "../helpers/fake-steps.js";
import { OPENS } from "../../src/room/prompt.js";
import { linesOf, plain, run, says, turn } from "../helpers/room-fakes.js";

for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[name];

describe("a refused send with in", () => {
  it("leaves the room open for the talk after it", async () => {
    const place = fakePlace([turn("a", null, says([], true)), turn("b", null, says([], true))]);
    const body = `const a = session({ label: 'a', model: 'claude/haiku' })
const b = session({ label: 'b', model: 'claude/haiku' })
const r = room({ name: 'word', goal: 'Agree.', members: [a, b] })
let refused = ''
try { await a.send('Hi.', { in: r, model: 'codex/gpt-fake' }) } catch (error) { refused = error.message }
const t = await r.talk()
return { refused, ended: t.ended, members: t.members }`;
    const { result } = await run(place, body);
    const got = plain(result.result) as { refused: string; ended: string; members: Record<string, { turns: number; done: boolean }> };
    assert.match(got.refused, /on another program than the session's/);
    assert.equal(got.ended, "agreed");
    assert.deepEqual(got.members, { a: { turns: 1, done: true }, b: { turns: 1, done: true } }, "the refused send counts no turn");
    const [first] = linesOf(place, "a");
    assert.ok(first?.texts?.[0]?.includes("Goal:\nAgree."), "a's first room turn still gets the room's rules");
    assert.equal(first?.texts?.[1], OPENS, "a has not spoken, so its first room turn opens the room");
  });
});
