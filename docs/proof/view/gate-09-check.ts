// Gate 9's own check: a running run's page shows a new message, a status change or a typing line
// within two seconds, with no reload.
//
// It adds to packages/cli/test/browser/live.test.ts what that story leaves out: the number each change
// took, from the write to the screen, a status change in each direction (a member at work, idle,
// joined, and the run's own status), a typing line in the thread as well as on the node, and a count
// of the page's navigations, which must stay at zero.
//
// Run it from packages/cli, through the temp-HOME wrapper:
//
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-09-check.ts
//
// GATE09_BAR_MS sets the bar, 2000 by default. Each change is waited for up to 10 seconds, so a slow
// change still records its time before the bar fails it. The times go to docs/proof/view/gate-09/
// measures.json, with screenshots next to it.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { after, test } from "node:test";
import { updateRecord } from "../../../packages/cli/src/store.js";
import { closeBrowser, open } from "../../../packages/cli/test/helpers/browser.js";
import { fixtureHome } from "../../../packages/cli/test/helpers/fixture-home.js";
import { liveRun } from "../../../packages/cli/test/helpers/live-fixture.js";
import { runOf } from "../../../packages/cli/test/helpers/world.js";

after(closeBrowser);

const BAR_MS = Number(process.env.GATE09_BAR_MS ?? 2000);
/** How long a change is waited for, so its time is known even past the bar. */
const WAIT_MS = 10_000;
const EVIDENCE = resolve(process.cwd(), "../../docs/proof/view/gate-09");

interface Measure {
  case: string;
  ms: number;
  bar: number;
  passed: boolean;
  error?: string;
}

test("gate 9: r-3f9a's page shows each change within the bar, with no reload", async (t) => {
  mkdirSync(EVIDENCE, { recursive: true });
  const fixture = fixtureHome(t);
  const w = fixture.world;
  const live = liveRun(w, "r-3f9a");
  const run = runOf(w, "r-3f9a");
  const url = await w.serve([], fixture.here);
  const address = new URL("/runs/r-3f9a", url).href;
  const story = await open(address, "desktop", "light");
  const { page } = story;
  const canvas = page.locator("#canvas");
  const pane = page.locator("#pane");
  const node = (member: string, extra = "") => canvas.locator(`.node${extra}[data-member="${member}"]`);
  await node("implementer").waitFor({ state: "visible" });
  await pane.locator(".msgs").waitFor({ state: "visible" });

  // A reload would drop this mark, and each navigation of the main frame, a history push included, counts.
  await page.evaluate("window.__gate09 = 'kept'");
  const navigations: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) navigations.push(frame.url());
  });
  const documents: string[] = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest()) documents.push(request.url());
  });

  const measures: Measure[] = [];
  /** Writes `change`, then times until `shown` resolves. A change that never shows records its error. */
  const measure = async (name: string, change: () => void, shown: () => Promise<unknown>) => {
    const start = performance.now();
    change();
    try {
      await shown();
      const ms = Math.round(performance.now() - start);
      measures.push({ case: name, ms, bar: BAR_MS, passed: ms <= BAR_MS });
      console.log(`${name}: ${ms} ms (bar ${BAR_MS} ms)`);
    } catch (error) {
      measures.push({ case: name, ms: -1, bar: BAR_MS, passed: false, error: (error as Error).message.split("\n")[0] });
      console.log(`${name}: did not show within ${WAIT_MS} ms`);
    }
  };

  // A new message shows in the thread.
  {
    const said = "Gate 9: the dead state now has its own test.";
    await measure("a new message", () => live.say(said), () => pane.locator(".msg", { hasText: said }).waitFor({ state: "visible", timeout: WAIT_MS }));
  }

  // A typing line shows on the member's node and in the thread's live line.
  {
    const typed = "Gate 9: writing the backoff table for the docs.";
    await measure(
      "a typing line",
      () => live.typing("implementer", typed),
      () =>
        Promise.all([
          node("implementer").filter({ hasText: typed }).waitFor({ state: "visible", timeout: WAIT_MS }),
          pane.locator(".line.live", { hasText: typed }).waitFor({ state: "visible", timeout: WAIT_MS }),
        ]),
    );
    await page.screenshot({ path: resolve(EVIDENCE, "typing-line.png") });
  }

  // A newer typing line replaces the last one.
  {
    const typed = "Gate 9: running pnpm test -- webhooks again.";
    await measure(
      "a newer typing line",
      () => live.typing("implementer", typed),
      () =>
        Promise.all([
          node("implementer").filter({ hasText: typed }).waitFor({ state: "visible", timeout: WAIT_MS }),
          pane.locator(".line.live", { hasText: typed }).waitFor({ state: "visible", timeout: WAIT_MS }),
        ]),
    );
  }

  // A member that starts work shows as working.
  {
    await measure("a member's status: idle to working", () => live.setStatus("reviewer", "working"), () => node("reviewer", ".working").waitFor({ state: "visible", timeout: WAIT_MS }));
  }

  // A member that stops work no longer shows as working.
  {
    await measure("a member's status: working to idle", () => live.setStatus("reviewer", "idle"), () => node("reviewer", ":not(.working)").waitFor({ state: "visible", timeout: WAIT_MS }));
  }

  // A member the person joins shows as joined, on its node and in the run's meta line.
  {
    await measure(
      "a member's status: idle to joined",
      () => live.setStatus("reviewer", "joined"),
      () =>
        Promise.all([
          node("reviewer", ".joined").waitFor({ state: "visible", timeout: WAIT_MS }),
          page.locator(".meta", { hasText: "Waits for you to leave the session" }).waitFor({ state: "visible", timeout: WAIT_MS }),
        ]),
    );
    await page.screenshot({ path: resolve(EVIDENCE, "joined.png") });
  }

  // A member the person leaves no longer shows as joined.
  {
    await measure("a member's status: joined to idle", () => live.setStatus("reviewer", "idle"), () => node("reviewer", ":not(.joined)").waitFor({ state: "visible", timeout: WAIT_MS }));
  }

  // The run's own status change shows in the run's meta line.
  {
    await measure(
      "the run's status: running to needs you",
      () => updateRecord(run, (record) => void (record.status = "waiting")),
      () => page.locator(".meta b", { hasText: /^Needs you$/ }).waitFor({ state: "visible", timeout: WAIT_MS }),
    );
    await page.screenshot({ path: resolve(EVIDENCE, "run-status.png") });
    await measure(
      "the run's status: needs you to running",
      () => updateRecord(run, (record) => void (record.status = "running")),
      () => page.locator(".meta b", { hasText: /^Running$/ }).waitFor({ state: "visible", timeout: WAIT_MS }),
    );
  }

  const mark = await page.evaluate("window.__gate09");
  const result = { url: address, bar: BAR_MS, measures, navigations, documents, mark, urlAfter: page.url() };
  writeFileSync(resolve(EVIDENCE, "measures.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));

  // One named check per case. node:test runs these once the body above has finished.
  assert.equal(measures.length, 9, "every case recorded its time");
  for (const m of measures) {
    t.test(`${m.case} shows within ${BAR_MS} ms`, () => {
      assert.equal(m.error, undefined, `${m.case} never showed: ${m.error}`);
      assert.ok(m.passed, `${m.case} took ${m.ms} ms, over the bar of ${BAR_MS} ms`);
    });
  }
  t.test("the page never reloaded or navigated", () => {
    assert.equal(mark, "kept", "The page reloaded: its window mark is gone.");
    assert.deepEqual(navigations, [], "The main frame navigated.");
    assert.deepEqual(documents, [], "The page asked for a new document.");
    assert.equal(result.urlAfter, address, "The page's address changed.");
  });

  // Fails when the page had a console error, a page error or a CSP violation.
  await story.close();
});
