// What sous tells an agent on the protocol: the system words for the tools a session lists, the
// schema note, and one refusal text per refusal code.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RefusalCode } from "../../src/protocol/calls.js";
import { systemWords, WORDS } from "../../src/protocol/words.js";

/** DESIGN.md's block under "What sous tells the agent", byte for byte. */
const DESIGN_BLOCK = [
  "You work as one step of a sous run. sous gives you the tools mcp__sous__report, mcp__sous__say and mcp__sous__start.",
  '- When the task is finished, call mcp__sous__report with status "done" and your result.',
  '- When you end a turn with work left, call mcp__sous__report with status "working" and say what is left.',
  '- When you need the person, call mcp__sous__report with status "question", or use your question tool.',
  "- mcp__sous__say sends a message to another agent you are allowed to reach.",
  "- mcp__sous__start starts a helper agent on a task of its own. Its result comes back to you.",
  "The last report of a turn is the one that counts. What you write as text is for the log.",
].join("\n");

const [, DONE, WORKING, QUESTION, SAY, START, LAST] = DESIGN_BLOCK.split("\n");

/** Every refusal code. The type below fails to compile when the contract gains a code this list lacks. */
const CODES = ["outside_grant", "bad_arguments", "bad_result", "ask_off", "no_step", "session_ended", "subagent", "name_taken", "limit", "unknown_tool"] as const satisfies readonly RefusalCode[];
const allCodes: [Exclude<RefusalCode, (typeof CODES)[number]>] extends [never] ? true : false = true;

describe("the system words", () => {
  it("names report alone in the first line, and leaves out the say and start lines", () => {
    const lines = systemWords(["report"]).split("\n");
    assert.equal(lines[0], "You work as one step of a sous run. sous gives you the tool mcp__sous__report.");
    assert.deepEqual(lines.slice(1), [DONE, WORKING, QUESTION, LAST]);
  });

  it("names report and say in the first line, with the say line and no start line", () => {
    const lines = systemWords(["report", "say"]).split("\n");
    assert.equal(lines[0], "You work as one step of a sous run. sous gives you the tools mcp__sous__report and mcp__sous__say.");
    assert.deepEqual(lines.slice(1), [DONE, WORKING, QUESTION, SAY, LAST]);
  });

  it("names report and start in the first line, with the start line and no say line", () => {
    const lines = systemWords(["report", "start"]).split("\n");
    assert.equal(lines[0], "You work as one step of a sous run. sous gives you the tools mcp__sous__report and mcp__sous__start.");
    assert.deepEqual(lines.slice(1), [DONE, WORKING, QUESTION, START, LAST]);
  });

  it("names report, say and start byte for byte as the design's block, with no line break after the last line", () => {
    assert.equal(systemWords(["report", "say", "start"]), DESIGN_BLOCK);
  });

  it("always names report, and names the tools in the order sous lists them", () => {
    assert.equal(systemWords(["start", "say"]), DESIGN_BLOCK);
    assert.equal(systemWords([]), systemWords(["report"]));
  });
});

describe("the schema note", () => {
  it("is the design's text, which the step's schema follows in the note block", () => {
    assert.equal(WORDS.schemaNote, "The result of mcp__sous__report must fit this JSON schema:");
  });
});

describe("the reply to a report when no step runs", () => {
  it("says sous took the report, that no step runs now, and that it changes nothing", () => {
    assert.match(WORDS.noStepReport, /^sous took this report, but no step runs now, so it changes nothing\. [A-Z][^\n]+\.$/);
  });
});

describe("the refusal texts", () => {
  it("has one text per refusal code that names what was refused and what to do", () => {
    assert.equal(allCodes, true);
    assert.deepEqual(Object.keys(WORDS.refusals).sort(), [...CODES].sort());
    const texts = CODES.map((code) => WORDS.refusals[code]);
    assert.equal(new Set(texts).size, CODES.length, "each code has a text of its own");
    for (const code of CODES) {
      // The first sentence says what sous refused and why, and a later one what to do instead.
      assert.match(WORDS.refusals[code], /^sous refused this (call|report|question|message|start) because [^\n]+\. [A-Z][^\n]+\.$/, code);
    }
  });

  it("names no room in the bad_result text, and keeps the decider's rule in a sentence of its own", () => {
    assert.doesNotMatch(WORDS.refusals.bad_result, /room|decider/);
    assert.match(WORDS.deciderOnly, /^In this room only the decider's report carries a result\. [A-Z][^\n]+\.$/);
  });

  it("tells a subagent to give its result to the agent that started it", () => {
    assert.match(WORDS.refusals.subagent, /Give your result to the agent that started you/);
  });
});
