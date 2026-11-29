// The worker closes the joined session's endpoint token when the hold comes back to it, as when the
// person's program closes, not at the token's next call.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listQuestions } from "../../src/runs/inbox.js";
import { joinToken } from "../../src/runs/join-endpoint.js";
import { joinTarget, leaveSession } from "../../src/runs/join.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile } from "../../src/runs/store.js";
import { PERSON } from "../../src/testing.js";
import { waitUntil } from "../helpers/async.js";
import { ADDRESS, inSession, JOINER, listed, ONE_TURN, rpc, sessionRunner, start } from "../helpers/joined.js";
import { setup } from "./fixture.js";

describe("the joined session's token", () => {
  it("is dead once the person left, with no call made after", async () => {
    const { paths, projectDir } = setup({ one: ONE_TURN });
    // The step asks, so the run waits for the person and its worker stays up after they leave.
    const { runId, worker } = start(paths, projectDir, sessionRunner({ status: "question", result: null, message: "Which API?" }));
    await waitUntil(() => listQuestions(paths, runId).length > 0, "the step never asked");
    const target = joinTarget(paths, runId, "impl");
    const token = joinToken();
    await inSession(paths, target, token, worker, async () => {
      const url = readHolder(holdFile(paths, runId, "s-impl"))?.url ?? "";
      assert.match(url, ADDRESS);
      assert.deepEqual(await listed(url, token), ["report"]);
      // The person leaves without answering, so the step still waits and its worker still serves.
      leaveSession(paths, target, PERSON, { pid: JOINER, answer: false });
      const end = Date.now() + 5_000;
      let status = 200;
      while (Date.now() < end && (status = (await rpc(url, token, "tools/list")).status) !== 404) await new Promise((done) => setTimeout(done, 20));
      assert.equal(status, 404, "the token still reaches the session after the person left");
    });
  });
});
