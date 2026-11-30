// The worker disposes of its steps last, before it clears its pid. A step the host stopped, such
// as with `sous stop --step`, settles for the engine at once, while its program still closes. So
// dispose() waits for each step in flight to settle first: a worker that has ended leaves no
// program of its run behind.

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createSteps } from "../src/steps/steps.js";

describe("disposing of the steps", () => {
  it("waits for a step in flight to settle", async () => {
    let finish!: (value: string) => void;
    const steps = createSteps({ cwd: mkdtempSync(join(tmpdir(), "engine-dispose-")), inner: { run: () => new Promise<string>((done) => (finish = done)) } });
    const route = steps.route({ label: "a", model: "claude/haiku" });
    const step = steps.run("hello", { label: "a", route, ...(route.requested === undefined ? {} : { model: route.requested }) });
    let disposed = false;
    const disposing = steps.dispose().then(() => (disposed = true));
    await new Promise((done) => setTimeout(done, 100));
    assert.equal(disposed, false, "dispose waits while the step runs");
    finish("ok");
    assert.equal(await step, "ok");
    await disposing;
    assert.equal(disposed, true);
  });
});
