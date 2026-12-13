import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDelivery } from "../src/index.js";

test("checkDelivery refuses a key the actor lacks, with a sentence that names it", () => {
  const delivery = { id: "1", source: "github", kind: "opened", at: "2026-12-13T10:00:00Z", actor: { name: "ana", bot: false, login: "ana" }, raw: null };
  const problems = checkDelivery(delivery);
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.ok(problems[0].includes('"login"'), problems[0]);
  assert.match(problems[0], /actor/);
});
