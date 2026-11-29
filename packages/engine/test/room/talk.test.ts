// room() makes a room and starts nothing. <room>.talk() runs its rounds, and a later talk goes on
// from the transcript as it stands. send(text, { in: room }) gives a member text of its own: the
// prompt goes as typed, and the room's text goes in the note block, as in every room turn. The
// prompt of a room turn is "The room opens." in round 1 of the room's first talk, and "You have
// new messages." after it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowError, WorkflowErrorCode } from "../../src/errors.js";
import type { PlannedRequest } from "../../src/steps/agent-run.js";
import { createSteps } from "../../src/steps/steps.js";
import { fakePlace, plantSkill, said, type FakeLine, type FakePlace } from "../helpers/fake-steps.js";
import { hasSchema, linesOf, plain, run, says, turn } from "../helpers/room-fakes.js";
import { reporting } from "../helpers/runners.js";

for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[name];

const GOAL = "Member a knows a code word. Get it to b, who returns it.";
const SECOND_GOAL = "Now b returns the second code word.";
const OPENS = "The room opens.";
const NEW_MESSAGES = "You have new messages.";
const WORD_SCHEMA = "{ type: 'object', properties: { word: { type: 'string' } }, required: ['word'] }";

const MODELS = { claude: "claude/haiku", codex: "codex/gpt-fake" } as const;
type Program = keyof typeof MODELS;

/** Scenario 1's room, with a on `first` and b, who decides, on `second`. */
const handles = (first: Program, second: Program) => `const a = session({ label: 'a', model: '${MODELS[first]}' })
const b = session({ label: 'b', model: '${MODELS[second]}' })
const r = room({ name: 'word', goal: ${JSON.stringify(GOAL)}, members: [a, b], decider: b, schema: ${WORD_SCHEMA} })`;

/** A rule for a member's turn of a send with a canary command, as Claude Code or Codex reads it, whose report gives its answer. */
const commandTurn = (label: string, fields: object) => turn(label, null, { match: "^[/$]canary", ...fields });

/** The note and the prompt of a turn line: its first text and its last. */
const noteOf = (line: FakeLine | undefined) => (line?.texts?.length === 2 ? line.texts[0] : undefined);
const promptOf = (line: FakeLine | undefined) => line?.texts?.at(-1) ?? line?.prompt;

/** Each text of the member's lines, every line's texts after one another. */
const textsOf = (place: FakePlace, label: string) => linesOf(place, label).flatMap((line) => line.texts ?? [line.prompt]);

type TalkResult = { ended: string; decision: unknown; rounds: number; transcript: unknown[]; members: Record<string, { turns: number; done: boolean }> };

for (const [first, second] of [
  ["claude", "codex"],
  ["codex", "claude"],
] as const) {
  describe(`a room with a on ${first} and b on ${second}`, () => {
    it("runs a's command as typed, with the room's text only in its note, and b returns the word", async () => {
      const place = fakePlace([
        commandTurn("a", says([], false)),
        turn("a", 1, says([["b", "PLUM-47"]], false)),
        turn("b", 1, says([], false, { decision: null })),
        turn("b", 2, says([], true, { decision: { word: "PLUM-47" } })),
      ]);
      plantSkill(place, "canary");
      const { result } = await run(place, `${handles(first, second)}\nawait a.send('/canary', { in: r })\nreturn await r.talk()`);
      assert.deepEqual(plain(result.result), {
        ended: "decided",
        decision: { word: "PLUM-47" },
        rounds: 2,
        transcript: [{ round: 1, from: "a", to: "b", text: "PLUM-47" }],
        members: { a: { turns: 2, done: false }, b: { turns: 2, done: true } },
      });

      const [command] = linesOf(place, "a");
      assert.equal(command?.texts?.length, 2, `a's first turn has a note and a prompt: ${JSON.stringify(command?.texts)}`);
      assert.equal(promptOf(command), said(first, "/canary"), "the prompt is the command as typed");
      assert.ok(noteOf(command)?.includes(`Goal:\n${GOAL}`), `the note holds the goal:\n${noteOf(command)}`);
      assert.ok(noteOf(command)?.includes("How the room works:"), "the note holds the room's rules");
      assert.equal(textsOf(place, "a").filter((text) => text.includes(GOAL)).length, 1, "no other text of a's holds the goal");

      const [, round1] = linesOf(place, "a").filter((line) => line.texts !== undefined);
      assert.equal(promptOf(round1), OPENS, "a's turn in round 1 of the first talk");
      assert.ok(!noteOf(round1)?.includes("How the room works:"), "a read the rules in its send");
      const b = linesOf(place, "b");
      assert.deepEqual(b.map(promptOf), [OPENS, NEW_MESSAGES]);
      assert.ok(noteOf(b[1])?.includes("[a to b] PLUM-47"), `b's note holds a's message:\n${noteOf(b[1])}`);
    });
  });
}

describe("a talk between two rounds", () => {
  it("pauses after its rounds, takes a command whose message joins the transcript, and goes on with a new goal", async () => {
    const place = fakePlace([
      commandTurn("a", { times: 1, ...says([], false) }),
      commandTurn("a", says([["b", "KIWI-82"]], false)),
      turn("a", 1, says([["b", "PLUM-47"]], false)),
      turn("b", 1, says([], false, { decision: null })),
      turn("a", 2, says([], true)),
      turn("b", 2, says([], true, { decision: { word: "KIWI-82" } })),
    ]);
    plantSkill(place, "canary");
    plantSkill(place, "canary2");
    const { result } = await run(
      place,
      `${handles("claude", "codex")}
await a.send('/canary', { in: r })
const first = await r.talk({ rounds: 1 })
await a.send('/canary2', { in: r })
const second = await r.talk({ goal: ${JSON.stringify(SECOND_GOAL)} })
return { first, second }`,
    );
    const got = plain(result.result) as { first: TalkResult; second: TalkResult };
    assert.deepEqual([got.first.ended, got.first.rounds, got.first.decision], ["paused", 1, null]);
    assert.deepEqual(got.first.transcript, [{ round: 1, from: "a", to: "b", text: "PLUM-47" }]);
    assert.deepEqual(got.second, {
      ended: "decided",
      decision: { word: "KIWI-82" },
      rounds: 2,
      transcript: [
        { round: 1, from: "a", to: "b", text: "PLUM-47" },
        { round: 1, from: "a", to: "b", text: "KIWI-82" },
      ],
      members: { a: { turns: 4, done: true }, b: { turns: 2, done: true } },
    });

    const a = linesOf(place, "a").filter((line) => line.texts !== undefined);
    const command = a.find((line) => promptOf(line) === "/canary2");
    assert.ok(command, `a's second command: ${JSON.stringify(a.map(promptOf))}`);
    assert.ok(!noteOf(command)?.includes("How the room works:"), `a read the rules already:\n${noteOf(command)}`);
    assert.ok(!noteOf(command)?.includes("Goal:"), "nor does the note give the goal again");
    const round2 = [linesOf(place, "a").at(-1), linesOf(place, "b").at(-1)];
    for (const line of round2) {
      assert.equal(promptOf(line), NEW_MESSAGES);
      assert.ok(noteOf(line)?.startsWith("Round 2. "), `round numbers go on:\n${noteOf(line)}`);
      assert.ok(noteOf(line)?.includes(`New goal:\n${SECOND_GOAL}`), `each member reads the new goal:\n${noteOf(line)}`);
    }
    assert.ok(noteOf(round2[1])?.includes("[a to b] PLUM-47\n[a to b] KIWI-82"), "b reads both messages it had not read");
  });
});

describe("a room on a runner of its own", () => {
  it("gives the runner the command as typed and the room's text as the note", async () => {
    const seen: Array<{ prompt: string; request: PlannedRequest }> = [];
    const place = fakePlace();
    const agent = createSteps({
      cwd: place.cwd,
      inner: reporting({
        run: async (prompt: string, request: PlannedRequest) => {
          seen.push({ prompt, request });
          // The runner reports itself, and its blank text leaves the report to it. The send with in
          // is an ordinary step, so its report gives the answer.
          if (prompt === "/canary") request.report?.({ status: "done", result: "Canary." });
          else request.report?.(request.label === "b" ? { status: "done", result: { decision: { word: "PLUM-47" }, next: null } } : { status: "done" });
          return "";
        },
      }),
    });
    const { result } = await run(place, `${handles("claude", "claude")}\nawait a.send('/canary', { in: r })\nreturn await r.talk()`, {}, agent);
    assert.deepEqual((plain(result.result) as TalkResult).decision, { word: "PLUM-47" });
    assert.equal(seen[0]?.prompt, "/canary");
    assert.ok(seen[0]?.request.note?.includes(`Goal:\n${GOAL}`), `the note holds the room's text:\n${seen[0]?.request.note}`);
    assert.deepEqual(seen.slice(1).map((call) => call.prompt), [OPENS, OPENS]);
  });
});

describe("how talks follow one another", () => {
  const room = (more: string) => `const a = session({ label: 'a', model: 'claude/haiku' })
const b = session({ label: 'b', model: 'claude/haiku' })
const r = room({ name: 'word', goal: 'Agree.', members: [a, b]${more} })`;

  it("starts nothing at room()", async () => {
    const place = fakePlace();
    const { result } = await run(place, `${room("")}\nreturn typeof r.talk`);
    assert.equal(result.result, "function");
    assert.deepEqual(place.lines(), [], "no turn ran");
  });

  it("ends decided when the round that decides is the last of its rounds", async () => {
    const place = fakePlace([turn("a", 1, says([["b", "Go."]], false)), turn("b", 1, says([], true, { decision: "go" }))]);
    const { result } = await run(place, `${room(", decider: b")}\nreturn await r.talk({ rounds: 1 })`);
    const got = plain(result.result) as TalkResult;
    assert.deepEqual([got.ended, got.decision, got.rounds], ["decided", "go", 1]);
  });

  it("ends limit when its rounds and the room's maxRounds run out in the same round", async () => {
    const place = fakePlace([turn("a", 1, says([["b", "More."]], false)), turn("b", 1, says([["a", "More."]], false))]);
    const { result } = await run(place, `${room(", maxRounds: 1")}\nreturn await r.talk({ rounds: 1 })`);
    const got = plain(result.result) as TalkResult;
    assert.deepEqual([got.ended, got.rounds], ["limit", 1]);
  });

  it("ends limit at once, with no turn, on a room whose maxRounds are spent", async () => {
    const place = fakePlace([turn("a", 1, says([["b", "More."]], false)), turn("b", 1, says([["a", "More."]], false))]);
    const { result } = await run(place, `${room(", maxRounds: 1")}\nconst first = await r.talk()\nconst second = await r.talk({ goal: 'Agree again.' })\nreturn { first, second }`);
    const got = plain(result.result) as { first: TalkResult; second: TalkResult };
    assert.deepEqual([got.first.ended, got.second.ended, got.second.rounds], ["limit", "limit", 1]);
    assert.equal(place.lines().length, 2, "the second talk ran no turn");
  });

  it("gives the decider no last turn when it pauses", async () => {
    const place = fakePlace([
      turn("b", null, { match: "The room ends now", ...says([], true, { decision: "never" }) }),
      turn("a", 1, says([["b", "Wait."]], false)),
      turn("b", 1, says([["a", "Wait."]], false, { decision: null })),
    ]);
    const { result } = await run(place, `${room(", decider: b")}\nreturn await r.talk({ rounds: 1 })`);
    const got = plain(result.result) as TalkResult;
    assert.deepEqual([got.ended, got.decision, got.rounds], ["paused", null, 1]);
    assert.equal(place.lines().length, 2, "no last turn");
  });

  it("ends quiet at once, with no turn, when nobody has a message it has not read", async () => {
    const place = fakePlace([turn("a", 1, says([], false)), turn("b", 1, says([], false))]);
    const { result } = await run(place, `${room("")}\nconst first = await r.talk()\nconst second = await r.talk()\nreturn { first, second }`);
    const got = plain(result.result) as { first: TalkResult; second: TalkResult };
    assert.deepEqual([got.first.ended, got.first.rounds], ["quiet", 1]);
    assert.deepEqual([got.second.ended, got.second.decision, got.second.rounds], ["quiet", null, 1], "the second talk runs no round");
    assert.equal(place.lines().length, 2, "the second talk ran no turn");
  });
});

describe("what a room refuses", () => {
  const HANDLES = `const a = session({ label: 'a', model: 'claude/haiku' })
const b = session({ label: 'b', model: 'claude/haiku' })
const c = session({ label: 'c', model: 'claude/haiku' })
const r = room({ name: 'word', goal: 'Agree.', members: [a, b] })`;
  const cases: Array<[string, string, RegExp]> = [
    ["a send in a room from a handle that is not a member", "await c.send('Hi.', { in: r })", /^session "c": c is not a member of the room "word", so it can't send in it/],
    ["a send in a room while it talks", "const t = r.talk()\nt.catch(() => {})\nawait a.send('Hi.', { in: r })\nawait t", /^session "a": a send\(\) in the room "word" is refused while the room talks/],
    ["a second talk while one runs", "const t = r.talk()\nt.catch(() => {})\nawait r.talk()\nawait t", /^room "word": talk\(\) runs while another talk\(\) of the room runs/],
    ["in set to something that is not a room", "await a.send('Hi.', { in: 'word' })", /^session "a": in is a room that room\(\) made/],
    ["a talk of no rounds", "await r.talk({ rounds: 0 })", /^talk\(\): rounds is a whole number of 1 or more, got 0/],
    ["a talk with an option it does not know", "await r.talk({ turns: 'in order' })", /^talk\(\): turns is not a talk\(\) option\. talk\(\) takes rounds and goal\./],
    ["a talk with an empty goal", "await r.talk({ goal: ' ' })", /^talk\(\): goal is a text/],
    ["a send outside the room to a member while the room talks", "const t = r.talk()\nt.catch(() => {})\nawait a.send('Hi.')\nawait t", /^session "a": a send\(\) outside the room "word" is refused while the room talks/],
    ["agent() in a room", "await agent('Hi.', { in: r })", /^agent\(\) takes no in\. Only a member's send\(\) goes into a room\./],
  ];
  it("takes a schema beside in, which the send's report must fit", async () => {
    const place = fakePlace([turn("a", null, { match: "Name a word\\.$", calls: [{ tool: "report", args: { status: "done", result: { word: "plum" } } }] })]);
    const { result } = await run(place, `${HANDLES}\nreturn await a.send('Name a word.', { in: r, schema: ${WORD_SCHEMA} })`);
    assert.deepEqual(plain(result.result), { word: "plum" });
    assert.ok(hasSchema(linesOf(place, "a")[0]?.texts?.[0] ?? ""), "the note gives the send's schema");
  });

  it("treats schema: null beside in as a send without in treats it: no report fits it, so the step ends with no report", async () => {
    const failure = async (options: string) => {
      const place = fakePlace([turn("a", null, { calls: [{ tool: "report", args: { status: "done", result: "Plum." } }] })]);
      let failed: unknown;
      await assert.rejects(run(place, `${HANDLES}\nreturn await a.send('Name a word.', ${options})`), (error: unknown) => {
        failed = error;
        return error instanceof WorkflowError;
      });
      const error = failed as WorkflowError;
      return [error.code, error.message];
    };
    const inRoom = await failure("{ in: r, schema: null }");
    assert.equal(inRoom[0], WorkflowErrorCode.NO_REPORT, String(inRoom[1]));
    assert.deepEqual(inRoom, await failure("{ schema: null }"));
  });

  // A talk the script leaves running fails once the run stops it, as any step left running does,
  // so the script catches it.
  for (const [what, body, message] of cases) {
    it(`refuses ${what}`, async () => {
      const place = fakePlace([turn("a", null, { hold: "never", ...says([], false) }), turn("b", null, { hold: "never", ...says([], false) })]);
      await assert.rejects(run(place, `${HANDLES}\n${body}`), (error: unknown) => {
        assert.ok(error instanceof WorkflowError, `${what}: ${String(error)}`);
        assert.equal(error.code, WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, `${what}: ${error.message}`);
        assert.match(error.message, message, what);
        return true;
      });
    });
  }
});
