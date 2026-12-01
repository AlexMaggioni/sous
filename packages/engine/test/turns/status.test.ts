// A turn's status: reading its value, and a turn's answer in words.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { answerWords, readStatus, sayWords } from "../../src/turns/status.js";

describe("readStatus", () => {
  it("reads each status", () => {
    assert.deepEqual(readStatus({ status: "done", result: "the answer", message: null }), {
      status: "done",
      result: "the answer",
      message: null,
    });
    assert.deepEqual(readStatus({ status: "done", result: { verdict: "pass" }, message: null }), {
      status: "done",
      result: { verdict: "pass" },
      message: null,
    });
    assert.deepEqual(readStatus({ status: "working", result: null, message: "Parts 4 and 5 are left." }), {
      status: "working",
      result: null,
      message: "Parts 4 and 5 are left.",
    });
    assert.deepEqual(readStatus({ status: "question", result: null, message: "Return 404 or an empty list?" }), {
      status: "question",
      result: null,
      message: "Return 404 or an empty list?",
    });
  });

  it("gives undefined for a value that is not a status", () => {
    assert.equal(readStatus({ status: "done", result: "x" }), undefined, "missing message");
    assert.equal(readStatus({ result: "x", message: null }), undefined, "missing status");
    assert.equal(readStatus({ status: "done", message: null }), undefined, "missing result");
    assert.equal(readStatus({ status: "finished", result: "x", message: null }), undefined, "unknown status");
    assert.equal(readStatus({ status: null, result: null, message: null }), undefined, "null status");
    assert.equal(readStatus({ status: "working", result: null, message: 4 }), undefined, "message not a string");
    assert.equal(readStatus(JSON.stringify({ status: "done", result: "x", message: null })), undefined, "a string");
    assert.equal(readStatus("done"), undefined, "a string");
    assert.equal(readStatus(null), undefined);
    assert.equal(readStatus([{ status: "done", result: "x", message: null }]), undefined);
  });
});

describe("a turn's answer in words", () => {
  it("gives a status answer's status, then its result when done or its message otherwise", () => {
    assert.equal(answerWords({ status: "done", result: "It is built.", message: null }), "done: It is built.");
    assert.equal(answerWords({ status: "done", result: { n: 1 }, message: "ignored" }), 'done: {"n":1}');
    assert.equal(answerWords({ status: "working", result: null, message: "The tests are left." }), "working: The tests are left.");
    assert.equal(answerWords({ status: "question", result: null, message: "404 or an empty list?" }), "question: 404 or an empty list?");
    assert.equal(answerWords({ status: "done", result: null, message: null }), "done");
  });

  it("reads the same answer from its JSON text, as Codex gives it", () => {
    assert.equal(answerWords(' {"status":"done","result":{"n":1},"message":"fake-message"}\n'), 'done: {"n":1}');
  });

  it("gives a room turn's report: its status, then the decider's decision and who speaks next when it has them", () => {
    assert.equal(answerWords({ status: "done" }), "done");
    assert.equal(answerWords({ status: "working" }), "working");
    assert.equal(answerWords({ status: "done", result: { decision: "PELICAN HERON", next: "gpt" } }), "done\ndecision: PELICAN HERON\nnext: gpt");
    assert.equal(answerWords({ status: "done", result: { decision: { pick: 2 }, next: null } }), 'done\ndecision: {"pick":2}');
    assert.equal(answerWords(JSON.stringify({ status: "working", result: { decision: null, next: null } })), "working");
  });

  it("gives a say's message: whom it goes to, then its text", () => {
    assert.equal(sayWords({ to: "all", text: "PELICAN" }), "to all: PELICAN");
    assert.equal(sayWords(JSON.stringify({ to: ["gpt", "mediator"], text: "And you?" })), "to gpt, mediator: And you?");
    assert.equal(sayWords({ to: "all" }), undefined);
    assert.equal(sayWords("{not json"), undefined);
  });

  it("gives an older sous's room turn: its messages, then done, its decision and who speaks next", () => {
    const turn = { messages: [{ to: "all", text: "PELICAN" }, { to: "gpt", text: "And you?" }], done: true, decision: "PELICAN HERON", next: "gpt" };
    assert.equal(answerWords(turn), "to all: PELICAN\nto gpt: And you?\ndone\ndecision: PELICAN HERON\nnext: gpt");
    assert.equal(answerWords(JSON.stringify({ messages: [], done: false, decision: null })), "says nothing");
    assert.equal(answerWords({ messages: [{ to: "all", text: "Yes." }], done: false, decision: { pick: 2 } }), 'to all: Yes.\ndecision: {"pick":2}');
  });

  it("gives undefined for anything else, so the reader shows it as it is", () => {
    assert.equal(answerWords("Plain text from the agent."), undefined);
    assert.equal(answerWords('{"status":"finished","result":"x","message":null}'), undefined);
    assert.equal(answerWords("{not json"), undefined);
    assert.equal(answerWords({ messages: "hi", done: true }), undefined);
    assert.equal(answerWords({ messages: [], done: "yes" }), undefined);
    assert.equal(answerWords(42), undefined);
    assert.equal(answerWords(null), undefined);
  });
});
