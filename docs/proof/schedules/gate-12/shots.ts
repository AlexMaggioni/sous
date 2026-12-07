// Gate 12's screenshots and its checks of the off row at 375 (docs/proof/schedules/gate-12.md).
// The browser story packages/cli/test/browser/schedules-page.test.ts checks the gate. These screens
// have no mock, so this file shoots them for the owner to judge, on the story's own fixture
// (packages/cli/test/helpers/schedule-fixture.ts): triager on in billing-api with the run its
// schedule started, nightly held in web, and sweeper with no entry in billing-api. It runs on a
// temporary HOME, with the fake agent programs, and starts `sous serve` through the fixture's world.
//
// At 1440x900 and 375x812, in light and dark, with reduced motion, it opens each page, scrolls the
// part into view and shoots the window:
//
// - home-next-<size>-<theme>.png: Home's Next.
// - triager-on-<size>-<theme>.png: triager's Schedule section, billing-api's row on, with Turn off.
// - nightly-held-<size>-<theme>.png: nightly's Schedule section, web's row held, with its reason,
//   Turn on again and Turn off.
// - sweeper-off-<size>-<theme>.png: sweeper's Schedule section, billing-api's row off, with Turn on.
// - run-mark-<size>-<theme>.png: the head of the run triager's schedule started, with its mark.
//
// The story shows sweeper's off row and clicks its Turn on only at 1440. So at 375, in each theme,
// on a fixture of its own, this file also clicks Turn on, waits for the row to read on with Turn
// off, and shoots sweeper-turned-on-phone-<theme>.png. Each page it opens passes axe, has no
// console error, page error or CSP violation, and at 375 is no wider than the window.
//
// The story's axe() fails on a serious or critical issue only. After it, this file runs axe again
// and lists every violation of any impact in axe-all.json, so gate-12.md can say what a plain
// "passes axe" finds.
//
// For each shot it also measures each element of the part that holds text and hides what overflows
// it, and lists in cut-off.json each one whose text is wider or taller than its box, with the text
// it holds and what the page shows of it. gate-12.sh fails when the list is not empty. The story
// reads each part's textContent, which the page's CSS does not cut, so it cannot see this.
//
// gate-12.sh runs it. To run it alone, from packages/cli:
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/schedules/gate-12/shots.ts
// GATE_ROOT names the repository whose code and fixture it runs, the one it sits in by default.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Locator, Page } from "playwright";
import type { Size, Theme } from "../../../../packages/cli/test/helpers/browser.ts";
import type { ScheduleFixture } from "../../../../packages/cli/test/helpers/schedule-fixture.ts";

// The repository whose code runs: GATE_ROOT, which gate-12.sh sets from $CODE, else the one this
// file sits in.
const ROOT = process.env.GATE_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const helper = (name: string) => pathToFileURL(join(ROOT, "packages", "cli", "test", "helpers", name)).href;
const { axe, closeBrowser, open } = (await import(helper("browser.ts"))) as typeof import("../../../../packages/cli/test/helpers/browser.ts");
const { scheduleFixture, TRIAGER_RUN } = (await import(helper("schedule-fixture.ts"))) as typeof import("../../../../packages/cli/test/helpers/schedule-fixture.ts");
const { AxeBuilder } = (await import(pathToFileURL(createRequire(join(ROOT, "packages", "cli", "package.json")).resolve("@axe-core/playwright")).href)) as typeof import("@axe-core/playwright");

after(closeBrowser);

const SHOTS = dirname(fileURLToPath(import.meta.url));
mkdirSync(SHOTS, { recursive: true });
const THEMES: Theme[] = ["light", "dark"];
const SIZES: Size[] = ["desktop", "phone"];

const paths = (fixture: ScheduleFixture) => ({
  home: "/",
  triager: `/workflows/triager?project=${encodeURIComponent(fixture.projects["billing-api"])}`,
  nightly: `/workflows/nightly?project=${encodeURIComponent(fixture.projects.web)}`,
  sweeper: `/workflows/sweeper?project=${encodeURIComponent(fixture.projects["billing-api"])}`,
  run: `/runs/${TRIAGER_RUN}`,
});

const section = (page: Page, name: RegExp) => page.locator("#main .sec").filter({ has: page.getByRole("heading", { level: 2, name }) });
const squeeze = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();
const partsOf = async (row: Locator) =>
  (await row.locator(":scope > .t, :scope > .r, :scope > .s > span, :scope > .why").allTextContents()).map(squeeze);

async function details(page: Page, size: Size): Promise<void> {
  if (size === "phone") await page.getByRole("tab", { name: "Details" }).click();
}

async function fits(page: Page): Promise<void> {
  await page.evaluate("document.fonts.ready.then(() => true)");
  const [wide, window] = (await page.evaluate("[document.documentElement.scrollWidth, window.innerWidth]")) as [number, number];
  console.log(`   ${page.url()}: document ${wide} wide in a window of ${window}`);
  assert.ok(wide <= window, `The document at ${page.url()} is ${wide} wide in a window of ${window}.`);
}

/** An element of a shot's part whose text the page cuts. */
interface Cut {
  shot: string;
  element: string;
  text: string;
  box: string;
}
const CUTS: Cut[] = [];

/** Each axe violation of any impact, on each page of a shot. */
const AXE_ALL: Array<{ shot: string; id: string; impact: string; help: string; nodes: string[] }> = [];

/** Runs axe with no filter on impact and keeps each violation for axe-all.json. */
async function axeAll(page: Page, name: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  for (const v of violations) {
    const nodes = v.nodes.map((node) => node.target.join(" "));
    AXE_ALL.push({ shot: `${name}.png`, id: v.id, impact: v.impact ?? "none", help: v.help, nodes });
    console.log(`   axe in ${name}.png: ${v.impact} ${v.id}: ${v.help} at ${nodes.join(", ")}`);
  }
}

/**
 * The elements under `part` that hold text, hide what overflows them, and whose content is wider or
 * taller than their box by more than a pixel. A string made a function in Node, so tsx adds nothing
 * to it, and the page runs it as written.
 */
const CUT_OFF = `(part) => [part, ...part.querySelectorAll("*")].flatMap((el) => {
  if (!el.textContent.trim()) return [];
  const style = getComputedStyle(el);
  const wide = style.overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1;
  const tall = style.overflowY !== "visible" && el.scrollHeight > el.clientHeight + 1;
  if (!wide && !tall) return [];
  const name = el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\\s+/).join(".") : "");
  return [{ element: name, text: el.textContent.replace(/\\s+/g, " ").trim(), box: (wide ? "content " + el.scrollWidth + " wide in a box of " + el.clientWidth : "content " + el.scrollHeight + " tall in a box of " + el.clientHeight) + (style.textOverflow === "ellipsis" ? ", ends in an ellipsis" : "") }];
})`;

/** Scrolls `part` into view, shoots the window to `name`.png, prints what it shot, and notes each element of the part that is cut. */
async function shoot(page: Page, part: Locator, name: string): Promise<void> {
  await part.scrollIntoViewIfNeeded();
  const file = join(SHOTS, `${name}.png`);
  await page.screenshot({ path: file });
  console.log(`   shot ${name}.png: ${squeeze(await part.textContent())}`);
  const found = (await part.evaluate(new Function("part", `return (${CUT_OFF})(part);`) as (part: unknown) => unknown)) as Array<Omit<Cut, "shot">>;
  for (const cut of found) {
    CUTS.push({ shot: `${name}.png`, ...cut });
    console.log(`   CUT in ${name}.png: ${cut.element} "${cut.text}", ${cut.box}`);
  }
}

const fixture = await scheduleFixture({ after });
const url = await fixture.world.serve([], fixture.here);
console.log(`code in ${ROOT}`);
console.log(`sous serve at ${url}`);
const at = paths(fixture);

const PAGES: Array<{ name: string; path: string; part(page: Page, size: Size): Promise<Locator> }> = [
  {
    name: "home-next",
    path: at.home,
    async part(page) {
      const next = section(page, /^Next\b/);
      await next.getByText("Schedules fire while this sous serve runs.").waitFor({ state: "visible" });
      return next;
    },
  },
  {
    name: "triager-on",
    path: at.triager,
    async part(page, size) {
      await details(page, size);
      const sched = section(page, /^Schedule$/);
      await sched.locator(".sched").getByRole("button", { name: "Turn off" }).waitFor({ state: "visible" });
      return sched;
    },
  },
  {
    name: "nightly-held",
    path: at.nightly,
    async part(page, size) {
      await details(page, size);
      const sched = section(page, /^Schedule$/);
      await sched.locator(".sched").getByRole("button", { name: "Turn on again" }).waitFor({ state: "visible" });
      return sched;
    },
  },
  {
    name: "sweeper-off",
    path: at.sweeper,
    async part(page, size) {
      await details(page, size);
      const sched = section(page, /^Schedule$/);
      const row = sched.locator(".sched");
      await row.getByRole("button", { name: "Turn on" }).waitFor({ state: "visible" });
      assert.deepEqual(await partsOf(row), ["billing-api", "off"]);
      return sched;
    },
  },
  {
    name: "run-mark",
    path: at.run,
    async part(page) {
      const mark = page.locator("#main").getByText("Started by the schedule of");
      await mark.waitFor({ state: "visible" });
      assert.equal(await mark.getByRole("link", { name: "triager" }).getAttribute("href"), at.triager);
      return mark;
    },
  },
];

for (const size of SIZES) {
  for (const theme of THEMES) {
    test(`shots at ${size} in ${theme}`, async (t) => {
      for (const each of PAGES) {
        await t.test(each.name, async () => {
          const story = await open(new URL(each.path, url).href, size, theme, { reducedMotion: true, now: Date.now() });
          try {
            const part = await each.part(story.page, size);
            await axe(story.page);
            await axeAll(story.page, `${each.name}-${size}-${theme}`);
            if (size === "phone") await fits(story.page);
            await shoot(story.page, part, `${each.name}-${size}-${theme}`);
          } finally {
            await story.close();
          }
        });
      }
    });
  }
}

for (const theme of THEMES) {
  test(`Turn on at 375 in ${theme}`, async (t) => {
    const own = await scheduleFixture(t);
    const ownUrl = await own.world.serve([], own.here);
    console.log(`sous serve at ${ownUrl}`);
    const story = await open(new URL(paths(own).sweeper, ownUrl).href, "phone", theme, { reducedMotion: true, now: Date.now() });
    try {
      const { page } = story;
      await details(page, "phone");
      const sched = section(page, /^Schedule$/);
      const row = sched.locator(".sched");
      await row.getByRole("button", { name: "Turn on" }).click();
      await row.getByRole("button", { name: "Turn off" }).waitFor({ state: "visible" });
      const parts = await partsOf(row);
      assert.equal(parts[0], "billing-api");
      assert.match(parts[1] ?? "", /^on, next at /);
      console.log(`   after Turn on: ${parts.join(" | ")}`);
      await axe(page);
      await axeAll(page, `sweeper-turned-on-phone-${theme}`);
      await fits(page);
      await shoot(page, sched, `sweeper-turned-on-phone-${theme}`);
    } finally {
      await story.close();
    }
  });
}

test("the lists of cut-off elements and of axe's violations", () => {
  writeFileSync(join(SHOTS, "axe-all.json"), JSON.stringify(AXE_ALL, null, 2) + "\n");
  console.log(`   ${AXE_ALL.length} axe violations of any impact, in axe-all.json`);
  writeFileSync(join(SHOTS, "cut-off.json"), JSON.stringify(CUTS, null, 2) + "\n");
  console.log(`   ${CUTS.length} cut-off elements, in cut-off.json`);
});
