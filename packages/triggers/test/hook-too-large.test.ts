// A webhook whose body is over 1 MB (triggers design 4.2): the server hands it to the hook with no
// body and `tooLarge`. A trigger of that address answers 413 with only its outcome, and logs
// `refused` with why. An address that matches no trigger still answers 404 and logs nothing.

import assert from "node:assert/strict";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";

const FILE = `triggers:
  by-bearer:
    webhook: { bearer: HOOK_BEARER }
    workflow: deploy
  by-signature:
    webhook: { signature: HOOK_SIGNING }
    workflow: deploy
`;

test("a body over 1 MB to a webhook trigger answers 413 with only its outcome, and logs refused with why", async () => {
  const s = await setup(triggersPart, FILE, new Date("2027-01-04T10:00:30.000Z"));
  try {
    await s.secrets("HOOK_BEARER=bearer-40aa\nHOOK_SIGNING=signing-91bb\n");
    await s.call("POST", ["on"], { body: { project: s.project, names: ["by-bearer", "by-signature"] } });

    for (const [trigger, headers] of [["by-bearer", { authorization: "Bearer bearer-40aa" }], ["by-signature", { "x-signature-256": "sha256=00" }]] as const) {
      const before = (await s.log()).length;
      const answer = await s.hook([s.hash, trigger], { headers, tooLarge: true });
      assert.deepEqual(answer, { status: 413, json: { outcome: "refused" } }, trigger);
      const lines = (await s.log()).slice(before);
      assert.deepEqual(
        lines.map((line) => [line.outcome, line.trigger, line.project, line.delivery]),
        [["refused", trigger, s.project, undefined]],
      );
      assert.match(String(lines[0]!.why), /over 1 MB/);
    }

    const before = (await s.log()).length;
    const nothing = await s.hook([s.hash, "nope"], { tooLarge: true });
    assert.equal(nothing.status, 404);
    assert.equal((await s.log()).length, before, "an address that matches no trigger logs nothing");
    assert.equal(s.engine.starts.length, 0);
  } finally {
    await s.close();
  }
});
