// The stories of the search palette over the page's other layers, and of the run page's hint with
// the sidebar hidden. Each test starts `sous serve` in E's here project of the fixture home
// (helpers/fixture-home.ts), with the page pnpm build makes, and opens it in Chromium.
//
// The palette and its scrim draw above every other popup: with the member card and its Join menu
// open, Cmd+K (Ctrl+K) opens the palette, the palette is the topmost element at its own center, and
// the scrim covers the menu and the card. With the sidebar hidden, the canvas's hint line starts
// where the run's title does, clear of the Show button.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { homeOf } from "../../src/api.js";
import { homePaths } from "../../src/home.js";
import { closeBrowser, open, type Theme } from "../helpers/browser.js";
import { fixtureHome } from "../helpers/fixture-home.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];

const fixture = fixtureHome({ after });
const url = await fixture.world.serve([], fixture.here);
const run = homeOf(homePaths(fixture.world.home), fixture.here).runs.find((row) => row.id === "r-7k2m");
assert.ok(run, "the fixture has the run r-7k2m");

/**
 * What the page draws on top at the center of the element `selector` finds: "palette" when it is in
 * the search palette, "scrim" when it is the palette's scrim, else the top element's tag and classes.
 */
const topAt = (selector: string) => `(() => {
  const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  const palette = document.querySelector('[role="dialog"][aria-label="Search"]');
  if (palette && palette.contains(top)) return "palette";
  if (top && top.matches(".palette-scrim")) return "scrim";
  return top ? top.tagName.toLowerCase() + [...top.classList].map((name) => "." + name).join("") : "nothing";
})()`;

/** Waits until the main area shows the heading `name`. */
const headingOf = (page: Page, name: string) => page.locator("main").getByRole("heading", { level: 1, name, exact: true }).waitFor({ state: "visible" });

test("the palette and its scrim draw above the member card and its open Join menu", async (t) => {
  for (const theme of THEMES) {
    await t.test(`in ${theme}`, async () => {
      const story = await open(new URL(`/runs/${run.id}/reviewer`, url).href, "desktop", theme, { reducedMotion: true });
      const { page } = story;
      const card = page.getByRole("dialog").filter({ has: page.getByRole("heading", { level: 3, name: "reviewer" }) });
      await card.waitFor({ state: "visible" });
      await card.getByRole("button", { name: "Open with" }).click();
      const menu = page.locator("#join-menu");
      await menu.waitFor({ state: "visible" });

      await page.keyboard.press("ControlOrMeta+K");
      const palette = page.getByRole("dialog", { name: "Search" });
      await palette.waitFor({ state: "visible" });
      assert.equal(await menu.isVisible(), true, "the Join menu is still open under the palette");
      assert.equal(await page.evaluate(topAt('[role="dialog"][aria-label="Search"]')), "palette", "the palette is on top at its center");
      assert.equal(await page.evaluate(topAt("#join-menu")), "scrim", "the scrim covers the Join menu");
      assert.equal(await page.evaluate(topAt(".pop")), "scrim", "the scrim covers the member card");
      await story.close();
    });
  }
});

test("with the box's @ list open, Cmd+K leaves the palette closed and the focus in the box, and Escape closes the list", async () => {
  const story = await open(new URL(`/runs/${run.id}`, url).href, "desktop", "light", { reducedMotion: true });
  const { page } = story;
  await headingOf(page, run.title);
  await page.getByRole("button", { name: "Write to someone else" }).click();
  await page.getByRole("textbox", { name: "Message" }).click();
  await page.keyboard.type("hi @");
  const list = page.getByRole("listbox", { name: "Mention someone" });
  await list.waitFor({ state: "visible" });

  // After the shortcut, an r goes to the box, not to a palette's field: the list narrows to
  // reviewer, so the page has handled both keys, and the palette never opened.
  await page.keyboard.press("ControlOrMeta+K");
  await page.keyboard.type("r");
  await list.getByRole("option", { name: /reviewer/ }).waitFor({ state: "visible" });
  assert.equal(await list.getByRole("option").count(), 1, "the @ list offers reviewer alone");
  assert.equal(await page.getByRole("textbox", { name: "Message" }).inputValue(), "hi @r", "the box kept the focus and the r");
  assert.equal(await page.getByRole("dialog", { name: "Search" }).count(), 0, "the palette stays closed");
  await page.keyboard.press("Escape");
  await list.waitFor({ state: "detached" });
  assert.equal(await page.getByRole("dialog", { name: "Search" }).count(), 0, "Escape closed the @ list, and no palette is open");
  await story.close();
});

test("with the sidebar hidden, the run page's hint line starts where the run's title does", async (t) => {
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1180, height: 820 },
    { width: 1100, height: 760 },
  ]) {
    await t.test(`at ${size.width}x${size.height}`, async () => {
      const story = await open(url, "desktop", "light");
      const { page } = story;
      await page.setViewportSize(size);
      await page.getByRole("button", { name: "Hide the sidebar" }).click();
      await page.goto(new URL(`/runs/${run.id}`, url).href, { waitUntil: "load" });
      await headingOf(page, run.title);
      const hint = page.getByText("Click a member or an arrow to read only its messages.");
      await hint.waitFor({ state: "visible" });
      const title = await page.locator("main h1").boundingBox();
      const line = await hint.boundingBox();
      const show = await page.getByRole("button", { name: "Show the sidebar" }).boundingBox();
      assert.ok(title && line && show);
      assert.ok(Math.abs(line.x - title.x) < 1, `The hint starts at ${line.x}, the title at ${title.x}.`);
      assert.ok(line.x >= show.x + show.width, "The hint starts right of the Show button.");
      await story.close();
    });
  }
});
