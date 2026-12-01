// What a session may do in one turn, as the pure grant rule decides it (DESIGN "Grants", scenario
// 13 of ACCEPTANCE.md). A session lists report always, say when it reaches a session, and start
// when its grant has it. It reaches its room's members in a room turn, and the sessions its can.say
// names, one way. A say or start the grant does not allow is refused with outside_grant, and the
// reply ends with the labels the session can reach.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CallReply, SessionRef } from "../../src/protocol/calls.js";
import { checkSay, checkStart, listedTools, reach, resolveGrant, type TurnGrant } from "../../src/protocol/grants.js";
import { defaultGrant } from "../../src/protocol/reach.js";
import { reachLine, WORDS } from "../../src/protocol/words.js";
import type { SessionHandle } from "../../src/turns/session.js";

const RUN = "run-a";
const ref = (label: string): SessionRef => ({ scope: RUN, key: label, label });
const LEAD = ref("lead");
const REVIEWER = ref("reviewer");
const TESTER = ref("tester");

/** A handle as session() gives it, for the label the grant reads. */
const handle = (label: string): SessionHandle => ({
  label,
  cwd: "/project",
  send: () => Promise.resolve(undefined),
  fork: () => handle(label),
});

const OUTSIDE: TurnGrant = { ask: true, step: true };
const IN_ROOM: TurnGrant = { room: { name: "review", members: ["lead", "reviewer", "tester"], decider: "lead" }, ask: true, step: true };

/** The refusal of a check that must refuse. */
const refusal = (checked: { ok: true } | { ok: false; reply: Extract<CallReply, { accepted: false }> }, what: string) => {
  assert.equal(checked.ok, false, `${what} is refused`);
  return (checked as { ok: false; reply: Extract<CallReply, { accepted: false }> }).reply;
};

describe("the tools and reach of a session's turn", () => {
  it("a session with no can lists report alone outside a room", () => {
    const grant = resolveGrant(undefined, LEAD);
    assert.deepEqual(grant, defaultGrant(LEAD), "no can gives the default grant");
    assert.deepEqual(listedTools(grant, OUTSIDE), ["report"]);
    assert.deepEqual(reach(grant, OUTSIDE), []);
  });

  it("a room turn lists say, and its reach is the room's members", () => {
    const grant = resolveGrant(undefined, LEAD);
    assert.deepEqual(listedTools(grant, IN_ROOM), ["report", "say"]);
    assert.deepEqual(reach(grant, IN_ROOM), [REVIEWER, TESTER], "the members besides the session itself");
    const checked = checkSay(grant, IN_ROOM, { to: "all", text: "Review calc.js." });
    assert.deepEqual(checked, { ok: true, to: [REVIEWER, TESTER] }, "all means the room's other members");
  });

  it("can.say adds reach one way: the reviewer's grant does not reach the lead", () => {
    const reviewer = resolveGrant({ say: [handle("lead")] }, REVIEWER);
    const lead = resolveGrant(undefined, LEAD);

    assert.deepEqual(reviewer.say, [LEAD], "a handle names a session of the same run by its label");
    assert.deepEqual(reach(reviewer, OUTSIDE), [LEAD]);
    assert.deepEqual(listedTools(reviewer, OUTSIDE), ["report", "say"]);
    assert.deepEqual(checkSay(reviewer, OUTSIDE, { to: ["lead"], text: "Done with calc.js." }), { ok: true, to: [LEAD] });

    assert.deepEqual(reach(lead, OUTSIDE), [], "the lead's own grant does not reach the reviewer");
    assert.deepEqual(listedTools(lead, OUTSIDE), ["report"]);
    const reply = refusal(checkSay(lead, OUTSIDE, { to: ["reviewer"], text: "Thanks." }), "the lead's say to the reviewer");
    assert.equal(reply.code, "outside_grant");
  });

  it("a say to a label out of reach is refused with outside_grant, and the text names the labels in reach", () => {
    const reviewer = resolveGrant({ say: [handle("lead")] }, REVIEWER);
    const reply = refusal(checkSay(reviewer, OUTSIDE, { to: ["lead", "tester"], text: "Run the tests." }), "a say to tester");

    assert.equal(reply.code, "outside_grant");
    assert.ok(reply.text.startsWith(WORDS.refusals.outside_grant), `the reply starts with the refusal: ${reply.text}`);
    const added = reply.text.slice(WORDS.refusals.outside_grant.length);
    assert.match(added, /tester/, `the reply names the label out of reach: ${reply.text}`);
    assert.ok(reply.text.endsWith(` ${reachLine(["lead"])}`), `the reply ends with the labels in reach: ${reply.text}`);
  });

  it("all is refused outside a room turn", () => {
    const reviewer = resolveGrant({ say: [handle("lead")] }, REVIEWER);
    const reply = refusal(checkSay(reviewer, OUTSIDE, { to: "all", text: "Done." }), "all outside a room");

    assert.equal(reply.code, "outside_grant");
    assert.ok(reply.text.startsWith(WORDS.refusals.outside_grant), `the reply starts with the refusal: ${reply.text}`);
    assert.ok(reply.text.endsWith(` ${reachLine(["lead"])}`), `the reply ends with the labels in reach: ${reply.text}`);
  });

  it("a start with no can.start is refused with outside_grant", () => {
    const lead = resolveGrant(undefined, LEAD);
    const reply = refusal(checkStart(lead, OUTSIDE), "a start with no can.start");
    assert.equal(reply.code, "outside_grant");
    assert.ok(reply.text.startsWith(WORDS.refusals.outside_grant), `the reply starts with the refusal: ${reply.text}`);
    assert.ok(reply.text.endsWith(` ${reachLine([])}`), `the reply ends with the labels in reach: ${reply.text}`);

    const starter = resolveGrant({ start: true }, LEAD);
    assert.deepEqual(starter.start, { children: false }, "start: true sets no limit");
    assert.deepEqual(checkStart(starter, OUTSIDE), { ok: true });
    assert.deepEqual(listedTools(starter, OUTSIDE), ["report", "say", "start"], "a grant with start lists say for its children, and start");
  });
});
