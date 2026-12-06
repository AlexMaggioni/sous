// The accessibility story of the new page (PLAN.md gate 12): axe on every screen, axe with each
// panel open, and focus that shows on every tab stop. It starts `sous serve --new-page` on the
// fixture home (helpers/fixture-home.ts) and opens every screen of helpers/screens.ts at 1440x900
// and 375x812, with reduced motion and the clock at FIXTURE_NOW.
//
// - Each screen, at both sizes in both themes, once it shows its data and took its step, has no
//   serious or critical axe issue.
// - axe runs on the whole document, portals included, with each panel open: the sidebar drawer
//   and the card sheet at 375, and the card, the Join menu, the toast, the @ list, the Discard
//   dialog and a hint at 1440, in both themes.
// - Tab walks every stop of each screen at both sizes. The element with the focus draws an outline
//   or a box-shadow ring, and its box overlaps the viewport (stage 6 ruling P13). This covers the
//   graph's nodes and routes.
//
// The keyboard paths are a11y-keys.test.ts, in a world of their own, since they stop, discard and
// start runs. The file opens one world and serves it once for every test.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { runOf } from "../../src/api.js";
import { homePaths } from "../../src/home.js";
import { axe, closeBrowser, open, type Size, type Story, type Theme } from "../helpers/browser.js";
import { FIXTURE_NOW, fixtureHome } from "../helpers/fixture-home.js";
import { SCREENS, type Screen } from "../helpers/screens.js";

after(closeBrowser);

const SIZES: Size[] = ["desktop", "phone"];
const THEMES: Theme[] = ["light", "dark"];

/** How each page runs: no motion, so a panel shows where it lands, and the clock at the fixture's now. */
const OPTIONS = { reducedMotion: true, now: FIXTURE_NOW };

const fixture = fixtureHome({ after });
const url = await fixture.world.serve(["--new-page"], fixture.here);
const home = homePaths(fixture.world.home);

/** Opens `path` of the served page at `size` in `theme`. */
const openAt = (path: string, size: Size, theme: Theme): Promise<Story> => open(new URL(path, url).href, size, theme, OPTIONS);

/** Opens `screen` at `size` in `theme`, and waits until it shows its data and took its step. */
async function openScreen(screen: Screen, size: Size, theme: Theme): Promise<Story> {
  const story = await openAt(screen.path, size, theme);
  await story.page.locator(screen.ready).first().waitFor({ state: "visible" });
  if (screen.step) await screen.step(story.page);
  return story;
}

test("axe passes on every screen", async (t) => {
  for (const screen of SCREENS(fixture)) {
    for (const size of SIZES) {
      for (const theme of THEMES) {
        await t.test(`${screen.name} at ${size} in ${theme}`, async () => {
          const story = await openScreen(screen, size, theme);
          await axe(story.page);
          await story.close();
        });
      }
    }
  }
});

test("axe passes with each panel open", async (t) => {
  // The Discard dialog opens on a run that may be discarded.
  const done = runOf(home, "r-9d4c");
  assert.ok(done?.can.discard, "r-9d4c may be discarded.");

  for (const theme of THEMES) {
    await t.test(`the sidebar drawer at 375 in ${theme}`, async () => {
      const story = await openAt("/runs/r-7k2m", "phone", theme);
      const { page } = story;
      await page.getByRole("button", { name: "Open the sidebar" }).click();
      await page.locator("#side").waitFor({ state: "visible" });
      await page.locator('#side a[href="/runs/r-3f9a"]').waitFor({ state: "visible" });
      await axe(page);
      await story.close();
    });

    await t.test(`the card sheet at 375 in ${theme}`, async () => {
      const story = await openAt("/runs/r-7k2m/reviewer", "phone", theme);
      const { page } = story;
      await page.getByRole("dialog").getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
      await axe(page);
      await story.close();
    });

    await t.test(`the card, the Join menu and the toast at 1440 in ${theme}`, async () => {
      const story = await openAt("/runs/r-7k2m/reviewer", "desktop", theme);
      const { page } = story;
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(url).origin });
      const card = page.getByRole("dialog");
      await card.getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
      await axe(page);
      await card.getByRole("button", { name: "Open with" }).click();
      const menu = page.locator("#join-menu");
      await menu.waitFor({ state: "visible" });
      await axe(page);
      await menu.getByRole("menuitem", { name: /Copy command/ }).click();
      await page.getByText("Command copied").waitFor({ state: "visible" });
      await axe(page);
      await story.close();
    });

    await t.test(`the @ list at 1440 in ${theme}`, async () => {
      const story = await openAt("/runs/r-3f9a", "desktop", theme);
      const { page } = story;
      await page.getByRole("textbox", { name: "Message" }).click();
      await page.keyboard.type("@");
      await page.locator(".menu.mention").waitFor({ state: "visible" });
      await axe(page);
      await story.close();
    });

    await t.test(`the Discard dialog at 1440 in ${theme}`, async () => {
      const story = await openAt("/runs/r-9d4c", "desktop", theme);
      const { page } = story;
      await page.locator("#main").getByRole("button", { name: "Discard", exact: true }).click();
      const dialog = page.getByRole("alertdialog");
      await dialog.getByRole("heading", { name: "Discard this run?" }).waitFor({ state: "visible" });
      await axe(page);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await story.close();
    });

    await t.test(`a hint at 1440 in ${theme}`, async () => {
      const story = await openAt("/agents/implementer?project=~", "desktop", theme);
      const { page } = story;
      await page.locator("#main").getByRole("button", { name: "Edit", exact: true }).hover();
      await page.getByText("Editing from the page comes later", { exact: true }).first().waitFor({ state: "visible" });
      await axe(page);
      await story.close();
    });
  }
});

/** One tab stop: what it is, whether it draws its focus, and whether it shows in the viewport. */
interface Stop {
  name: string;
  ring: boolean;
  seen: boolean;
  /** Tab came back to a stop it had already reached. */
  again: boolean;
}

/**
 * The element with the focus as a Stop, or null when no element has it. It marks each element it
 * reads, so a second visit shows the walk came round. It runs in the page as a string, as this
 * package's TypeScript has no DOM types.
 */
const FOCUSED = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return null;
  const again = el.__sousStop === true;
  el.__sousStop = true;
  const style = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  const label = el.getAttribute("aria-label") || (el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 40);
  const classes = String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className).trim().split(/\\s+/).filter(Boolean);
  return {
    name: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + classes.map((one) => "." + one).join("") + (label ? ' "' + label + '"' : ""),
    ring: style.outlineStyle !== "none" || style.boxShadow !== "none",
    seen: box.width > 0 && box.height > 0 && box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight,
    again,
  };
})()`;

/** The most Tab presses a walk takes before it fails as never coming round. */
const MOST = 200;

/** Presses Tab until a stop it reached comes round, and gives each stop. A focus on the body passes. */
async function walk(page: Page, where: string): Promise<Stop[]> {
  const stops: Stop[] = [];
  for (let press = 0; press < MOST; press += 1) {
    await page.keyboard.press("Tab");
    const stop = (await page.evaluate(FOCUSED)) as Stop | null;
    // The focus can rest on the body between stops, as when a step leaves it in a menu that
    // closes, or past the last stop. The walk goes on until a stop it reached comes round.
    if (!stop) continue;
    if (stop.again) return stops;
    stops.push(stop);
  }
  assert.fail(`Tab on ${where} never came round after ${MOST} presses.`);
}

test("focus is always visible", async (t) => {
  for (const screen of SCREENS(fixture)) {
    for (const size of SIZES) {
      await t.test(`${screen.name} at ${size}`, async () => {
        const story = await openScreen(screen, size, "light");
        const where = `${screen.name} at ${size}`;
        const stops = await walk(story.page, where);
        await story.close();
        assert.ok(stops.length > 0, `Tab reached nothing on ${where}.`);
        const hidden = stops.filter((stop) => !stop.ring || !stop.seen).map((stop) => `${stop.name}${stop.ring ? "" : " draws no focus"}${stop.seen ? "" : " is outside the viewport"}`);
        assert.deepEqual(hidden, [], `On ${where}, the focus does not show on these stops.`);
      });
    }
  }
});
