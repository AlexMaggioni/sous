// What the review of the talk() reading found. A talk's goal is the room's goal from that talk on,
// so the graph shows the goal in force at each talk(). agent() takes no `in` whatever its value,
// and a send with `in` takes no until, even when its room is made at run time. It may take a
// schema, which its report must fit.
// These tests read the text only: no turn runs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { workflowFlow } from "../../src/workflows/flow.js";
import { checkLines, flowSteps } from "../helpers/workflow-text.js";

const META = "export const meta = { name: 'goals', description: 'a room whose goal changes', inputs: {} }";

/** Two handles on lines 2 and 3, and a room of them named pick on line 4. A call on the next line is on line 5. */
const ROOM = [
  "const a = session({ label: 'a', model: 'claude/haiku' })",
  "const b = session({ label: 'b', model: 'claude/haiku' })",
  "const r = room({ name: 'pick', goal: 'First goal.', members: [a, b] })",
];

describe("the graph shows the goal in force at each talk()", () => {
  it("shows room()'s goal until a talk() gives a new one, and the new one on each talk() after it", () => {
    const flow = workflowFlow([META, ...ROOM, "await r.talk()", "await r.talk({ goal: 'Second goal.' })", "await r.talk()", "await r.talk({ rounds: 1 })"].join("\n"));
    assert.deepEqual(
      flowSteps(flow.nodes).map((step) => [step.line, step.prompt]),
      [
        [5, "First goal."],
        [6, "Second goal."],
        [7, "Second goal."],
        [8, "Second goal."],
      ],
    );
  });

  it("draws a send whose in is made at run time as its member's step in a room it can't name", () => {
    const flow = workflowFlow([META, ...ROOM, "await a.send('Draw it.', { in: args.room, label: 'draw' })"].join("\n"));
    assert.deepEqual(
      flowSteps(flow.nodes).map((step) => [step.kind, step.label, step.line, step.options]),
      [["agent", "draw", 5, { session: "a", room: "{args.room}" }]],
    );
  });
});

const check = (call: string) => checkLines("goals", [META, ...ROOM, call]).problems;

describe("sous check reads in as the run does", () => {
  const WRONG: Array<[string, string]> = [
    ["await agent('Draw it.', { in: args.room })", "agent (line 5): agent() takes no in. Only a member's send() goes into a room."],
    ["await agent('Draw it.', { in: null })", "agent (line 5): agent() takes no in. Only a member's send() goes into a room."],
    ["await a.send('Draw it.', { in: r, until: 'done' })", 'send "a" (line 5): a send with in takes no until. It runs one turn, as a room turn does.'],
    ["await a.send('Draw it.', { in: null })", 'send "a" (line 5): in is a room that room() made'],
  ];
  for (const [call, says] of WRONG) {
    it(`refuses ${call}`, () => {
      assert.deepEqual(check(call), [says]);
    });
  }

  it("takes a schema beside in, as any send's report fits its schema", () => {
    for (const call of ["await a.send('Draw it.', { in: args.room, schema: { type: 'object' } })", "await a.send('Draw it.', { in: r, schema: { type: 'object' } })"]) {
      assert.deepEqual(check(call), [], call);
    }
  });

  it("reads schema: null beside in as it reads it on any send, and finds no problem", () => {
    assert.deepEqual(check("await a.send('Draw it.', { in: r, schema: null })"), []);
    assert.deepEqual(check("await a.send('Draw it.', { schema: null })"), []);
  });
});
