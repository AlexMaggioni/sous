// A withdrawn question (DESIGN "Children"): a child that asks the person when its parent's step
// ends has its question withdrawn. The wait stops, and the question and any answer file go, so
// the inbox and the page no longer list it.

import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { after, describe, it } from "node:test";
import { ask, type Question } from "../../src/runs/inbox.js";
import { setup } from "./fixture.js";

const question: Question = { id: "r1--3", runId: "r1", scope: "r1", callIndex: 3, hash: "h3", workflow: "w", prompt: "Which file?", kind: "input", breakpoint: false, askedAt: "2026-11-23T10:00:00.000Z" };

describe("a withdrawn question", () => {
  // Stops any wait a test left, so the file ends.
  const waits = new AbortController();
  after(() => waits.abort());

  it("stops the wait and removes the question's files", { timeout: 5_000 }, async () => {
    const { paths } = setup({});
    const withdrawn = new AbortController();
    const answer = ask(paths, question, { signal: waits.signal, pollMs: 10, withdrawn: withdrawn.signal });
    assert.deepEqual(readdirSync(paths.inbox), ["r1--3.json"], "the question is asked");
    withdrawn.abort();
    await assert.rejects(answer, /^Error: stopped waiting$/);
    assert.deepEqual(readdirSync(paths.inbox), [], "the withdrawn question is gone");
  });

  it("an ask already withdrawn writes nothing", { timeout: 5_000 }, async () => {
    const { paths } = setup({});
    const withdrawn = new AbortController();
    withdrawn.abort();
    await assert.rejects(ask(paths, question, { signal: waits.signal, pollMs: 10, withdrawn: withdrawn.signal }), /stopped waiting/);
    assert.deepEqual(readdirSync(paths.inbox), []);
  });
});
