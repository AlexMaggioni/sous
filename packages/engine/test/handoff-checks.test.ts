// The checks of a handoff call (design 5.3), in order. The first one that refuses gives the reply.
// The exit check refuses a missing or unknown exit of a step with several, and a step with one
// exit takes it whatever `to` says. A check that waits marks the call as being checked, so a second
// call is refused meanwhile.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkHandoff, type HandoffCall } from "../src/tools.js";
import { agent, exit } from "./helpers/plan.js";

const two = agent("review", "Review it.", { exits: [exit("fix", "implement"), exit("done")] });
const one = agent("implement", "Fix it.", { exits: [exit("review")] });

const call = (over: Partial<HandoffCall>): HandoffCall => ({ step: two, entry: "review.1", folder: "/p", out: "/p/.sous/out/20261210-101500-3f9a/review.1", message: "Done.", to: "done", live: { turn: true, handed: false, checking: false }, ...over });
const said = async (over: Partial<HandoffCall>) => (await checkHandoff(call(over)))?.reply.text;

test("each check refuses with the design's words, in order", async () => {
  assert.equal(await said({ live: { turn: false, handed: true, checking: true }, message: "" }), "No turn of yours runs now, so there is nothing to hand off.");
  assert.equal(await said({ live: { turn: true, handed: true, checking: true } }), "You handed off already, and a step hands off once. End your turn now.");
  assert.equal(await said({ live: { turn: true, handed: false, checking: true } }), "Your other handoff call is still being checked. Wait for its reply.");
  assert.equal(await said({ message: "  " }), "The message is empty. Write what the next step needs in `message`.");
  assert.equal(await said({ to: undefined }), "Name the exit in `to`. This step's exits: fix, done.");
  assert.equal(await said({ to: "ship" }), "This step has no exit named ship. Its exits: fix, done.");
  assert.equal((await checkHandoff(call({ to: "ship" })))?.why, "exit");
});

test("a passing call names its exit, and a step with one exit takes it", async () => {
  const several = call({ to: "fix" });
  assert.equal(await checkHandoff(several), undefined);
  assert.deepEqual(several.exit, { name: "fix", to: "implement" });
  const single = call({ step: one, to: undefined });
  assert.equal(await checkHandoff(single), undefined);
  assert.deepEqual(single.exit, { name: "review", to: "review" });
});

test("a check that waits marks the call as being checked, and a turn that ended meanwhile refuses it", async () => {
  let release: () => void = () => {};
  const waited = new Promise<void>((done) => (release = done));
  const later = async () => {
    await waited;
    return undefined;
  };
  const first = call({});
  const pending = checkHandoff(first, [later]);
  assert.equal(first.live.checking, true);
  assert.equal(await checkHandoff({ ...call({}), live: first.live }).then((r) => r?.reply.text), "Your other handoff call is still being checked. Wait for its reply.");
  first.live.turn = false;
  release();
  assert.equal((await pending)?.reply.text, "No turn of yours runs now, so there is nothing to hand off.");
  assert.equal(first.live.checking, false);
});
