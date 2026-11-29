// When the run's worker cannot serve the person's program on its endpoint, sous join refuses with
// a clear message, rather than open an endpoint of its own that answers "no step runs now" for a
// step that runs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { joinEndpoint, joinToken } from "../../src/runs/join-endpoint.js";
import { leaveSession, takeSession } from "../../src/runs/join.js";
import { Refusal } from "../../src/runs/refusal.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile } from "../../src/runs/store.js";
import { PERSON } from "../../src/testing.js";
import { inSession, JOINER, ONE_TURN, sessionRunner, start, targetOf } from "../helpers/joined.js";
import { setup } from "./fixture.js";

const UNSERVED = "The run's worker could not serve sous's tools to your program, so sous does not open it.";
/** A refusal with a code of its own, so the cli prints it as one and not as sous's own failure. */
const refused = (error: Error) => {
  assert.ok(error instanceof Refusal, `not a refusal: ${String(error)}`);
  assert.deepEqual([error.code, error.message, error.change, error.call], ["join_unserved", UNSERVED, "Run sous join again.", null]);
  return true;
};

describe("a join the worker cannot serve", () => {
  it("is refused while the worker runs, and says why", async () => {
    const { paths, projectDir } = setup({ one: ONE_TURN });
    const { runId, worker } = start(paths, projectDir, sessionRunner());
    const target = await targetOf(paths, runId);
    // The endpoint takes no token with a space in it, so the worker cannot serve this session.
    const token = "not one token";
    await inSession(paths, target, token, worker, async () => {
      assert.equal(readHolder(holdFile(paths, runId, "s-impl"))?.pid, JOINER, "the worker handed the session over");
      await assert.rejects(joinEndpoint(paths, target, token, { pid: JOINER }), refused);
    });
  });

  it("is refused when the worker handed the session over with no address, also for a token the join process could serve", async () => {
    const { paths, projectDir } = setup({ one: ONE_TURN });
    const { runId, worker } = start(paths, projectDir, sessionRunner());
    const target = await targetOf(paths, runId);
    // A join request with no token, as an older sous join wrote, gets the session with no address.
    await takeSession(paths, target, PERSON, { pid: JOINER, pollMs: 10 });
    try {
      const holder = readHolder(holdFile(paths, runId, "s-impl"));
      assert.deepEqual([holder?.pid, holder?.url], [JOINER, undefined]);
      await assert.rejects(joinEndpoint(paths, target, joinToken(), { pid: JOINER }), refused);
    } finally {
      leaveSession(paths, target, PERSON, { pid: JOINER });
      await worker;
    }
  });
});
