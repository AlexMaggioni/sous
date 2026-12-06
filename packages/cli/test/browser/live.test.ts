// The run page as r-3f9a runs, at 1440x900 in both themes. A new message, a member's new status and
// the line a member writes now each show within 2000 ms, with no reload. While the reader is at the
// thread's end, a new entry keeps the thread at its end. Scrolled up more than 40 px, a new entry
// leaves the scroll where the reader put it (decision 33). Each screen passes axe.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { readMessages } from "../../src/store.js";
import { axe, closeBrowser, open, type Theme } from "../helpers/browser.js";
import { fixtureHome } from "../helpers/fixture-home.js";
import { liveRun } from "../helpers/live-fixture.js";
import { runOf } from "../helpers/world.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];

/** How long a change may take to show. */
const LIVE_MS = 2000;

/** The thread's list: how far it is scrolled, and how far its foot is below what shows. */
async function list(page: Page): Promise<{ top: number; below: number }> {
  const [top, below] = (await page.evaluate("(() => { const el = document.querySelector('#pane .msgs'); return [el.scrollTop, el.scrollHeight - el.scrollTop - el.clientHeight]; })()")) as [number, number];
  return { top, below };
}

/** A message long enough to take a few lines of the pane. */
const long = (n: number) => `Step ${n} of the retry work: the queue in src/webhooks/retry.ts now keeps attempt ${n}, its backoff and the time it may run again, so a restart picks it up where it stopped.`;

for (const theme of THEMES) {
  test(`r-3f9a's page takes in its changes live in ${theme}`, async (t) => {
    const fixture = fixtureHome(t);
    const w = fixture.world;
    const live = liveRun(w, "r-3f9a");
    const url = await w.serve(["--new-page"], fixture.here);
    const story = await open(new URL("/runs/r-3f9a", url).href, "desktop", theme);
    const { page } = story;
    const pane = page.locator("#pane");
    await page.locator('#canvas .node[data-member="implementer"]').waitFor({ state: "visible" });
    await pane.locator(".msgs").waitFor({ state: "visible" });
    await axe(page);
    // A reload would drop this mark.
    await page.evaluate("window.__sousStory = 'kept'");

    // A message shows within 2000 ms.
    const said = "The dead state now has its own test.";
    live.say(said);
    await pane.locator(".msg", { hasText: said }).waitFor({ state: "visible", timeout: LIVE_MS });

    // A member's new status shows within 2000 ms.
    live.setStatus("reviewer", "working");
    await page.locator('#canvas .node.working[data-member="reviewer"]').waitFor({ state: "visible", timeout: LIVE_MS });

    // The line a member writes now shows within 2000 ms.
    const typed = "Writing the backoff table for the docs.";
    live.typing("implementer", typed);
    await page.locator('#canvas .node[data-member="implementer"]', { hasText: typed }).waitFor({ state: "visible", timeout: LIVE_MS });
    await axe(page);

    // At the thread's end, a new entry keeps the thread at its end.
    for (let n = 1; n <= 8; n++) live.say(long(n));
    await pane.locator(".msg", { hasText: long(8) }).waitFor({ state: "visible", timeout: LIVE_MS });
    await page.waitForTimeout(200);
    assert.ok((await list(page)).below <= 1, `The thread is not at its end after new entries: ${JSON.stringify(await list(page))}.`);
    live.say(long(9));
    await pane.locator(".msg", { hasText: long(9) }).waitFor({ state: "visible", timeout: LIVE_MS });
    await page.waitForTimeout(200);
    assert.ok((await list(page)).below <= 1, `A new entry left the thread off its end: ${JSON.stringify(await list(page))}.`);

    // Scrolled up more than 40 px, a new entry leaves the scroll where it was.
    await pane.locator(".msgs").hover();
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(300);
    const up = await list(page);
    assert.ok(up.below > 40, `The wheel did not scroll the thread up more than 40 px: ${JSON.stringify(up)}.`);
    live.say(long(10));
    await pane.locator(".msg", { hasText: long(10) }).waitFor({ state: "attached", timeout: LIVE_MS });
    await page.waitForTimeout(200);
    assert.equal((await list(page)).top, up.top, "A new entry moved the thread the reader had scrolled up.");

    assert.equal(await page.evaluate("window.__sousStory"), "kept", "The page reloaded.");
    assert.equal(readMessages(runOf(w, "r-3f9a")).filter((m) => m.text.startsWith("Step ")).length, 10);
    await story.close();
  });
}
