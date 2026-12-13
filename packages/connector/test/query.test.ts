// A receive request carries the webhook address's query parameters, as texts (design 6.1).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConnectorDefinition, ReceiveCall } from "../src/index.js";
import { answerCall } from "../src/answer.js";
import { errorOf, input } from "./helpers/call.js";

/** A connector whose receive keeps what it got, and refuses every request. */
function keeping(): { definition: ConnectorDefinition; got: ReceiveCall[] } {
  const got: ReceiveCall[] = [];
  const definition: ConnectorDefinition = {
    name: "example",
    version: "1.0.0",
    receive: (received) => {
      got.push(received);
      return { accept: false, why: "No." };
    },
  };
  return { definition, got };
}

test("receive gets the address's query as the request gives it", async () => {
  const { definition, got } = keeping();
  const query = { token: "s3cret", Team: "Core", empty: "" };
  const output = await answerCall(definition, input("receive", { headers: {}, query, body64: "" }));
  assert.deepEqual(output, { answer: { accept: false, why: "No." }, code: 0 });
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].query, query);
});

test("a receive request with no query gives receive an empty query", async () => {
  const { definition, got } = keeping();
  const output = await answerCall(definition, input("receive", { headers: {}, body64: "" }));
  assert.equal(output.code, 0, JSON.stringify(output.answer));
  assert.deepEqual(got[0].query, {});
});

test("a query that is not an object of texts is refused with a sentence, and receive does not run", async () => {
  const { definition, got } = keeping();
  for (const query of [{ page: 2 }, { tags: ["a", "b"] }, { a: "1", b: null }, "token=s3cret", ["token"]]) {
    const sentence = errorOf(await answerCall(definition, input("receive", { headers: {}, query, body64: "" })));
    assert.match(sentence, /query/, JSON.stringify(query));
    assert.match(sentence, /^[A-Z].*\.$/);
  }
  assert.equal(got.length, 0);
});
