// A secrets list holds names alone. Anything else in it is refused at describe and at every verb.

import assert from "node:assert/strict";
import { test } from "node:test";
import { answerCall } from "../src/answer.js";
import type { ConnectorDefinition } from "../src/index.js";
import { errorOf, input } from "./helpers/call.js";

test("a secrets list with an entry that is not a name is an error with a sentence at describe and at every verb", async () => {
  const ran: string[] = [];
  const definition: ConnectorDefinition = {
    name: "example",
    version: "1.0.0",
    secrets: ["A_TOKEN", 3, null] as never,
    poll: () => {
      ran.push("poll");
      return { deliveries: [], cursor: "1" };
    },
    receive: () => {
      ran.push("receive");
      return { accept: false, why: "No." };
    },
    report: () => {
      ran.push("report");
    },
  };
  const delivery = { id: "9", source: "example", kind: "labeled", at: "2026-12-13T10:00:00Z", raw: null };
  const requests = {
    describe: {},
    poll: {},
    receive: { headers: {}, body64: "" },
    report: { delivery, status: "done", text: "Done.", run: "run-1", results: {} },
  };
  for (const verb of ["describe", "poll", "receive", "report"] as const) {
    const sentence = errorOf(await answerCall(definition, input(verb, requests[verb], { A_TOKEN: "t0k", "3": "x", null: "x" })));
    assert.match(sentence, /secrets/, `${verb}: ${sentence}`);
    assert.match(sentence, /names/, `${verb}: ${sentence}`);
    assert.match(sentence, /^[A-Z].*\.$/, `${verb}: ${sentence}`);
  }
  assert.deepEqual(ran, []);
});
