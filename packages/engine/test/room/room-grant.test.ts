// What a room turn's say reaches (DESIGN "Grants", "Rooms"; the room half of scenario 13 of
// ACCEPTANCE.md). Inside a room turn a say reaches that room's members, and "all" means them. It
// goes into the room's transcript and never into the run's message store. A say to a session in no
// room with the member is refused with outside_grant, and the turn goes on. A session the script's
// can.say names gets its message through the store, as on a plain send. A send without `in` to a
// member is an ordinary step outside the room, so its say reaches no room.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { readJsonLines } from "../../src/json-file.js";
import type { RecordedCall } from "../../src/protocol/calls.js";
import type { QueuedMessage } from "../../src/protocol/queue.js";
import { reachLine, WORDS } from "../../src/protocol/words.js";
import { openMessageStore } from "../../src/runs/persistence/message-store.js";
import { createSteps } from "../../src/steps/steps.js";
import type { JournalEntry } from "../../src/workflow.js";
import { fakePlace, onFakes } from "../helpers/fake-steps.js";
import { plain, run, says, turn } from "../helpers/room-fakes.js";

for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[name];

const base = mkdtempSync(join(tmpdir(), "sous-room-grant-"));
after(() => rmSync(base, { recursive: true, force: true }));
let files = 0;

/** A message store on a file of its own, and the messages stored in it so far. */
function store() {
  const file = join(base, `messages-${++files}.jsonl`);
  return { queue: openMessageStore(file), stored: (): QueuedMessage[] => (existsSync(file) ? readJsonLines<QueuedMessage>(file) : []) };
}

/** The rows of the step with this label, in call order. */
const rowsOf = (journal: JournalEntry[], label: string) => journal.filter((row) => row.call?.label === label).sort((a, b) => a.index - b.index);

/** The calls of a row with this tool. */
const callsOf = (row: JournalEntry | undefined, tool: string): RecordedCall[] => (row?.toolCalls ?? []).filter((call) => call.tool === tool);

/** A refused call's code, else undefined. */
const codeOf = (call: RecordedCall | undefined) => (call?.reply as { code?: string } | undefined)?.code;

const say = (to: string[] | "all", text: string) => ({ tool: "say", args: { to, text } });
const DONE = { tool: "report", args: { status: "done" } };

/** Three members, a, b and c, and o, a session in no room. a's can.say names o when `grant` is set. */
const handles = (grant: boolean) => `const o = session({ label: 'o', model: 'claude/haiku' })
const a = session({ label: 'a', model: 'claude/haiku'${grant ? ", can: { say: [o] }" : ""} })
const b = session({ label: 'b', model: 'claude/haiku' })
const c = session({ label: 'c', model: 'claude/haiku' })
const r = room({ name: 'x', goal: 'Agree.', members: [a, b, c] })`;

/** Runs the body on the fakes with a message store of its own. */
async function inRoom(rules: object[], body: string) {
  const { queue, stored } = store();
  const place = fakePlace(rules);
  const ran = await run(place, body, {}, createSteps(onFakes(place, { queue })));
  return { ...ran, stored, place };
}

describe("a room turn's say", () => {
  it("a member of room x saying to a session in no room with it is refused with outside_grant, and the turn goes on", async () => {
    const { result, journal, stored } = await inRoom(
      [turn("a", 1, { calls: [say(["o"], "Psst."), say("all", "Use the log."), DONE] }), turn("b", 1, says([], true)), turn("c", 1, says([], true))],
      `${handles(false)}\nreturn await r.talk()`,
    );
    const [out, all] = callsOf(rowsOf(journal, "a")[0], "say");
    assert.equal(codeOf(out), "outside_grant", JSON.stringify(out?.reply));
    assert.ok(out?.reply.text.includes(WORDS.grant.outOfReach(["o"])), out?.reply.text);
    assert.ok(out?.reply.text.endsWith(` ${reachLine(["b", "c"])}`), `the reply ends with a's reach, the other members: ${out?.reply.text}`);
    assert.equal(out?.message, undefined);
    assert.equal(all?.reply.accepted, true, "the turn went on and its next say was taken");
    assert.equal(rowsOf(journal, "a")[0]?.recoveries?.refusedCalls, 1);
    const got = plain(result.result) as { ended: string; transcript: unknown[] };
    assert.deepEqual(got.transcript, [{ round: 1, from: "a", to: "all", text: "Use the log." }]);
    assert.equal(got.ended, "agreed");
    assert.deepEqual(stored(), [], "the store holds no message");
  });

  it("all in a room turn means that room's members, and none of the sessions its grant names outside the room", async () => {
    const { result, journal, stored } = await inRoom(
      [turn("a", 1, { calls: [say("all", "Hello."), DONE] }), turn("b", 1, says([], true)), turn("c", 1, says([], true))],
      `${handles(true)}\nreturn await r.talk()`,
    );
    const [all] = callsOf(rowsOf(journal, "a")[0], "say");
    assert.deepEqual(all?.reply, { accepted: true, text: WORDS.said(["b", "c"]) });
    assert.equal(all?.message, undefined, "a say to the room goes into its transcript only");
    assert.deepEqual((plain(result.result) as { transcript: unknown[] }).transcript, [{ round: 1, from: "a", to: "all", text: "Hello." }]);
    assert.deepEqual(stored(), [], "o gets nothing");
  });

  it("a say that names a member and a session the grant names outside the room stores only that session's message", async () => {
    const { result, journal, stored } = await inRoom(
      [
        turn("a", 1, { calls: [say(["b", "o"], "Both of you."), DONE] }),
        turn("b", 1, says([], true)),
        turn("c", 1, says([], true)),
        turn("o", null, { match: "Anything new\\?", calls: [{ tool: "report", args: { status: "done", result: "Seen." } }] }),
      ],
      `${handles(true)}\nconst talk = await r.talk()\nreturn { talk, seen: await o.send('Anything new?') }`,
    );
    const [both] = callsOf(rowsOf(journal, "a")[0], "say");
    assert.deepEqual(both?.reply, { accepted: true, text: WORDS.said(["b", "o"]) });
    assert.deepEqual(both?.message?.to.map((ref) => ref.label), ["o"], "only o's message goes to the store");
    const got = plain(result.result) as { talk: { transcript: unknown[] }; seen: string };
    assert.deepEqual(got.talk.transcript, [{ round: 1, from: "a", to: "b", text: "Both of you." }]);
    assert.deepEqual(stored().map((message) => message.to.label), ["o"]);
    assert.equal(got.seen, "Seen.");
    const [seen] = rowsOf(journal, "o");
    assert.deepEqual(seen?.deliveries?.map((delivery) => delivery.text), ["Both of you."], "o reads it at the start of its next turn");
  });

  it("a send without in to a member reaches no room", async () => {
    const { result, journal, stored } = await inRoom(
      [
        turn("a", 1, says([], true)),
        turn("b", 1, says([], true)),
        turn("c", 1, says([], true)),
        turn("a", null, { match: "Tell b\\.$", calls: [say(["b"], "Late."), say("all", "Late."), DONE] }),
      ],
      // a's grant reaches o, so its turn lists say, and the room's check is what refuses all.
      `${handles(true)}\nconst first = await r.talk()\nawait a.send('Tell b.')\nreturn { first, second: await r.talk() }`,
    );
    const [late] = rowsOf(journal, "a").slice(-1);
    assert.deepEqual(
      callsOf(late, "say").map((call) => codeOf(call)),
      ["outside_grant", "outside_grant"],
    );
    assert.ok(callsOf(late, "say")[1]?.reply.text.includes(WORDS.grant.allOutsideRoom), "all names a room's members, and this turn is in none");
    const got = plain(result.result) as { first: { transcript: unknown[] }; second: { ended: string; transcript: unknown[] } };
    assert.deepEqual(got.second.transcript, [], "nothing joined the room's transcript");
    assert.equal(got.second.ended, "quiet", "nobody in the room has a message to read");
    assert.deepEqual(stored(), []);
  });
});
