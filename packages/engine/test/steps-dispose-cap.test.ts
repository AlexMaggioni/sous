// dispose() waits for the steps in flight, but not forever: a step that never settles must not keep
// the worker, and its pid, alive. The cap leaves a stopped Codex step time to settle. Codex waits up
// to 10 s for its turn to stop, then up to 2 s to unsubscribe and 2 s for its server to exit
// (harnesses' codex/run.ts and codex/rpc.ts), 14 s in all. So the cap is 20 s.

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it, mock } from "node:test";
import { createSteps } from "../src/steps/steps.js";

const CAP_MS = 20_000;

/** Lets the promises that are ready run. */
const drain = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

describe("the cap on disposing of the steps", () => {
  afterEach(() => mock.timers.reset());

  it("returns at the cap when a step never settles, and then closes what the steps kept", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    let closed = 0;
    const steps = createSteps({
      cwd: mkdtempSync(join(tmpdir(), "engine-dispose-cap-")),
      inner: { run: () => new Promise<string>(() => {}), dispose: () => void (closed += 1) },
    });
    const route = steps.route({ label: "a", model: "claude/haiku" });
    void steps.run("hello", { label: "a", route, ...(route.requested === undefined ? {} : { model: route.requested }) });
    let disposed = false;
    void steps.dispose().then(() => (disposed = true));
    await drain();
    mock.timers.tick(CAP_MS - 1);
    await drain();
    assert.equal(disposed, false, "dispose still waits 1 ms before the cap");
    assert.equal(closed, 0, "nothing closes before the cap");
    mock.timers.tick(1);
    await drain();
    assert.equal(disposed, true, "dispose returns at the cap");
    assert.equal(closed, 1, "and closes what the steps kept");
  });
});
