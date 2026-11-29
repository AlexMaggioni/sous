// What a room member reads in its note block and how it answers.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fabricateFromSchema } from "../../src/fabricate.js";
import type { RoomMessage } from "../../src/room/order.js";
import { decideNow, deciderSchema, firstNote, laterNote, newGoal, type PromptRoom } from "../../src/room/prompt.js";

const ROOM: PromptRoom = {
  name: "design",
  goal: "Agree on one design for the queue.",
  members: [
    { label: "claude", model: "opus", role: "You argue for the simplest design." },
    { label: "gpt", model: "codex/gpt-6-luna" },
    { label: "mediator" },
  ],
  turns: "together",
  hears: "all",
  decider: "mediator",
};

const TRANSCRIPT: RoomMessage[] = [
  { round: 0, from: "claude", to: "all", text: "Proposal: an event log." },
  { round: 0, from: "gpt", to: "all", text: "Proposal: a queue." },
  { round: 1, from: "mediator", to: "claude", text: "Can your design drop the queue?" },
  { round: 1, from: "gpt", to: "mediator", text: "The queue keeps order." },
];

type Node = Record<string, unknown>;
/** The texts of the messages a member's first note holds. */
const heard = (room: PromptRoom, label: string, transcript: RoomMessage[]) =>
  [...firstNote(room, label, transcript, 1).matchAll(/^\[\w+ to \w+\] (.*)$/gm)].map((match) => match[1]);
const props = (schema: Node) => schema["properties"] as Record<string, Node>;

describe("a member's first note", () => {
  it("holds the goal, the members with their models, its role, the rules and every message it hears", () => {
    const prompt = firstNote(ROOM, "claude", TRANSCRIPT, 1);
    assert.equal(
      prompt,
      [
        'Round 1. You are "claude", a member of the room "design". You argue for the simplest design.',
        "Goal:\nAgree on one design for the queue.",
        "Members:\n- claude (opus), you\n- gpt (codex/gpt-6-luna)\n- mediator, decides",
        [
          "How the room works:",
          "- The members talk in rounds. In each round, every member with a new message to it or to all speaks at the same time.",
          "- Speak with mcp__sous__say, to one member by its label or to all. A message to a member asks that member to answer.",
          "- Every member reads every message.",
          '- End each turn with mcp__sous__report: status "done" when you have nothing more to add and accept where the room stands, or "working" when you want to speak again. A new message to you asks you to speak again.',
          "- Before you answer, you may read files and run tools, as in any task.",
          "- Your report carries no result. Only the decider's does.",
        ].join("\n"),
        "Messages so far:\n[gpt to all] Proposal: a queue.\n[mediator to claude] Can your design drop the queue?\n[gpt to mediator] The queue keeps order.",
      ].join("\n\n"),
    );
  });

  it("tells the decider it decides, and in a moderated room that it names the next member", () => {
    const together = firstNote(ROOM, "mediator", [], 1);
    assert.match(together, /You decide for the room\. Put your decision in decision/);
    assert.match(together, /your report's result \{ decision, next \}/);
    assert.doesNotMatch(together, /carries no result/);
    assert.doesNotMatch(together, /In next, name/);
    assert.match(together, /No messages yet\.$/);
    const moderated = firstNote({ ...ROOM, turns: "moderated" }, "mediator", [], 1);
    assert.match(moderated, /- In next, name the member who speaks next, or null when nobody needs to\./);
    assert.match(moderated, /- The decider speaks first and after each other turn/);
  });

  it("holds nothing that changes between two runs", () => {
    assert.equal(firstNote(ROOM, "gpt", TRANSCRIPT, 2), firstNote(ROOM, "gpt", structuredClone(TRANSCRIPT), 2));
    assert.doesNotMatch(firstNote(ROOM, "gpt", TRANSCRIPT, 2), /\d{4}-\d{2}-\d{2}|\d+:\d{2}|token/i);
  });
});

describe("a member's later note", () => {
  it("holds only the messages since its last turn, without its own", () => {
    assert.equal(
      laterNote(ROOM, "gpt", TRANSCRIPT, 2, 2),
      "Round 2. New messages since your last turn:\n[mediator to claude] Can your design drop the queue?",
    );
  });

  it("says so when nothing is new", () => {
    assert.equal(laterNote(ROOM, "gpt", TRANSCRIPT, 4, 3), "Round 3. No new messages since your last turn.");
  });

  it("holds only the messages to the member or to all when it hears what is addressed to it", () => {
    const addressed = { ...ROOM, hears: "addressed" as const };
    assert.deepEqual(heard(addressed, "gpt", TRANSCRIPT), ["Proposal: an event log."], "not the mediator's message to claude");
    assert.deepEqual(heard(addressed, "claude", TRANSCRIPT), ["Proposal: a queue.", "Can your design drop the queue?"]);
    assert.equal(laterNote(addressed, "gpt", TRANSCRIPT, 2, 2), "Round 2. No new messages since your last turn.", "a later turn leaves them out too");
    assert.match(firstNote(addressed, "claude", TRANSCRIPT, 1), /- Each member reads only the messages sent to it or to all\./);
  });
});

describe("a member's note in a send with in", () => {
  it("leaves the round out, and holds the rules or what is new as a room turn's does", () => {
    assert.equal(firstNote(ROOM, "claude", TRANSCRIPT), firstNote(ROOM, "claude", TRANSCRIPT, 1).replace("Round 1. ", ""));
    assert.equal(laterNote(ROOM, "gpt", TRANSCRIPT, 2), "New messages since your last turn:\n[mediator to claude] Can your design drop the queue?");
    assert.equal(laterNote(ROOM, "gpt", TRANSCRIPT, 4), "No new messages since your last turn.");
  });
});

describe("a new goal", () => {
  it("gives the goal of a talk with a new one", () => {
    assert.equal(newGoal("Agree on the spacing too."), "New goal:\nAgree on the spacing too.");
  });
});

describe("the decider's last turn", () => {
  it("says why the room ends and asks for the decision now", () => {
    assert.equal(decideNow("quiet"), "The room ends now, because no member has anything new to say. Give your decision in decision now.");
    assert.equal(decideNow("limit", 6), "The room ends now, because it reached its limit of 6 rounds. Give your decision in decision now.");
  });
});

describe("the decider's report schema", () => {
  it("gives the decider's result its decision and next, both required", () => {
    const schema = deciderSchema(ROOM);
    assert.deepEqual(schema["required"], ["decision", "next"]);
    assert.equal(schema["additionalProperties"], false);
  });

  it("gives the decision the room's schema first and null second", () => {
    const decision = { type: "object", properties: { design: { type: "string" } }, required: ["design"] };
    const schema = deciderSchema({ ...ROOM, schema: decision });
    assert.deepEqual((props(schema)["decision"]!["anyOf"] as Node[]), [decision, { type: "null" }]);
    assert.deepEqual((props(deciderSchema(ROOM))["decision"]!["anyOf"] as Node[])[0], { type: "string" }, "a decision is text without a room schema");
  });

  it("lets next name another member in a moderated room, and only null in any other", () => {
    assert.deepEqual(props(deciderSchema({ ...ROOM, turns: "moderated" }))["next"]!["anyOf"], [{ type: "string", enum: ["claude", "gpt"] }, { type: "null" }]);
    assert.equal(props(deciderSchema(ROOM))["next"]!["type"], "null");
  });

  it("gives a dry-run stand-in that decides and names a member", () => {
    const decision = { type: "object", properties: { design: { type: "string" } }, required: ["design"] };
    const decider = fabricateFromSchema(deciderSchema({ ...ROOM, turns: "moderated", schema: decision })) as Node;
    assert.equal(typeof (decider["decision"] as Node)["design"], "string");
    assert.equal(decider["next"], "claude");
  });
});
