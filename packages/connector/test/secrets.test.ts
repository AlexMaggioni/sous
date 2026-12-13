// A connector declares its secrets for every verb, or per verb (design 6.3, choice 37).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConnectorDefinition } from "../src/index.js";
import type { Delivery } from "../src/index.js";
import { answerCall } from "../src/answer.js";
import { errorOf, input } from "./helpers/call.js";

const delivery: Delivery = { id: "9", source: "example", kind: "labeled", at: "2026-12-13T10:00:00Z", raw: null };

const reportRequest = { delivery, status: "done", text: "The run is done.", run: "run-1", results: {} };

/** A connector with all three verbs and secrets per verb, which keeps the secrets each verb got. */
function perVerb(secrets: ConnectorDefinition["secrets"]) {
  const got: Record<string, Record<string, string>[]> = { poll: [], receive: [], report: [] };
  const definition: ConnectorDefinition = {
    name: "example",
    version: "1.0.0",
    secrets,
    poll: (polled) => {
      got.poll.push(polled.secrets);
      return { deliveries: [], cursor: "1" };
    },
    receive: (received) => {
      got.receive.push(received.secrets);
      return { accept: false, why: "No." };
    },
    report: (reported) => {
      got.report.push(reported.secrets);
    },
  };
  return { definition, got };
}

const everyName = { A_TOKEN: "t0k", A_HOOK: "h00k", A_REPORT: "r3p" };

test("each verb gets only the secrets declared for it", async () => {
  const { definition, got } = perVerb({ poll: ["A_TOKEN"], receive: ["A_HOOK"], report: ["A_TOKEN", "A_REPORT"] });
  assert.equal((await answerCall(definition, input("poll", {}, { A_TOKEN: "t0k" }))).code, 0);
  assert.equal((await answerCall(definition, input("receive", { headers: {}, body64: "" }, { A_HOOK: "h00k" }))).code, 0);
  assert.equal((await answerCall(definition, input("report", reportRequest, everyName))).code, 0);
  assert.deepEqual(got, { poll: [{ A_TOKEN: "t0k" }], receive: [{ A_HOOK: "h00k" }], report: [{ A_TOKEN: "t0k", A_REPORT: "r3p" }] });
});

test("a verb the map leaves out needs no secret", async () => {
  const { definition, got } = perVerb({ report: ["A_REPORT"] });
  assert.equal((await answerCall(definition, input("poll", {}, {}))).code, 0);
  assert.equal((await answerCall(definition, input("receive", { headers: {}, body64: "" }, {}))).code, 0);
  assert.deepEqual(got.poll, [{}]);
  assert.deepEqual(got.receive, [{}]);
});

test("a secret of the verb that runs, missing from the environment, is an error that names it, and the verb does not run", async () => {
  const { definition, got } = perVerb({ poll: ["A_TOKEN"], receive: ["A_HOOK"], report: ["A_TOKEN", "A_REPORT"] });
  const sentence = errorOf(await answerCall(definition, input("poll", {}, { A_HOOK: "h00k", A_REPORT: "r3p" })));
  assert.ok(sentence.includes("A_TOKEN"), sentence);
  assert.ok(!sentence.includes("A_HOOK"), sentence);
  const reported = errorOf(await answerCall(definition, input("report", reportRequest, { A_TOKEN: "t0k", A_REPORT: "" })));
  assert.ok(reported.includes("A_REPORT"), reported);
  assert.ok(!reported.includes("A_TOKEN"), reported);
  assert.deepEqual(got, { poll: [], receive: [], report: [] });
});

test("describe lists every name of the map once, in the order they first appear", async () => {
  const { definition } = perVerb({ poll: ["A_TOKEN"], receive: ["A_HOOK", "A_TOKEN"], report: ["A_TOKEN", "A_REPORT", "A_HOOK"] });
  const output = await answerCall(definition, input("describe", {}));
  assert.deepEqual(output, {
    answer: { name: "example", version: "1.0.0", verbs: ["poll", "receive", "report"], secrets: ["A_TOKEN", "A_HOOK", "A_REPORT"] },
    code: 0,
  });
});

/** Each wrong map, and the word its sentence must name. */
const wrongMaps: { what: string; secrets: unknown; names: string; defines: ("poll" | "receive" | "report")[] }[] = [
  { what: "a key that is not a verb", secrets: { poll: ["A_TOKEN"], fetch: ["A_HOOK"] }, names: "fetch", defines: ["poll", "receive", "report"] },
  { what: "the key describe", secrets: { describe: ["A_TOKEN"] }, names: "describe", defines: ["poll", "receive", "report"] },
  { what: "a key for a verb the connector lacks", secrets: { poll: ["A_TOKEN"], report: ["A_REPORT"] }, names: "report", defines: ["poll", "receive"] },
  { what: "a verb's names that are not a list", secrets: { poll: "A_TOKEN" }, names: "poll", defines: ["poll", "receive", "report"] },
];

for (const { what, secrets, names, defines } of wrongMaps) {
  test(`secrets with ${what} is an error with a sentence at describe and at every verb`, async () => {
    const { definition, got } = perVerb(secrets as never);
    for (const verb of ["poll", "receive", "report"] as const) if (!defines.includes(verb)) delete definition[verb];
    const requests = { describe: {}, poll: {}, receive: { headers: {}, body64: "" }, report: reportRequest };
    for (const verb of ["describe", ...defines] as const) {
      const sentence = errorOf(await answerCall(definition, input(verb, requests[verb], everyName)));
      assert.ok(sentence.includes(names), `${verb}: ${sentence}`);
      assert.match(sentence, /secrets/, `${verb}: ${sentence}`);
      assert.match(sentence, /^[A-Z].*\.$/, `${verb}: ${sentence}`);
    }
    assert.deepEqual(got, { poll: [], receive: [], report: [] });
  });
}
