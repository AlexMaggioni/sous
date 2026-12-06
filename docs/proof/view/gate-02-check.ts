// Gate 2's own checks, for the cases the repository's tests leave out (docs/proof/view/gate-02.md).
// It serves the fixture home of mock E's runs (packages/cli/test/helpers/fixture-home.ts) on a port
// of its own, with a temporary HOME, and opens the page in Chromium at 1440x900, light and dark:
//
// - the graph is the run page's base: it fills the run view under the head, beside the pane;
// - the rail's "Open the thread" opens the folded pane again;
// - folded, the strip sits on the graph and shows an approval with Review, and a question with Answer;
// - no panel scrolls or moves the page: each desktop panel opens with the window, #main and #canvas
//   scroll unchanged, and with the top bar, the sidebar, #main and the run's title where they were.
//
// Run it from packages/cli:
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-02-check.ts

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";
import { axe, closeBrowser, open, type Theme } from "../../../packages/cli/test/helpers/browser.ts";
import { fixtureHome } from "../../../packages/cli/test/helpers/fixture-home.ts";

after(closeBrowser);

const SHOTS = join(dirname(fileURLToPath(import.meta.url)), "gate-02");
mkdirSync(SHOTS, { recursive: true });
const THEMES: Theme[] = ["light", "dark"];

const fixture = fixtureHome({ after });
const url = await fixture.world.serve([], fixture.here);

/** The scroll positions of the window, #main and #canvas, and the boxes of the page's frame. */
const STATE = `(() => {
  const scroll = (el) => (el && el.getClientRects().length > 0 ? [el.scrollLeft, el.scrollTop] : null);
  const most = (el) => (el && el.getClientRects().length > 0 ? [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight] : null);
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; };
  return {
    scroll: { window: [window.scrollX, window.scrollY], main: scroll(document.querySelector("#main")), canvas: scroll(document.querySelector("#canvas")) },
    frame: { topbar: box(document.querySelector("#topbar")), side: box(document.querySelector("#side")), main: box(document.querySelector("#main")), title: box(document.querySelector("#main h1")) },
    most: { canvas: most(document.querySelector("#canvas")) },
    page: [document.documentElement.scrollWidth, document.documentElement.scrollHeight, window.innerWidth, window.innerHeight],
  };
})()`;

interface State {
  scroll: Record<string, number[] | null>;
  frame: Record<string, number[] | null>;
  most: { canvas: number[] | null };
  page: [number, number, number, number];
}

const state = (page: Page) => page.evaluate(STATE) as Promise<State>;

/** The two desktop windows the panels open in. */
const WINDOWS = [
  { width: 1440, height: 900 },
  { width: 1100, height: 760 },
];

/** #canvas's scrollWidth, clientWidth, scrollHeight and clientHeight. */
const CANVAS = `(() => { const c = document.querySelector("#canvas"); return [c.scrollWidth, c.clientWidth, c.scrollHeight, c.clientHeight]; })()`;

/**
 * Runs `opening`, then fails if it moved a scroll position, the page's frame, or made the page
 * scroll. A fold or an unfold resizes the graph's canvas, which is what the gate asks of it. When
 * the canvas grows past its content, the browser lowers its scroll to the most it can now hold,
 * so with `resizes` the canvas's scroll may only fall to that clamp: min(before, most now).
 */
async function still(page: Page, what: string, opening: () => Promise<void>, shot?: string, resizes = false): Promise<void> {
  const before = await state(page);
  await opening();
  await page.waitForTimeout(350);
  const now = await state(page);
  if (shot) await page.screenshot({ path: join(SHOTS, shot) });
  const expected = { ...before.scroll };
  if (resizes && before.scroll.canvas && now.most.canvas) {
    const [left, top] = before.scroll.canvas as [number, number];
    const [mostLeft, mostTop] = now.most.canvas as [number, number];
    expected.canvas = [Math.min(left, Math.max(0, mostLeft)), Math.min(top, Math.max(0, mostTop))];
  }
  assert.deepEqual(now.scroll, expected, `${what} moved a scroll position.`);
  assert.deepEqual(now.frame, before.frame, `${what} moved the page's frame.`);
  const [width, height, innerWidth, innerHeight] = now.page;
  assert.ok(width <= innerWidth && height <= innerHeight, `${what} left the page ${width}x${height} in a ${innerWidth}x${innerHeight} window, so it scrolls.`);
}

/** Opens `path` and waits for the run's graph. */
async function runAt(path: string, theme: Theme, size?: { width: number; height: number }) {
  const story = await open(new URL(path, url).href, "desktop", theme);
  if (size) await story.page.setViewportSize(size);
  await story.page.locator("#canvas .node").first().waitFor({ state: "visible" });
  await story.page.waitForTimeout(300);
  return story;
}

test("the stillness check fails on a scroll of the canvas and on a move of the sidebar", async () => {
  const story = await runAt("/runs/r-7k2m", "light", WINDOWS[1]);
  const { page } = story;
  await assert.rejects(
    still(page, "A scroll of #canvas", async () => void (await page.evaluate('document.querySelector("#canvas").scrollTop += 40'))),
    /moved a scroll position/,
  );
  await assert.rejects(
    still(page, "A move of #side", async () => void (await page.evaluate('document.querySelector("#side").style.marginTop = "5px"'))),
    /moved the page's frame/,
  );
  await story.close();
});

for (const theme of THEMES) {
  test(`the graph is the run page's base (${theme})`, async () => {
    const story = await runAt("/runs/r-7k2m", theme);
    const { page } = story;
    const box = async (selector: string) => {
      const found = await page.locator(selector).boundingBox();
      assert.ok(found, `${selector} has a box`);
      return found;
    };
    const view = await box("#runview");
    const wrap = await box("#canvas-wrap");
    const pane = await box("#pane-slot");
    const viewport = page.viewportSize()!;
    assert.ok(wrap.width >= view.width * 0.6, `the graph is ${wrap.width} of the run view's ${view.width} px`);
    assert.ok(Math.abs(wrap.y + wrap.height - viewport.height) <= 1, `the graph ends at ${wrap.y + wrap.height}, not at the window's foot ${viewport.height}`);
    assert.ok(Math.abs(wrap.x - view.x) <= 1 && pane.x >= wrap.x + wrap.width - 1, "the graph starts the run view and the pane sits to its right");
    for (const member of ["setup", "implementer", "reviewer", "verifier"]) {
      const node = await box(`#canvas .node[data-member="${member}"]`);
      assert.ok(node.x >= wrap.x && node.x + node.width <= wrap.x + wrap.width, `${member}'s node sits on the graph`);
    }
    await page.screenshot({ path: join(SHOTS, `base-${theme}.png`) });
    await story.close();
  });

  test(`the rail's Open the thread opens the folded pane again (${theme})`, async () => {
    const story = await runAt("/runs/r-3f9a", theme);
    const { page } = story;
    await page.getByRole("button", { name: "Fold the thread" }).click();
    await page.locator("#runview.pane-closed").waitFor({ state: "attached" });
    const rail = page.getByRole("complementary", { name: "Thread, folded" });
    await rail.waitFor({ state: "visible" });
    await page.screenshot({ path: join(SHOTS, `rail-${theme}.png`) });
    await rail.getByRole("button", { name: "Open the thread" }).click();
    await page.locator("#runview:not(.pane-closed)").waitFor({ state: "attached" });
    await page.getByRole("complementary", { name: "Thread" }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Fold the thread" }).waitFor({ state: "visible" });
    // The strip stays in the DOM, hidden, while the pane is open.
    await page.locator("#canvas-wrap button.peek").waitFor({ state: "hidden" });
    await story.close();
  });

  test(`folded, the strip on the graph shows what needs the person with its action (${theme})`, async () => {
    const story = await runAt("/runs/r-2b7e", theme);
    const { page } = story;
    await page.getByRole("button", { name: "Fold the thread" }).click();
    const strip = page.locator("#canvas-wrap button.peek");
    await strip.waitFor({ state: "visible" });
    const text = (await strip.textContent()) ?? "";
    assert.match(text, /writer/);
    assert.match(text, /Review/);
    const wrap = (await page.locator("#canvas-wrap").boundingBox())!;
    const at = (await strip.boundingBox())!;
    assert.ok(at.x >= wrap.x && at.x + at.width <= wrap.x + wrap.width && at.y >= wrap.y && at.y + at.height <= wrap.y + wrap.height, "the strip sits on the graph");
    await page.screenshot({ path: join(SHOTS, `strip-approval-${theme}.png`) });
    await axe(page);
    await strip.click();
    await page.locator("#runview:not(.pane-closed)").waitFor({ state: "attached" });
    await page.locator('#composer textarea[aria-label="Note for writer"]:focus').waitFor({ state: "attached" });

    // The question of r-7k2m shows with Answer.
    await page.goto(new URL("/runs/r-7k2m", url).href);
    await page.locator("#canvas .node").first().waitFor({ state: "visible" });
    const fold = page.getByRole("button", { name: "Fold the thread" });
    if (await fold.isVisible()) await fold.click();
    await strip.waitFor({ state: "visible" });
    assert.match((await strip.textContent()) ?? "", /reviewer asks you.*Answer/s);
    await page.screenshot({ path: join(SHOTS, `strip-question-${theme}.png`) });
    await story.close();
  });

  // At 1440x900 the graph fits its canvas. At 1100x760, still above the 760 px phone width, the
  // canvas scrolls, so a panel that scrolled it would show.
  for (const size of WINDOWS) test(`no panel scrolls or moves the page at ${size.width}x${size.height} (${theme})`, async () => {
    const story = await runAt("/runs/r-7k2m", theme, size);
    const { page } = story;
    const name = `${size.width}x${size.height}-${theme}`;
    const escape = async () => {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    };
    // Each panel opens from a node that shows, so Playwright's click scrolls nothing itself.
    const shown = async (selector: string) => {
      await page.locator(selector).first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
    };
    const canvas = (await page.evaluate(CANVAS)) as number[];
    if (size.width < 1440) assert.ok(canvas[0]! > canvas[1]! || canvas[2]! > canvas[3]!, `at ${size.width}x${size.height} the canvas scrolls: ${canvas.join(" ")}`);

    // A member's card, then its Join menu.
    await shown('#canvas .node[data-member="reviewer"]');
    await still(page, "The reviewer's card", async () => {
      await page.locator('#canvas .node[data-member="reviewer"]').click();
      await page.getByRole("dialog").getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
    }, `card-${name}.png`);
    await still(page, "The Join menu", async () => {
      await page.getByRole("dialog").getByRole("button", { name: "Open with" }).click();
      await page.locator("#join-menu").waitFor({ state: "visible" });
    }, `join-menu-${name}.png`);
    await escape();
    await escape();
    await page.goto(new URL("/runs/r-7k2m", url).href);
    await page.locator("#canvas .node").first().waitFor({ state: "visible" });
    await page.waitForTimeout(300);

    // The end card, the person's card and the helper's card.
    await shown('#canvas .node[data-end="done"]');
    await still(page, "The done card", async () => {
      await page.locator('#canvas .node[data-end="done"]').click();
      await page.getByRole("dialog").waitFor({ state: "visible" });
    }, `done-card-${name}.png`);
    await escape();
    const you = page.locator('#canvas .node[data-end]:not([data-end="done"])');
    assert.ok((await you.count()) > 0, "r-7k2m's graph has the person's node");
    {
      await shown('#canvas .node[data-end]:not([data-end="done"])');
      await still(page, "The person's card", async () => {
        await you.first().click();
        await page.getByRole("dialog").waitFor({ state: "visible" });
      });
      await escape();
    }
    const helper = page.locator("#canvas .node[data-helper]");
    assert.ok((await helper.count()) > 0, "r-7k2m's graph has its helper's node");
    {
      await shown("#canvas .node[data-helper]");
      await still(page, "The helper's card", async () => {
        await helper.first().click();
        await page.getByRole("dialog").waitFor({ state: "visible" });
      });
      await escape();
    }

    // A route filter, by its label.
    await shown('#canvas button.elabel[data-route="implementer>reviewer"]');
    await still(page, "A route filter", async () => {
      await page.getByRole("button", { name: /^Route implementer to reviewer\b/ }).click();
      await page.locator("#pane .filter").waitFor({ state: "visible" });
    });
    await still(page, "Show all", async () => {
      await page.locator("#pane").getByRole("button", { name: "Show all" }).click();
      await page.locator("#pane .filter").waitFor({ state: "detached" });
    });

    // The fold, the strip, and the rail's open button.
    await still(page, "Folding the pane", async () => {
      await page.getByRole("button", { name: "Fold the thread" }).click();
      await page.locator("#runview.pane-closed").waitFor({ state: "attached" });
    }, `folded-${name}.png`, true);
    await still(page, "The strip's Answer", async () => {
      await page.locator("#canvas-wrap button.peek").click();
      await page.locator("#runview:not(.pane-closed)").waitFor({ state: "attached" });
    }, undefined, true);
    await page.getByRole("button", { name: "Fold the thread" }).click();
    await page.locator("#runview.pane-closed").waitFor({ state: "attached" });
    await still(page, "The rail's Open the thread", async () => {
      await page.getByRole("button", { name: "Open the thread" }).click();
      await page.locator("#runview:not(.pane-closed)").waitFor({ state: "attached" });
    }, undefined, true);

    // The @ list of a message box.
    await page.goto(new URL("/runs/r-3f9a", url).href);
    await page.locator("#canvas .node").first().waitFor({ state: "visible" });
    await page.waitForTimeout(300);
    await still(page, "The @ list", async () => {
      await page.getByRole("button", { name: "Add a member" }).click();
      await page.getByRole("listbox").waitFor({ state: "visible" });
    }, `mention-${name}.png`);
    await escape();

    // A hint's tooltip.
    const hinted = page.locator("#main [title], #main [data-hint]").first();
    assert.ok((await hinted.count()) > 0, "r-3f9a's page has a hint");
    {
      await still(page, "A hint", async () => {
        await hinted.hover();
        await page.waitForTimeout(700);
      });
    }

    // The Discard confirm on a stopped run.
    await page.goto(new URL("/runs/r-6e0b", url).href);
    await page.getByRole("button", { name: "Discard" }).waitFor({ state: "visible" });
    await page.waitForTimeout(300);
    await still(page, "The Discard confirm", async () => {
      await page.getByRole("button", { name: "Discard" }).click();
      await page.getByRole("alertdialog").waitFor({ state: "visible" });
    }, `discard-${name}.png`);
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("alertdialog").waitFor({ state: "hidden" });

    await story.close();
  });
}
