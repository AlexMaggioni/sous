// Design 6.1: a slow service holds back only its own trigger. The describe a trigger with no
// `report` key asks (design 7) goes through that trigger's lane, so two triggers on one npm
// connector never wait for each other's describe.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Lanes, triggersPart } from "../src/index.js";
import { count, doneRun, errors, npmFolder, RECORDER, trigger, wrap } from "./helpers/report-default.js";
import { open, quiet, recorderFiles, sent, tickAt, until } from "./helpers/reports.js";

test("a trigger's describe of an npm connector waits only in its own lane, not behind another trigger's", async () => {
  const files = recorderFiles();
  const lanes = new Lanes();
  const s = await open(triggersPart, [trigger("a", "wrapped@1.0.0", files), trigger("b", "wrapped@1.0.0", files)], { lanes });
  const folder = wrap(RECORDER, npmFolder(s));
  let release = () => {};
  const held = lanes.run(`${s.hash}-a`, () => new Promise<void>((done) => (release = done)));
  try {
    const runA = await doneRun(s, "a", "d-1");
    const runB = await doneRun(s, "b", "d-2");
    await tickAt(s, 0);
    await until("b's two reports while a's lane is held", () => sent(files).filter((one) => one.run === runB).length === 2);
    await quiet();
    assert.deepEqual(
      sent(files).map((one) => [one.run, one.status]),
      [
        [runB, "started"],
        [runB, "done"],
      ],
      "nothing of a's goes while its lane is held",
    );
    release();
    await held;
    await until("a's two reports once its lane is free", () => sent(files).filter((one) => one.run === runA).length === 2);
    // a's run waited in its lane while b's asked, so it reads b's kept answer and asks nothing.
    assert.equal(count(folder, "describe"), 1, "describe is asked once for both triggers");
    assert.deepEqual(await errors(s), []);
  } finally {
    release();
    await s.close();
  }
});
