// A webhook of another project than the project setting names is refused, so a report never goes
// to an unrelated issue (review blocker 4).

import assert from "node:assert/strict";
import { test } from "node:test";
import { hookDeliveries } from "../src/index.js";
import { accepted, receive } from "./helpers/call.js";
import { recording } from "./helpers/replay.js";

const it = recording("16-receive-commented.json");
const headers = { ...it.headers, "x-gitlab-token": "test-secret" };
const other = { ...(it.body as object), project: { id: 77, name: "other", path_with_namespace: "acme/other" }, project_id: 77 };

test("a hook from another project than the setting's is refused with a why that names both", async () => {
  const answer = await receive(other, headers, { project: "acme/app" });
  assert.equal(answer.accept, false);
  const why = (answer as { why: string }).why;
  assert.match(why, /acme\/other/);
  assert.match(why, /acme\/app/);
  assert.equal((await receive(other, headers, { project: 42 })).accept, false);
});

test("a hook of the setting's project is accepted whether the setting gives its path or its id", async () => {
  assert.equal(accepted(await receive(other, headers, { project: "acme/other" }))[0]?.item, "gitlab:acme/other#4");
  assert.equal(accepted(await receive(other, headers, { project: "ACME/Other" }))[0]?.item, "gitlab:ACME/Other#4");
  assert.equal(accepted(await receive(other, headers, { project: 77 }))[0]?.item, "gitlab:77#4");
  assert.equal(accepted(await receive(other, headers, {}))[0]?.item, "gitlab:acme/other#4");
});

test("the mapping names the item by the payload's own project when no setting names one", () => {
  assert.equal(hookDeliveries(other, { project: "" })[0]?.item, "gitlab:acme/other#4");
});
