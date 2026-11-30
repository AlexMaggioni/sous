// What a start may do and what a child gets, as the pure rules decide them (DESIGN "Children",
// scenario 12 of ACCEPTANCE.md). A start past max, or with a model other than the grant's, is
// refused with limit, and the text names the max or the model. A name that has a line under the
// same parent gives that child back. A child's grant is the defaults cut down to its parent's, and
// it reaches its parent alone.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HarnessId } from "@sous-run/harnesses";
import type { CallReply, ChildLine, SessionRef } from "../../src/protocol/calls.js";
import { checkStartLimits, childGrant, childMessage, childRef, type StartState } from "../../src/protocol/children.js";
import { checkSay, checkStart, listedTools, reach, resolveGrant, type StartVerdict, type TurnGrant } from "../../src/protocol/grants.js";
import { noteOfDeliveries, perRecipient, toDeliveries } from "../../src/protocol/queue.js";
import { reachLine, WORDS } from "../../src/protocol/words.js";
import type { SessionHandle } from "../../src/turns/session.js";

const RUN = "run-a";
const ref = (label: string): SessionRef => ({ scope: RUN, key: label, label });
const LEAD = ref("lead");
const REVIEWER = ref("reviewer");
const OUTSIDE: TurnGrant = { ask: true, step: true };

/** A handle as session() gives it, for the label the grant reads. */
const handle = (label: string): SessionHandle => ({
  label,
  cwd: "/project",
  send: () => Promise.resolve(undefined),
  fork: () => handle(label),
});

/** The line of a child that `parent` started in its turn `turn`. */
const line = (name: string, parent: SessionRef = LEAD, turn = 2): ChildLine => ({ name, parent, turn, prompt: `Fix ${name}.`, model: "haiku" });

const same = (a: SessionRef, b: SessionRef) => a.scope === b.scope && a.key === b.key;

/**
 * What the run holds for a start: the parent's program and model, the child lines, the labels of
 * the run's script sessions, and how many of the lead's children run.
 */
function stateOf(options: { program?: HarnessId; model?: string; lines?: ChildLine[]; labels?: string[]; running?: number } = {}): StartState {
  const lines = options.lines ?? [];
  return {
    program: options.program ?? "claude",
    ...(options.model === undefined ? {} : { model: options.model }),
    running: (parent) => (same(parent, LEAD) ? (options.running ?? 0) : 0),
    lineOf: (parent, name) => lines.find((one) => same(one.parent, parent) && one.name === name),
    nameTaken: (name) => (options.labels ?? []).includes(name) || lines.some((one) => one.name === name),
  };
}

/** The refusal of a check that must refuse. */
const refusal = (checked: StartVerdict | { ok: true }, what: string) => {
  assert.equal(checked.ok, false, `${what} is refused: ${JSON.stringify(checked)}`);
  return (checked as { ok: false; reply: Extract<CallReply, { accepted: false }> }).reply;
};

/** The verdict of a check that must accept. */
const accepted = (checked: StartVerdict, what: string) => {
  assert.equal(checked.ok, true, `${what} is accepted: ${JSON.stringify(checked)}`);
  return checked as Extract<StartVerdict, { ok: true }>;
};

/** The added sentence of a refusal: its text after the refusal's own words, before the labels in reach. */
const addedOf = (reply: Extract<CallReply, { accepted: false }>, reached: readonly string[]) => {
  const opening = WORDS.refusals[reply.code];
  assert.ok(reply.text.startsWith(opening), `the reply starts with the refusal: ${reply.text}`);
  const closing = ` ${reachLine(reached)}`;
  assert.ok(reply.text.endsWith(closing), `the reply ends with the labels in reach: ${reply.text}`);
  return reply.text.slice(opening.length, reply.text.length - closing.length);
};

const START = { name: "fix-subtract", prompt: "Fix subtract." };

describe("the limits of a start", () => {
  it("a start past max is refused with limit, and the text names the max", () => {
    const lead = resolveGrant({ start: { max: 1, model: "haiku" } }, LEAD);
    const reply = refusal(checkStart(lead, OUTSIDE, START, stateOf({ lines: [line("fix-add")], running: 1 })), "a second start at max 1");
    assert.equal(reply.code, "limit");
    assert.match(addedOf(reply, []), /\b1 helper\b/, `the text names the max: ${reply.text}`);

    const two = resolveGrant({ start: { max: 2 } }, LEAD);
    const under = accepted(checkStart(two, OUTSIDE, START, stateOf({ lines: [line("fix-add")], running: 1 })), "a second start at max 2");
    assert.equal(under.launch, true, "a start under max launches its child");
    const over = refusal(checkStart(two, OUTSIDE, START, stateOf({ lines: [line("fix-add"), line("fix-power")], running: 2 })), "a third start at max 2");
    assert.match(addedOf(over, []), /\b2 helpers\b/, `the text names the max: ${over.text}`);
  });

  it("a start with a model other than the grant's is refused with limit, and the text names the model", () => {
    const lead = resolveGrant({ start: { max: 1, model: "haiku" } }, LEAD);
    const reply = refusal(checkStart(lead, OUTSIDE, { ...START, model: "opus" }, stateOf()), "a start with opus");
    assert.equal(reply.code, "limit");
    const added = addedOf(reply, []);
    assert.match(added, /\bopus\b/, `the text names the model asked for: ${reply.text}`);
    assert.match(added, /\bhaiku\b/, `the text names the model the grant allows: ${reply.text}`);

    const routed = accepted(checkStart(lead, OUTSIDE, { ...START, model: "claude/haiku" }, stateOf()), "a start with claude/haiku");
    assert.deepEqual(routed.launch && routed.model, "claude/haiku", "claude/haiku is the grant's haiku after the run's model routing");
  });

  it("a start with a model the parent's program cannot run is refused with limit, and the text names the model", () => {
    const codex = { program: "codex" as const, model: "codex/gpt-6-luna" };
    const lead = resolveGrant({ start: true }, LEAD);
    const reply = refusal(checkStart(lead, OUTSIDE, { ...START, model: "haiku" }, stateOf(codex)), "haiku on a Codex parent");
    assert.equal(reply.code, "limit");
    assert.match(addedOf(reply, []), /\bhaiku\b/, `the text names the model: ${reply.text}`);

    const narrowed = resolveGrant({ start: { model: "haiku" } }, LEAD);
    const left = refusal(checkStart(narrowed, OUTSIDE, START, stateOf(codex)), "the grant's haiku on a Codex parent");
    assert.equal(left.code, "limit");
    assert.match(addedOf(left, []), /\bhaiku\b/, `the text names the grant's model: ${left.text}`);

    const own = accepted(checkStart(lead, OUTSIDE, { ...START, model: "codex/gpt-6-luna" }, stateOf(codex)), "a Codex model on a Codex parent");
    assert.deepEqual(own.launch && own.model, "codex/gpt-6-luna");
  });

  it("a start whose name has a line under this parent gives that child back", () => {
    const lead = resolveGrant({ start: { max: 1, model: "haiku" } }, LEAD);
    const first = line("fix-add", LEAD, 3);
    // The parent's turn ran again after a crash and got another index; the line is found by the
    // parent's session and the name. Its child runs, so the lead is at max.
    const state = stateOf({ lines: [first, line("check", REVIEWER)], running: 1 });
    const back = accepted(checkStart(lead, OUTSIDE, { name: "fix-add", prompt: "Fix add." }, state), "the same start again");
    assert.equal(back.launch, false, "a give-back launches nothing");
    assert.deepEqual(!back.launch && back.line, first);
    assert.deepEqual(back.reply, { accepted: true, text: WORDS.givenBack("fix-add"), name: "fix-add" });

    const other = refusal(checkStart(lead, OUTSIDE, { name: "check", prompt: "Check." }, state), "a start of another parent's child's name");
    assert.equal(other.code, "name_taken", "a line under another parent is not given back");
  });

  it("a start with a name another session of the run has is refused with name_taken", () => {
    const lead = resolveGrant({ start: true, say: [handle("reviewer")] }, LEAD);
    const reply = refusal(checkStart(lead, OUTSIDE, { name: "reviewer", prompt: "Review." }, stateOf({ labels: ["lead", "reviewer"] })), "a start named reviewer");
    assert.equal(reply.code, "name_taken");
    addedOf(reply, ["reviewer"]);
    const own = refusal(checkStart(lead, OUTSIDE, { name: "lead", prompt: "Lead." }, stateOf({ labels: ["lead", "reviewer"] })), "a start named after the parent");
    assert.equal(own.code, "name_taken");
  });

  it("a start with no can.start is refused with outside_grant", () => {
    const lead = resolveGrant(undefined, LEAD);
    const reply = refusal(checkStart(lead, OUTSIDE, START, stateOf()), "a start with no can.start");
    assert.equal(reply.code, "outside_grant");
    assert.equal(addedOf(reply, []), ` ${WORDS.grant.noStart}`);
    // The limits refuse it too, before they read the name or the model.
    assert.deepEqual(checkStartLimits(lead, START, stateOf({ lines: [line("fix-subtract")] })), { verdict: "refused", code: "outside_grant", added: WORDS.grant.noStart });
    const off = refusal(checkStart(resolveGrant({ start: true }, LEAD), { ...OUTSIDE, step: false }, START, stateOf()), "a start with no step");
    assert.equal(off.code, "no_step");
  });

  it("an accepted start answers with the child's name", () => {
    const lead = resolveGrant({ start: { max: 2, model: "haiku" } }, LEAD);
    const started = accepted(checkStart(lead, OUTSIDE, START, stateOf({ lines: [line("fix-add")], running: 1 })), "a start under max");
    assert.deepEqual(started.reply, { accepted: true, text: WORDS.started("fix-subtract"), name: "fix-subtract" });
    assert.equal(WORDS.started("fix-add"), "Started fix-add. Its result comes to you in a later turn, once you end this one with mcp__sous__report and status \"working\", so do not wait or sleep for it.");
  });

  it("the child's model is the call's, else the grant's, else the parent's", () => {
    const model = (checked: StartVerdict) => {
      const verdict = accepted(checked, "the start");
      return verdict.launch ? verdict.model : undefined;
    };
    const open = resolveGrant({ start: true }, LEAD);
    const narrowed = resolveGrant({ start: { model: "haiku" } }, LEAD);
    assert.equal(model(checkStart(open, OUTSIDE, { ...START, model: "sonnet" }, stateOf({ model: "opus" }))), "sonnet", "the call's");
    assert.equal(model(checkStart(narrowed, OUTSIDE, START, stateOf({ model: "opus" }))), "haiku", "the grant's");
    assert.equal(model(checkStart(open, OUTSIDE, START, stateOf({ model: "opus" }))), "opus", "the parent's");
    assert.equal(model(checkStart(open, OUTSIDE, START, stateOf())), "claude", "the parent's program alone, which runs its own default model");
  });
});

describe("a start's name and model, as 5b settles them", () => {
  it("a name that is empty or has a space at either end is refused with bad_arguments, beside a script label it pads", () => {
    const lead = resolveGrant({ start: true }, LEAD);
    for (const name of ["", " fix ", "fix ", " fix"]) {
      const reply = refusal(checkStart(lead, OUTSIDE, { name, prompt: "Fix it." }, stateOf({ labels: ["fix"] })), `a start named ${JSON.stringify(name)}`);
      assert.equal(reply.code, "bad_arguments", `${JSON.stringify(name)}: ${reply.text}`);
      assert.equal(addedOf(reply, []), ` ${WORDS.grant.badName}`);
    }
  });

  it("a call's model of \"\" is no model: the child runs on the grant's, else the parent's", () => {
    const model = (checked: StartVerdict) => {
      const verdict = accepted(checked, "the start");
      return verdict.launch ? verdict.model : undefined;
    };
    const open = resolveGrant({ start: true }, LEAD);
    const narrowed = resolveGrant({ start: { model: "haiku" } }, LEAD);
    assert.equal(model(checkStart(open, OUTSIDE, { ...START, model: "" }, stateOf({ model: "claude/opus" }))), "claude/opus", "the parent's");
    assert.equal(model(checkStart(narrowed, OUTSIDE, { ...START, model: "" }, stateOf({ model: "claude/opus" }))), "haiku", "the grant's, and no refusal for a model other than it");
  });

  it("a bare Codex model on a Codex parent is refused with a text that says to write it with its program", () => {
    const lead = resolveGrant({ start: true }, LEAD);
    const reply = refusal(checkStart(lead, OUTSIDE, { ...START, model: "gpt-6-luna" }, stateOf({ program: "codex", model: "codex/gpt-6.1-sol" })), "a bare gpt-6-luna");
    assert.equal(reply.code, "limit");
    const added = addedOf(reply, []);
    assert.ok(added.includes("gpt-6-luna") && added.includes("codex/"), `the text names the model and says to write it with its program: ${reply.text}`);
  });
});

describe("a child's session and grant", () => {
  it("a child's session has the run's scope, a key no script label can have, and its name as label", () => {
    const child = childRef(RUN, "fix-add");
    assert.equal(child.scope, RUN);
    assert.equal(child.label, "fix-add");
    assert.notEqual(child.key.trim(), child.key, `a script label is trimmed, so no script session has the key "${child.key}"`);
    assert.notEqual(childRef(RUN, "fix-subtract").key, child.key, "each name has its own key");
  });

  it("a child of a parent with run: false has run: false", () => {
    const self = childRef(RUN, "fix-add");
    assert.equal(childGrant(resolveGrant({ start: true, run: false }, LEAD), self).run, false);
    assert.deepEqual(childGrant(resolveGrant({ start: true, run: ["deploy"] }, LEAD), self).run, ["deploy"], "a parent's list");
    assert.equal(childGrant(resolveGrant({ start: true }, LEAD), self).run, "any", "the default");
  });

  it("a child gets start only with children: true, with the parent's limits", () => {
    const self = childRef(RUN, "fix-add");
    assert.equal(childGrant(resolveGrant({ start: true }, LEAD), self).start, false);
    assert.equal(childGrant(resolveGrant({ start: { max: 2, model: "haiku" } }, LEAD), self).start, false);
    const child = childGrant(resolveGrant({ start: { max: 2, model: "haiku", children: true } }, LEAD), self);
    assert.deepEqual(child.start, { max: 2, model: "haiku", children: true });
    assert.deepEqual(listedTools(child, OUTSIDE), ["report", "say", "start"]);
  });

  it("a child's grant reaches its parent and no other session, so a say to a sibling is refused", () => {
    const self = childRef(RUN, "fix-add");
    const parent = resolveGrant({ start: { max: 2 }, say: [handle("reviewer")], stop: [handle("reviewer")] }, LEAD);
    const child = childGrant(parent, self);
    assert.deepEqual(child.session, self);
    assert.deepEqual(child.parent, LEAD);
    assert.deepEqual({ say: child.say, stop: child.stop, children: child.children, runs: child.runs }, { say: [], stop: [], children: [], runs: [] }, "nothing of the parent's reach");
    assert.deepEqual(reach(child, OUTSIDE), [LEAD]);
    assert.deepEqual(listedTools(child, OUTSIDE), ["report", "say"]);
    assert.deepEqual(checkSay(child, OUTSIDE, { to: ["lead"], text: "Done." }), { ok: true, to: [LEAD] });

    const checked = checkSay(child, OUTSIDE, { to: ["fix-subtract"], text: "Fix power too." });
    assert.equal(checked.ok, false, "a say to a sibling is refused");
    const reply = (checked as { ok: false; reply: Extract<CallReply, { accepted: false }> }).reply;
    assert.equal(reply.code, "outside_grant");
    assert.match(addedOf(reply, ["lead"]), /fix-subtract/, `the text names the sibling: ${reply.text}`);
    assert.equal(checkSay(child, OUTSIDE, { to: ["reviewer"], text: "Hi." }).ok, false, "the parent's can.say is not the child's");
  });
});

describe("a child's message to its parent", () => {
  it("a child's done result, failure reason or question goes to its parent, keyed by the child and its row", () => {
    const fixAdd = line("fix-add");
    const child = childRef(RUN, "fix-add");
    const done = childMessage(fixAdd, { event: "done", result: { fixed: true } }, 4);
    assert.deepEqual(
      { from: done.from, to: done.to, text: done.text, result: done.result },
      { from: { kind: "child", session: child, event: "done" }, to: [LEAD], text: WORDS.child.doneWith, result: { fixed: true } },
    );
    assert.equal(noteOfDeliveries(toDeliveries(perRecipient(done, 0))), `${WORDS.messages}\n\nFrom fix-add:\n${WORDS.child.doneWith}\n{"fixed":true}`);

    const failed = childMessage(fixAdd, { event: "failed", reason: "npm test exited 1" }, 5);
    assert.deepEqual({ from: failed.from, to: failed.to, text: failed.text }, { from: { kind: "child", session: child, event: "failed" }, to: [LEAD], text: WORDS.child.failed("npm test exited 1") });
    assert.equal(failed.result, undefined);
    assert.match(failed.text, /npm test exited 1/, "the failure's reason");

    const asked = childMessage(fixAdd, { event: "asked" }, 6);
    assert.deepEqual({ from: asked.from, to: asked.to, text: asked.text }, { from: { kind: "child", session: child, event: "asked" }, to: [LEAD], text: WORDS.child.asked });

    assert.equal(childMessage(fixAdd, { event: "done", result: { fixed: true } }, 4).id, done.id, "a replayed row gives the same id");
    assert.equal(new Set([done.id, failed.id, asked.id, childMessage(line("fix-subtract"), { event: "asked" }, 6).id]).size, 4, "each child and row has its own id");
    assert.equal(childMessage(fixAdd, { event: "done" }, 7).text, WORDS.child.done, "a done report with no result");
  });
});
