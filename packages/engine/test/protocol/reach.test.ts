// What the CLI lets a session reach from inside a step, as the pure rule decides it. A session may
// read and use its own run and the child runs it started, and nothing else. On its own run, a
// `sous tell` follows `say` and a `sous stop` follows `stop`, so by default a session may tell and
// stop only its children, and tell its parent and itself. A refusal names what the session may reach and
// what to do instead.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionRef } from "../../src/protocol/calls.js";
import { cliReach, defaultGrant, type CliAct as Act, type Reach } from "../../src/protocol/reach.js";

const RUN = "run-a";
const LEAD: SessionRef = { scope: RUN, key: "lead", label: "lead" };
const CHILD: SessionRef = { scope: RUN, key: "lead/1", label: "helper" };
const PEER: SessionRef = { scope: RUN, key: "reviewer", label: "reviewer" };
const NESTED_PEER: SessionRef = { scope: `${RUN}.inner`, key: "reviewer", label: "reviewer" };

const refused = (got: Reach, what: string): Extract<Reach, { ok: false }> => {
  assert.equal(got.ok, false, `${what} is refused`);
  return got as Extract<Reach, { ok: false }>;
};

describe("the default grant of a session", () => {
  it("reaches no session, starts none, may start any workflow an agent may, and started no run", () => {
    assert.deepEqual(defaultGrant(LEAD), { session: LEAD, children: [], say: [], stop: [], start: false, run: "any", runs: [] });
  });
});

describe("the CLI's reach from inside a step", () => {
  it("lets a session read and use its own run", () => {
    assert.deepEqual(cliReach({ runId: RUN, grant: defaultGrant(LEAD) }, { verb: "use", runId: RUN }), { ok: true });
  });

  it("refuses any other run, reading included, and says what the session may reach and what to do instead", () => {
    const caller = { runId: RUN, grant: { ...defaultGrant(LEAD), runs: ["run-c"] } };
    for (const act of [{ verb: "use", runId: "run-b" }, { verb: "tell", runId: "run-b", to: [{ label: "worker" }] }, { verb: "stop", runId: "run-b" }] as Act[]) {
      const no = refused(cliReach(caller, act), `${act.verb} on run-b`);
      assert.ok(no.message.includes(RUN), `the message names the session's own run: ${no.message}`);
      assert.ok(no.message.includes("run-c"), `the message names the child runs it started: ${no.message}`);
      assert.ok(no.change.length > 0, "the refusal says what to do instead");
      assert.equal(no.call, `sous show ${RUN} --json`);
    }
  });

  it("lets a session read, tell and stop the child runs it started", () => {
    const caller = { runId: RUN, grant: { ...defaultGrant(LEAD), runs: ["run-c"] } };
    for (const act of [{ verb: "use", runId: "run-c" }, { verb: "tell", runId: "run-c", to: [{ label: "worker" }] }, { verb: "stop", runId: "run-c" }, { verb: "stop", runId: "run-c", to: [{ label: "worker" }] }] as Act[]) {
      assert.deepEqual(cliReach(caller, act), { ok: true }, `${act.verb} on its child run`);
    }
  });

  it("refuses by default a tell to another session of its own run, and allows one to its child, its parent or itself", () => {
    const lead = { runId: RUN, grant: { ...defaultGrant(LEAD), children: [CHILD] } };
    const no = refused(cliReach(lead, { verb: "tell", runId: RUN, to: [{ label: "reviewer", scope: RUN }] }), "a tell to a peer");
    assert.ok(no.message.includes("reviewer"), no.message);
    assert.ok(no.message.includes("helper"), `the message names the sessions it may tell: ${no.message}`);
    assert.deepEqual(cliReach(lead, { verb: "tell", runId: RUN, to: [{ label: "helper", scope: RUN }] }), { ok: true });
    const child = { runId: RUN, grant: { ...defaultGrant(CHILD), parent: LEAD } };
    assert.deepEqual(cliReach(child, { verb: "tell", runId: RUN, to: [{ label: "lead" }] }), { ok: true });
    // A tell to its own step is a message to itself, which a session may always send. A session
    // of that label in another scope is not itself, and its own step is no step it may stop.
    const self = { runId: RUN, grant: defaultGrant(LEAD) };
    assert.deepEqual(cliReach(self, { verb: "tell", runId: RUN, to: [{ label: "lead", scope: RUN }] }), { ok: true }, "a tell to itself");
    assert.deepEqual(cliReach(self, { verb: "tell", runId: RUN, to: [{ label: "lead" }] }), { ok: true }, "a tell to itself by its label");
    refused(cliReach(self, { verb: "tell", runId: RUN, to: [{ label: "lead", scope: `${RUN}.inner` }] }), "a tell to a session of its label in a nested run");
    refused(cliReach(self, { verb: "stop", runId: RUN, to: [{ label: "lead", scope: RUN }] }), "a stop of itself");
  });

  it("follows say for a tell, matching a session by its label and by its scope when the tell gives one", () => {
    const caller = { runId: RUN, grant: { ...defaultGrant(LEAD), say: [PEER] } };
    assert.deepEqual(cliReach(caller, { verb: "tell", runId: RUN, to: [{ label: "reviewer", scope: RUN }] }), { ok: true });
    refused(cliReach(caller, { verb: "tell", runId: RUN, to: [{ label: "reviewer", scope: NESTED_PEER.scope }] }), "a tell to a session of the same label in a nested run");
    refused(cliReach(caller, { verb: "tell", runId: RUN, to: [{ label: "reviewer", scope: RUN }, { label: "reviewer", scope: NESTED_PEER.scope }] }), "a tell that reaches one session it may not tell");
  });

  it("refuses a stop of its whole run, and follows stop for a step of it: its children and the sessions stop names", () => {
    const caller = { runId: RUN, grant: { ...defaultGrant(LEAD), children: [CHILD], stop: [PEER] } };
    const whole = refused(cliReach(caller, { verb: "stop", runId: RUN }), "a stop of its own run");
    assert.ok(whole.change.length > 0);
    assert.deepEqual(cliReach(caller, { verb: "stop", runId: RUN, to: [{ label: "helper" }] }), { ok: true });
    assert.deepEqual(cliReach(caller, { verb: "stop", runId: RUN, to: [{ label: "reviewer" }] }), { ok: true });
    refused(cliReach({ runId: RUN, grant: defaultGrant(LEAD) }, { verb: "stop", runId: RUN, to: [{ label: "reviewer" }] }), "a stop of a peer by default");
  });
});
