// The text readers learn talk() and a send with `in`. room() makes a room and starts nothing, so
// the graph draws no step for it. Each <room>.talk() is the room's step, where the text calls it,
// and a send with `in` is a step of its member's session that speaks in the room. The script's
// reader lists the room at each talk(), and `sous check` refuses what it can see of talk()'s
// options and of `in`. These tests read the text only: no turn runs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkWorkflow } from "../../src/workflows/check.js";
import { workflowFlow } from "../../src/workflows/flow.js";
import { workflowOutline } from "../../src/workflows/outline.js";
import { readWorkflowScript } from "../../src/workflows/script.js";
import { testHome } from "../../src/testing.js";
import { checkLines, flowSteps } from "../helpers/workflow-text.js";

const META = "export const meta = { name: 'pages', description: 'members of a room work alone, then talk', inputs: {} }";

/** The design's example, with a send before the room and one after it. The meta is line 1. */
const PAGES = [
  META,
  "const lead = session({ label: 'lead', model: 'claude/haiku' })",
  "const settings = session({ label: 'settings', model: 'claude/haiku' })",
  "const billing = session({ label: 'billing', model: 'claude/haiku' })",
  "await settings.send('Read the brief.', { label: 'brief' })",
  "const pages = room({ name: 'pages', goal: 'Agree on the pages.', members: [lead, settings, billing], decider: lead, turns: 'moderated' })",
  "await parallel([",
  "  () => settings.send('/prototype Settings page', { in: pages }),",
  "  () => billing.send('/prototype Billing page', { in: pages }),",
  "])",
  "const first = await pages.talk()",
  "await settings.send('/learn-taste', { in: pages, label: 'taste' })",
  "const second = await pages.talk({ goal: 'Agree on the spacing too.', rounds: 2 })",
  "const notes = await lead.send('Write the notes.', { label: 'notes' })",
  "return { first, second, notes }",
];

const MEMBERS = ["lead", "settings", "billing"];

describe("the graph draws a room where it talks", () => {
  it("draws each talk() as the room's step, each send with in as its member's step in the room, and no step for room()", () => {
    const flow = workflowFlow(PAGES.join("\n"));
    const drawn = flowSteps(flow.nodes).map((step) => ({
      kind: step.kind,
      label: step.label,
      line: step.line,
      ...(step.members ? { members: step.members } : {}),
      ...(step.kind === "room" ? { prompt: step.prompt, result: step.result } : {}),
      options: step.options,
    }));
    assert.deepEqual(drawn, [
      { kind: "agent", label: "brief", line: 5, options: { session: "settings" } },
      { kind: "agent", label: "settings", line: 8, options: { session: "settings", continues: "brief", room: "pages" } },
      { kind: "agent", label: "billing", line: 9, options: { session: "billing", room: "pages" } },
      { kind: "room", label: "pages", line: 11, members: MEMBERS, prompt: "Agree on the pages.", result: "first", options: { turns: "moderated", decider: "lead" } },
      { kind: "agent", label: "taste", line: 12, options: { session: "settings", continues: "pages", room: "pages" } },
      { kind: "room", label: "pages", line: 13, members: MEMBERS, prompt: "Agree on the spacing too.", result: "second", options: { turns: "moderated", decider: "lead", rounds: 2 } },
      { kind: "agent", label: "notes", line: 14, options: { session: "lead", continues: "pages" } },
    ]);
    assert.deepEqual(flow.notes, []);
  });

  it("draws no step for a room that never talks, and its members go on from their own sends", () => {
    const flow = workflowFlow(
      [
        META,
        "const a = session({ label: 'a' })",
        "const b = session({ label: 'b' })",
        "await a.send('Hello.', { label: 'hello' })",
        "const idle = room({ name: 'idle', goal: 'x', members: [a, b] })",
        "await a.send('Again.', { label: 'again' })",
      ].join("\n"),
    );
    assert.deepEqual(
      flowSteps(flow.nodes).map((step) => [step.kind, step.label, step.options?.continues]),
      [
        ["agent", "hello", undefined],
        ["agent", "again", "hello"],
      ],
    );
    assert.deepEqual(flow.notes, []);
  });

  it("draws a talk() on a room made at run time with a label it can't know, and none on a value that is no room", () => {
    const flow = workflowFlow([META, "async function meet(r) { return await r.talk() }", "await meet(args.room)", "const chat = { talk: () => 'hi' }", "chat.talk()"].join("\n"));
    assert.deepEqual(
      flowSteps(flow.nodes).map((step) => [step.kind, step.label, step.line, step.dynamic]),
      [["room", "{r}", 2, true]],
    );
    assert.deepEqual(flow.notes, ["The talk() on line 2 goes to a room made at run time, so its name and members are not known."]);
  });

  it("notes a talk() it can't follow, and not a room() it can't follow, since room() runs no step", () => {
    const flow = workflowFlow(
      [
        META,
        "const a = session({ label: 'a' })",
        "const b = session({ label: 'b' })",
        "const r = room({ goal: 'x', members: [a, b] })",
        "const made = [1].sort(() => room({ goal: 'y', members: [a, b] }))",
        "const lost = [1].sort(() => r.talk())",
      ].join("\n"),
    );
    assert.deepEqual(flow.notes, ["The step on line 6 is inside a function sous can't follow, so the graph leaves it out."]);
  });
});

describe("the script's reader and the outline list a room at each talk()", () => {
  it("lists the room at each talk(), each send with in as an agent call, and nothing at room()", () => {
    const { refs } = readWorkflowScript(PAGES.join("\n"));
    assert.deepEqual(refs.calls, [
      { kind: "agent", label: "brief", model: "claude/haiku", session: "settings" },
      { kind: "agent", label: "settings", model: "claude/haiku", session: "settings" },
      { kind: "agent", label: "billing", model: "claude/haiku", session: "billing" },
      { kind: "room", label: "pages", members: MEMBERS },
      { kind: "agent", label: "taste", model: "claude/haiku", session: "settings" },
      { kind: "room", label: "pages", members: MEMBERS },
      { kind: "agent", label: "notes", model: "claude/haiku", session: "lead" },
    ]);
    assert.deepEqual(
      refs.rooms.map((room) => room.line),
      [6],
      "room() is still read for its options",
    );
  });

  it("shows the room at each talk() in sous workflows show", () => {
    const { paths, projectDir } = testHome({ pages: PAGES.join("\n") });
    const outline = workflowOutline(paths, projectDir, "pages");
    assert.deepEqual(
      outline.steps.filter((step) => step.kind === "room"),
      [
        { step: "pages", kind: "room", members: MEMBERS },
        { step: "pages", kind: "room", members: MEMBERS },
      ],
    );
  });
});

/** Three handles on lines 2 to 4, and a room of a and b named pick on line 5. A call on the next line is on line 6. */
const ROOM = [
  "const a = session({ label: 'a', model: 'claude/haiku' })",
  "const b = session({ label: 'b', model: 'claude/haiku' })",
  "const c = session({ label: 'c', model: 'claude/haiku' })",
  "const r = room({ name: 'pick', goal: 'x', members: [a, b] })",
];

const check = (...lines: string[]) => checkLines("pages", [META, ...lines]);

/** Each call with one wrong part, and what `sous check` says of it. */
const WRONG: Array<[string, string]> = [
  ["await r.talk({ goal: 'y', size: 2 })", 'talk of room "pick" (line 6): size is not a talk() option. talk() takes rounds and goal.'],
  ["await r.talk({ round: 1 })", 'talk of room "pick" (line 6): round is not a talk() option. talk() takes rounds and goal.'],
  ["await r.talk({ rounds: 0 })", 'talk of room "pick" (line 6): rounds is a whole number of 1 or more, got 0'],
  ["await r.talk({ rounds: -1 })", 'talk of room "pick" (line 6): rounds is a whole number of 1 or more, got -1'],
  ["await r.talk({ rounds: 2.5 })", 'talk of room "pick" (line 6): rounds is a whole number of 1 or more, got 2.5'],
  ["await r.talk({ rounds: '3' })", 'talk of room "pick" (line 6): rounds is a whole number of 1 or more, got "3"'],
  ["await room({ goal: 'x', members: [a, b] }).talk({ rounds: true })", "talk (line 6): rounds is a whole number of 1 or more, got true"],
  ["await r.talk({ goal: ' ' })", 'talk of room "pick" (line 6): goal is a text, the room\'s new goal'],
  ["await r.talk({ goal: 5 })", 'talk of room "pick" (line 6): goal is a text, the room\'s new goal'],
  ["await room({ goal: 'x', members: [a, b] }).talk({ goal: '' })", "talk (line 6): goal is a text, the room's new goal"],
  ["await r.talk('go')", 'talk of room "pick" (line 6): takes an options object with rounds and goal'],
  ["await r.talk([1])", 'talk of room "pick" (line 6): takes an options object with rounds and goal'],
  ["await r.talk(null)", 'talk of room "pick" (line 6): takes an options object with rounds and goal'],
  ["await a.send('Draw it.', { in: r, schema: { type: 'object' } })", 'send "a" (line 6): a send with in takes no schema. It answers as a room turn does.'],
  ["await agent('Draw it.', { in: r })", "agent (line 6): agent() takes no in. Only a member's send() goes into a room."],
  ["await c.send('Draw it.', { in: r })", 'send "c" (line 6): c is not a member of the room, so it can\'t send in it'],
  ["await a.send('Draw it.', { in: 'pick' })", 'send "a" (line 6): in is a room that room() made'],
  ["await a.send('Draw it.', { in: a })", 'send "a" (line 6): in is a room that room() made'],
  // The run reads a send with the key in as a send into a room, whatever its value, so it refuses undefined.
  ["await a.send('Draw it.', { in: undefined })", 'send "a" (line 6): in is a room that room() made'],
];

describe("sous check reads talk() and in", () => {
  for (const [call, says] of WRONG) {
    it(`refuses ${call}`, () => {
      assert.deepEqual(check(...ROOM, call).problems, [says]);
    });
  }

  it("finds nothing wrong in the design's example", () => {
    assert.deepEqual(check(...PAGES.slice(1)), { problems: [], notes: [] });
  });

  it("leaves talk() options, rooms and members built in code to the run", () => {
    const fine = [
      "await r.talk({ rounds: 1 })",
      "await r.talk({ rounds: args.rounds, goal: args.goal })",
      "await r.talk(args.talk)",
      "await r.talk({ ...args.talk, goal: 'y' })",
      "await a.send('Draw it.', { in: args.room })",
      "await a.send('Draw it.', { in: r, ...args.more })",
      "const wide = room({ goal: 'x', members: [a, b, ...args.more] })",
      "await c.send('Draw it.', { in: wide })",
    ];
    assert.deepEqual(check(...ROOM, ...fine).problems, []);
  });

  it("reads talk() in a workflow it starts", () => {
    const { paths, projectDir } = testHome({
      pages: [META, "return await workflow('inner')"].join("\n"),
      inner: ["export const meta = { name: 'inner', description: 'd', inputs: {} }", ...ROOM, "return await r.talk({ rounds: 0 })"].join("\n"),
    });
    const { problems } = checkWorkflow(paths, projectDir, "pages");
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.match(problems[0]!, /inner/);
    assert.ok(problems[0]!.endsWith('talk of room "pick" (line 6): rounds is a whole number of 1 or more, got 0'), problems[0]);
  });
});
