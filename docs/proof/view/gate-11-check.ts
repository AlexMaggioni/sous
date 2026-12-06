// Gate 11's extra check: at 375 wide, nothing scrolls the page sideways in the states that
// width.test.ts does not open. width.test.ts opens each screen of helpers/screens.ts as it loads.
// This check opens, at 375x812 in both themes:
//
// - the Thread tab of each of E's runs, where the thread's messages, gate commands and handoffs show;
// - the Thread tab under a route filter and under a member filter;
// - the box with the @ list open, with every member picked, and with a long word typed;
// - the sidebar drawer on a run and in Build;
// - the Discard dialog, and the "Command copied" toast;
// - Start with each of its three sizes;
// - the workflow page's Details tab.
//
// In each it reads every element that scrolls sideways: the document, the body, and any element
// whose overflow-x lets it scroll and whose content is wider than its box. The graph's #canvas pans,
// and pre and .out blocks scroll inside themselves, as width.test.ts exempts them. It also turns
// the mouse wheel sideways over the page and checks that the window and #main stay at left 0.
// It also checks that the Team and Thread tabs are a tablist on every run.
//
// It saves a screenshot of each state in docs/proof/view/gate-11/.
//
// Run it from packages/cli:
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-11-check.ts

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { closeBrowser, open, type Theme } from "../../../packages/cli/test/helpers/browser.js";
import { FIXTURE_NOW, fixtureHome } from "../../../packages/cli/test/helpers/fixture-home.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];
const OPTIONS = { reducedMotion: true, now: FIXTURE_NOW };
const SHOTS = fileURLToPath(new URL("./gate-11/", import.meta.url));
mkdirSync(SHOTS, { recursive: true });

const fixture = fixtureHome({ after });
const url = await fixture.world.serve([], fixture.here);
const billing = encodeURIComponent(fixture.here);

/**
 * Each element that scrolls sideways, as `<tag>#<id>.<classes> <scrollWidth>/<clientWidth>`: the
 * document and the body, and every element whose overflow-x is auto or scroll, less #canvas, pre
 * and .out. A string, as the page runs no code of the test's.
 */
const SIDEWAYS = `(() => {
  const name = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + [...el.classList].map((one) => "." + one).join("") + " " + el.scrollWidth + "/" + el.clientWidth;
  const out = [];
  for (const el of [document.documentElement, document.body]) if (el.scrollWidth > el.clientWidth) out.push(name(el));
  for (const el of document.querySelectorAll("body *")) {
    if (el.matches("#canvas, #canvas *, pre, .out")) continue;
    const x = getComputedStyle(el).overflowX;
    if ((x === "auto" || x === "scroll") && el.scrollWidth > el.clientWidth + 1) out.push(name(el));
  }
  return out;
})()`;

/** The scroll left of the window and of #main. */
const LEFTS = `[window.scrollX, document.querySelector("#main") ? document.querySelector("#main").scrollLeft : 0]`;

/** Fails when anything scrolls sideways now, or when a sideways wheel over `over` moves the window or #main. */
async function noSideways(page: Page, what: string, over = "#main"): Promise<void> {
  await page.evaluate("document.fonts.ready.then(() => true)");
  const wide = (await page.evaluate(SIDEWAYS)) as string[];
  assert.deepEqual(wide, [], `${what} scrolls sideways at 375.`);
  const target = page.locator(over).first();
  const box = await target.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 300));
    await page.mouse.wheel(400, 0);
    await page.waitForTimeout(100);
  }
  await page.evaluate("window.scrollTo(400, window.scrollY)");
  assert.deepEqual(await page.evaluate(LEFTS), [0, 0], `${what}: a sideways wheel or scrollTo moved the window or #main.`);
}

const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}${name}.png` });

const openAt = (path: string, theme: Theme) => open(new URL(path, url).href, "phone", theme, OPTIONS);

/** The tab whose name starts with `name`. */
const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}\\b`) });

const RUNS = ["r-7k2m", "r-3f9a", "r-2b7e", "r-8c1d", "r-9d4c", "r-1c5f"];

for (const theme of THEMES) {
  test(`the Thread tab of each run at 375 in ${theme}`, async (t) => {
    for (const id of RUNS) {
      await t.test(id, async () => {
        const story = await openAt(`/runs/${id}`, theme);
        const { page } = story;
        const first = id === "r-8c1d" ? "Session" : "Team";
        await tab(page, first).waitFor({ state: "visible" });
        assert.equal(await page.getByRole("tablist").count(), 1, `${id} has one tablist.`);
        assert.equal(await tab(page, "Thread").count(), 1, `${id} has a Thread tab.`);
        await noSideways(page, `${id} on ${first}`);
        await tab(page, "Thread").click();
        await page.locator('[role="tab"][aria-selected="true"]', { hasText: /Thread/ }).waitFor({ state: "attached" });
        await page.locator("#pane .msgs").waitFor({ state: "visible" });
        await noSideways(page, `${id}'s Thread tab`, "#pane .msgs");
        // The thread at its top, so the oldest rows count too.
        await page.evaluate(`document.querySelector("#pane .msgs").scrollTop = 0`);
        await noSideways(page, `${id}'s Thread tab at its top`, "#pane .msgs");
        await shot(page, `${id}-thread-${theme}`);
        await story.close();
      });
    }
  });

  test(`the thread under a filter at 375 in ${theme}`, async (t) => {
    for (const [name, search] of [
      ["route", "?from=implementer&to=reviewer"],
      ["member", "?member=reviewer"],
    ] as const) {
      await t.test(name, async () => {
        const story = await openAt(`/runs/r-7k2m${search}`, theme);
        const { page } = story;
        // A page loaded on a filter's address opens on Team, as every run's page loads.
        await tab(page, "Thread").click();
        await page.locator('[role="tab"][aria-selected="true"]', { hasText: /Thread/ }).waitFor({ state: "attached" });
        await page.locator("#pane .filter").waitFor({ state: "visible" });
        await noSideways(page, `the ${name} filter`, "#pane .msgs");
        await shot(page, `r-7k2m-${name}-filter-${theme}`);
        await story.close();
      });
    }
  });

  test(`the box at 375 in ${theme}`, async () => {
    const story = await openAt("/runs/r-3f9a", theme);
    const { page } = story;
    await tab(page, "Thread").click();
    const box = page.getByRole("textbox", { name: "Message" });
    await box.waitFor({ state: "visible" });
    await box.click();
    await page.keyboard.type("@");
    await page.locator(".menu.mention").waitFor({ state: "visible" });
    await noSideways(page, "the @ list", "#pane .msgs");
    await shot(page, `r-3f9a-mention-${theme}`);
    // Pick every member the list offers, one at a time.
    for (let pick = 0; pick < 10; pick += 1) {
      const items = page.locator(".menu.mention [cmdk-item]");
      if ((await items.count()) <= 1) break;
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await page.locator(".menu.mention").waitFor({ state: "detached" });
      await page.keyboard.type("@");
      if (!(await page.locator(".menu.mention").isVisible().catch(() => false))) break;
    }
    await page.keyboard.press("Escape");
    assert.ok((await page.locator("#composer .rchip").count()) >= 2, "The box has several chips.");
    await page.keyboard.type(` ${"x".repeat(240)} https://example.invalid/${"a".repeat(160)}`);
    await noSideways(page, "the box with every member and a long word", "#pane .msgs");
    await shot(page, `r-3f9a-box-full-${theme}`);
    await story.close();
  });

  test(`the sidebar drawer at 375 in ${theme}`, async (t) => {
    for (const path of ["/runs/r-7k2m", "/workflows"]) {
      await t.test(path, async () => {
        const story = await openAt(path, theme);
        const { page } = story;
        await page.getByRole("button", { name: "Open the sidebar" }).click();
        await page.locator("#side").waitFor({ state: "visible" });
        await page.waitForTimeout(300);
        await noSideways(page, `the drawer on ${path}`, "#side");
        await shot(page, `drawer${path.replace(/\//g, "-")}-${theme}`);
        await story.close();
      });
    }
  });

  test(`the Discard dialog and the toast at 375 in ${theme}`, async () => {
    const story = await openAt("/runs/r-9d4c", theme);
    const { page } = story;
    await page.locator("#main").getByRole("button", { name: "Discard", exact: true }).click();
    await page.getByRole("alertdialog").waitFor({ state: "visible" });
    await noSideways(page, "the Discard dialog", "body");
    await shot(page, `r-9d4c-discard-${theme}`);
    await page.keyboard.press("Escape");
    await page.getByRole("alertdialog").waitFor({ state: "hidden" });

    await page.goto(new URL("/runs/r-7k2m/reviewer", url).href);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(url).origin });
    const card = page.getByRole("dialog");
    await card.getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
    await card.getByRole("button", { name: "Open with" }).click();
    await page.locator("#join-menu").getByRole("menuitem", { name: /Copy command/ }).click();
    await page.getByText("Command copied").waitFor({ state: "visible" });
    await noSideways(page, "the toast", "body");
    await shot(page, `r-7k2m-toast-${theme}`);
    await story.close();
  });

  test(`Start's three sizes at 375 in ${theme}`, async (t) => {
    for (const size of ["One session", "A team of agents", "A workflow"]) {
      await t.test(size, async () => {
        const story = await openAt("/start", theme);
        const { page } = story;
        await page.locator("#main").getByRole("group", { name: "Size" }).getByRole("button", { name: size, exact: true }).click();
        if (size === "A team of agents") {
          for (const agent of ["implementer", "reviewer", "verifier"]) {
            await page.locator("#main").getByRole("combobox", { name: "Add an agent" }).click();
            await page.getByRole("option", { name: agent, exact: true }).click();
          }
        }
        if (size === "A workflow") {
          await page.locator("#main").getByRole("combobox", { name: "Workflow" }).click();
          await page.getByRole("option", { name: "implement-ticket", exact: true }).click();
        }
        await page.waitForTimeout(200);
        await noSideways(page, `Start with ${size}`);
        await shot(page, `start-${size.replace(/\s+/g, "-").toLowerCase()}-${theme}`);
        await story.close();
      });
    }
  });

  test(`the workflow page's Details tab at 375 in ${theme}`, async () => {
    const story = await openAt(`/workflows/implement-ticket?project=${billing}`, theme);
    const { page } = story;
    await tab(page, "Details").click();
    await page.locator('[role="tab"][aria-selected="true"]', { hasText: /Details/ }).waitFor({ state: "attached" });
    await page.waitForTimeout(200);
    await noSideways(page, "the Details tab", "#main");
    await shot(page, `workflow-details-${theme}`);
    await story.close();
  });
}
