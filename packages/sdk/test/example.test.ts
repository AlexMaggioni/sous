// The example of design 10.3, word for word, inside a function the test never calls. `pnpm
// typecheck` checks it, so the example stays true to the SDK's types.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connect } from "@sous-run/sdk/node";

async function example() {
  const sous = await connect();
  const { id } = await sous.runs.start({ project: process.cwd(), workflow: "ticket", inputs: { ticket: "Fix the empty count" } });
  const run = await sous.runs.wait(id);
  if (run.waits[0]?.kind === "approval") await sous.runs.approve(id, { note: "Go." });
  const files = await sous.artifacts.list(id);
  return files;
}

test("the example of design 10.3 type-checks", () => {
  assert.equal(typeof example, "function");
});
