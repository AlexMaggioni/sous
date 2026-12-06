// The width story of the new page (PLAN.md gate 11). It starts `sous serve --new-page` on the
// fixture home (helpers/fixture-home.ts) and opens every screen of helpers/screens.ts at 375x812,
// in the light and the dark theme, with reduced motion and the clock at FIXTURE_NOW. Once the
// screen shows its data and took its step, nothing scrolls the page sideways: the document, the
// body, #main and every .scroll element are no wider inside than they show. The graph's #canvas
// pans, and pre and .out blocks scroll inside themselves, so they are exempt.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import { homeOf } from "../../src/api.js";
import { homePaths } from "../../src/home.js";
import { closeBrowser, open, type Theme } from "../helpers/browser.js";
import { FIXTURE_NOW, fixtureHome } from "../helpers/fixture-home.js";
import { SCREENS } from "../helpers/screens.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];

/** How each page runs: no motion, and the clock at the fixture's now, so the ages read the same each run. */
const OPTIONS = { reducedMotion: true, now: FIXTURE_NOW };

/**
 * Each element that scrolls the page sideways, as `<tag>#<id>.<classes> <scrollWidth>/<clientWidth>`:
 * the document, the body, #main and every .scroll element, less #canvas, pre and .out. It runs in
 * the page as a string, as this package's TypeScript has no DOM types.
 */
const SIDEWAYS = `[document.documentElement, document.body, document.querySelector("main"), ...document.querySelectorAll(".scroll")]
  .filter((el) => el && !el.matches("#canvas, pre, .out") && el.scrollWidth > el.clientWidth)
  .map((el) => \`\${el.tagName.toLowerCase()}\${el.id ? "#" + el.id : ""}\${[...el.classList].map((name) => "." + name).join("")} \${el.scrollWidth}/\${el.clientWidth}\`)`;

const fixture = fixtureHome({ after });
const url = await fixture.world.serve(["--new-page"], fixture.here);

test("no screen scrolls sideways at 375", async (t) => {
  const screens = SCREENS(fixture);
  // Each run screen opens a run of the fixture, so the sweep measures that run's page and not a
  // page that found no run.
  const runs = homeOf(homePaths(fixture.world.home), fixture.here).runs.map((row) => row.id);
  const opened = screens.flatMap((screen) => /^\/runs\/([^/?]+)/.exec(screen.path)?.[1] ?? []);
  assert.deepEqual(
    opened.filter((id) => !runs.includes(id)),
    [],
  );

  for (const screen of screens) {
    for (const theme of THEMES) {
      await t.test(`${screen.name} in ${theme}`, async () => {
        const story = await open(new URL(screen.path, url).href, "phone", theme, OPTIONS);
        const { page } = story;
        await page.locator(screen.ready).first().waitFor({ state: "visible" });
        if (screen.step) await screen.step(page);
        await page.evaluate("document.fonts.ready.then(() => true)");
        const wide = (await page.evaluate(SIDEWAYS)) as string[];
        await story.close();
        assert.deepEqual(wide, [], `${screen.name} at 375 in ${theme} scrolls sideways.`);
      });
    }
  }
});
