// The width story of the page (PLAN.md gate 11). It starts `sous serve` on the
// fixture home (helpers/fixture-home.ts) and opens every screen of helpers/screens.ts at 375x812,
// in the light and the dark theme, with reduced motion and the clock at FIXTURE_NOW. Once the
// screen shows its data and took its step, nothing scrolls the page sideways: the document, the
// body, #main and every .scroll element are no wider inside than they show. The graph's #canvas
// pans, and pre and .out blocks scroll inside themselves, so they are exempt.
//
// The skill page of writing-tests shows its body as a document at 1440x900 and 375x812, in both
// themes: its headings, its bold word at weight 500, its nested list, its code block and its
// table. At 375 its long code line and its wide table scroll inside their own boxes, and the page
// scrolls nothing sideways. The page passes axe and has no console error or CSP violation.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import { homeOf } from "../../src/api.js";
import { homePaths } from "../../src/home.js";
import { axe, closeBrowser, open, type Theme } from "../helpers/browser.js";
import { FIXTURE_NOW, fixtureHome, WRITING_TESTS_BODY } from "../helpers/fixture-home.js";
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
const url = await fixture.world.serve([], fixture.here);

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

/**
 * The document's parts as the page draws them: the headings, the items of the list and of its
 * nested list, the code block's text, the table's head cells, whether the code block and the
 * table's box each scroll inside themselves, whether each ends inside the window, and the computed
 * looks the .doc styles set.
 */
const DOC = `(() => {
  const doc = document.querySelector("#main .sec .doc");
  const texts = (selector) => [...doc.querySelectorAll(selector)].map((el) => el.textContent.trim());
  const pre = doc.querySelector("pre");
  const box = doc.querySelector("table").parentElement;
  const inside = (el) => el.getBoundingClientRect().right <= window.innerWidth;
  const style = (el) => getComputedStyle(el);
  return {
    section: doc.closest(".sec").querySelector(":scope > h2").textContent,
    h1: texts("h1"), h2: texts("h2"), items: doc.querySelectorAll(":scope > ol > li").length,
    nested: texts("ol > li > ul > li"), code: pre.textContent, th: texts("th"),
    preScrolls: pre.scrollWidth > pre.clientWidth, boxScrolls: box.scrollWidth > box.clientWidth,
    preInside: inside(pre), boxInside: inside(box),
    sizes: { h1: parseFloat(style(doc.querySelector("h1")).fontSize), p: parseFloat(style(doc.querySelector("p")).fontSize) },
    weight: style(doc.querySelector("h1")).fontWeight,
    strong: texts("strong"), strongWeight: style(doc.querySelector("strong")).fontWeight,
    preFont: style(pre).fontFamily, preOverflow: style(pre).overflowX, boxOverflow: style(box).overflowX,
  };
})()`;

test("a skill's body renders as a document at 1440 and 375, and only its code block and table scroll sideways", async (t) => {
  const [command] = WRITING_TESTS_BODY.split("```sh\n")[1]!.split("\n```");
  for (const size of ["desktop", "phone"] as const) {
    for (const theme of THEMES) {
      await t.test(`at ${size === "desktop" ? 1440 : 375} in ${theme}`, async () => {
        const story = await open(new URL("/skills/writing-tests?project=~", url).href, size, theme, OPTIONS);
        const { page } = story;
        await page.locator("#main .sec .doc h1").waitFor({ state: "visible" });
        await page.evaluate("document.fonts.ready.then(() => true)");
        const drawn = (await page.evaluate(DOC)) as Record<string, unknown>;
        assert.equal(drawn.section, "Instructions");
        assert.deepEqual(drawn.h1, ["Writing tests"]);
        assert.deepEqual(drawn.h2, ["Steps"]);
        assert.equal(drawn.items, 2, "the ol has the body's two steps");
        assert.deepEqual(drawn.nested, ["each fails for a missing behavior", "none fails for an import error"]);
        assert.equal(drawn.code, `${command}\n`);
        assert.deepEqual(drawn.th, ["Check", "Command", "File"]);
        const sizes = drawn.sizes as { h1: number; p: number };
        assert.ok(sizes.h1 > sizes.p, `the h1 is larger than the text: ${JSON.stringify(sizes)}`);
        assert.equal(drawn.weight, "500");
        // The page loads Plex Sans at 400 and 500 only, so a bold word is 500, never a faked 700.
        assert.deepEqual(drawn.strong, ["before"]);
        assert.equal(drawn.strongWeight, "500", "a bold word is weight 500");
        assert.match(drawn.preFont as string, /IBM Plex Mono/);
        assert.equal(drawn.preOverflow, "auto");
        assert.equal(drawn.boxOverflow, "auto");
        assert.equal(drawn.preInside, true, "the code block ends inside the window");
        assert.equal(drawn.boxInside, true, "the table's box ends inside the window");
        if (size === "phone") {
          assert.equal(drawn.preScrolls, true, "the long code line scrolls inside its block at 375");
          assert.equal(drawn.boxScrolls, true, "the wide table scrolls inside its box at 375");
        }
        const wide = (await page.evaluate(SIDEWAYS)) as string[];
        assert.deepEqual(wide, [], `the skill page at ${size} in ${theme} scrolls sideways.`);
        await axe(page);
        await story.close();
      });
    }
  }
});
