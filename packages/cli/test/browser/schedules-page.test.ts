// The schedules story of the page (schedules PLAN.md gate 12). It starts `sous serve` on the
// schedule fixture (helpers/schedule-fixture.ts): triager on in billing-api, with the run its
// schedule started, nightly held in web, and sweeper with no entry in billing-api.
//
// Each page opens with its clock fixed at the time the story read just before, and its expected
// times count from that same time, so a story that crosses midnight still agrees with the page.
//
// At 1440x900 and 375x812, in the light and the dark theme, with reduced motion:
// - Home's Next lists triager with its project, its next time and its last run, then nightly held
//   with the hold's reason, and the line that says what fires the schedules.
// - triager's page shows its schedule: the cron line, the inputs, hands-off, and billing-api's row
//   on with its next time and Turn off. nightly's page shows web's row held, with the reason, Turn
//   on again and Turn off. At 375 they show under the Details tab.
// - The run triager's schedule started says so in its head, at the minute it fired, and the name
//   links to triager's page in billing-api.
// - The page cuts no text in Home's Next, in a workflow's Schedule section, or in the run's mark:
//   no element there is wider than its box, or taller than a box that hides what overflows.
// - Each page passes axe, has no console error, page error or CSP violation, and at 375 the
//   document is no wider than the window.
//
// At 375, then 320, in each theme, on a fixture of its own with triager on in three more projects
// whose names are longer than half the phone: one with words between hyphens, one of 53 characters,
// and one of 53 characters with no place to break. Each of their Next rows keeps triager whole,
// neither cut nor broken inside the word, and cuts none of its text. A workflow whose name is 55
// characters with no place to break is on in billing-api too. Each part of each Next row, its
// title, its right side and the lines under them, ends inside its row, as it does at each size of
// the sweep.
//
// At 1440, in each theme, on a fixture of its own: sweeper's Turn on makes its row on, sous
// schedule's list says so, and Home lists it. Then nightly's file loses its on: block while its
// page is open, Turn on again is refused, and the page passes axe with the refusal's toast open.
// sous serve refuses with 409, which Chromium logs as a console error. That one line, of the post
// to /schedules, is the only console error the story lets through.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Locator, Page } from "playwright";
import { homePaths } from "../../src/home.js";
import { schedule } from "../../src/schedules.js";
import { axe, closeBrowser, open, type Size, type Story, type Theme } from "../helpers/browser.js";
import { block, flow, projectFlow, turn } from "../helpers/page-schedules.js";
import { CRON, scheduleFixture, TRIAGER_RUN, type ScheduleFixture } from "../helpers/schedule-fixture.js";
import { git } from "../helpers/world.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];
const SIZES: Size[] = ["desktop", "phone"];

/** How each page runs: no motion, so axe and the measures see each part at rest, and its clock at `now`. */
const optionsAt = (now: number) => ({ reducedMotion: true, now });

/** nightly's hold, as sous serve words it, with web under the fixture's HOME. */
const NIGHTLY_HELD = "The on: block of nightly changed since it was turned on. Run sous schedule on nightly in ~/code/web to accept it.";
const SERVICE_LINE = "Schedules fire while this sous serve runs. sous service install starts it at each login.";
/** What sous schedule on says of a workflow with no on: block. */
const REFUSAL = "nightly has no on: block, so it has no schedule.";
/** What Chromium logs of the post that sous serve refuses with 409. */
const REFUSED_POST = "Failed to load resource: the server responded with a status of 409 (Conflict)";

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A schedule's minute as the page shows it at `nowMs`, in local time: HH:MM when it falls on the
 * day of `nowMs`, else its month and day before it, with its year when that is not the year of
 * `nowMs` (schedules DESIGN.md, "Settled before the build"). Each story reads the clock once,
 * before its page opens, and fixes the page's clock at that time, so the page and the expected
 * text count from the same day, also across midnight.
 */
function shown(ms: number, nowMs: number): string {
  const date = new Date(ms);
  const now = new Date(nowMs);
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.toDateString() === now.toDateString()) return clock;
  const day = date.toLocaleDateString("en", { month: "short", day: "numeric" });
  return date.getFullYear() === now.getFullYear() ? `${day}, ${clock}` : `${day} ${date.getFullYear()}, ${clock}`;
}

/** The next 1 January 09:00 in local time after `nowMs`, when each schedule of the fixture fires next. */
function nextFire(nowMs: number): number {
  const now = new Date(nowMs);
  const thisYear = new Date(now.getFullYear(), 0, 1, 9, 0);
  return thisYear.getTime() > nowMs ? thisYear.getTime() : new Date(now.getFullYear() + 1, 0, 1, 9, 0).getTime();
}

/** The paths of the story's pages on a fixture. */
const paths = (fixture: ScheduleFixture) => ({
  home: "/",
  triager: `/workflows/triager?project=${encodeURIComponent(fixture.projects["billing-api"])}`,
  nightly: `/workflows/nightly?project=${encodeURIComponent(fixture.projects.web)}`,
  sweeper: `/workflows/sweeper?project=${encodeURIComponent(fixture.projects["billing-api"])}`,
  run: `/runs/${TRIAGER_RUN}`,
});

/** The section of the main column whose heading matches `name`. */
const section = (page: Page, name: RegExp) => page.locator("#main .sec").filter({ has: page.getByRole("heading", { level: 2, name }) });

/** A text with its runs of white space as one space. */
const squeeze = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();

/** The text of each part of a row: its title, its right side, each line under them, and a hold's reason. */
async function partsOf(row: Locator): Promise<string[]> {
  return (await row.locator(":scope > .t, :scope > .r, :scope > .s > span, :scope > .why").allTextContents()).map(squeeze);
}

/** The facts of a schedule's list, as "term: value". */
async function factsOf(sched: Locator): Promise<string[]> {
  const terms = await sched.locator("dl > dt").allTextContents();
  const values = await sched.locator("dl > dd").allTextContents();
  return terms.map((term, index) => squeeze(`${term}: ${values[index]}`));
}

/** At 375, a workflow's page shows its sections under its Details tab, so it opens that tab. */
async function details(page: Page, size: Size): Promise<void> {
  if (size === "phone") await page.getByRole("tab", { name: "Details" }).click();
}

/**
 * Runs `steps` on the story's page, then closes the story also when a step failed, so its context
 * closes and its problems are reported. When both fail, the error names both.
 */
async function closing(story: Story, steps: () => Promise<void>): Promise<void> {
  let failed: { error: unknown } | undefined;
  try {
    await steps();
  } catch (error) {
    failed = { error };
  }
  try {
    await story.close();
  } catch (problems) {
    // A page with problems and a step that failed: both are reported.
    if (failed) throw new AggregateError([failed.error, problems], "A step failed, and the page had problems.");
    throw problems;
  }
  if (failed) throw failed.error;
}

/**
 * Each element of a part, the part included, whose text the page cuts. An element cuts its text
 * when its content is wider than its box (scrollWidth over clientWidth) and it either hides what
 * overflows, as with an ellipsis, or holds text of its own that spills out. It cuts it too when it
 * hides what overflows and its content is taller than its box. A text is an element's own when the
 * element is the nearest box around it that is not inline: an inline element has no width of its
 * own to measure, so the box it sits in answers for its text. A box whose text wraps in it, or a
 * list whose rows reach past its edge by a negative margin but keep their text whole, cuts nothing.
 * It names the element, its text, the two measures, and an ellipsis when the element ends in one.
 * textContent reads the whole text whatever the CSS shows, so this measures the boxes.
 */
const CUT_OF = String.raw`(part) => [part, ...part.querySelectorAll("*")].flatMap((el) => {
  const text = el.textContent.replace(/\s+/g, " ").trim();
  if (!text) return [];
  const style = getComputedStyle(el);
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let own = false;
  for (let node = walker.nextNode(); node && !own; node = walker.nextNode()) {
    if (!node.textContent.trim()) continue;
    let box = node.parentElement;
    while (box !== el && ["inline", "contents"].includes(getComputedStyle(box).display)) box = box.parentElement;
    own = box === el;
  }
  const wide = el.scrollWidth > el.clientWidth && (style.overflowX !== "visible" || own);
  const tall = el.scrollHeight > el.clientHeight && style.overflowY !== "visible";
  if (!wide && !tall) return [];
  const classes = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean) : [];
  const name = [el.tagName.toLowerCase(), ...classes].join(".");
  const measure = wide ? el.scrollWidth + " wide in a box of " + el.clientWidth : el.scrollHeight + " tall in a box of " + el.clientHeight;
  return [name + " " + JSON.stringify(text) + ": " + measure + (style.textOverflow === "ellipsis" ? ", ends in an ellipsis" : "")];
})`;

/**
 * Runs `source`, the text of a function of one element, on the element of `part`. Playwright runs
 * a string as an expression and passes it no element, so the string becomes a function here. The
 * cli's tests type-check without the DOM's types, and tsx adds nothing to a string, so the page
 * runs it as written.
 */
const onPage = (part: Locator, source: string) => part.evaluate(new Function("el", `return (${source})(el);`) as (el: unknown) => string[]);

/** Fails when the page cuts a text in `part`, naming each element it cuts. */
async function whole(part: Locator, what: string): Promise<void> {
  await part.page().evaluate("document.fonts.ready.then(() => true)");
  assert.deepEqual(await onPage(part, CUT_OF), [], `The page cuts text in ${what}.`);
}

/**
 * Each word of an element's text that the page breaks across two lines or more. A word's range has
 * a rect on each line it sits on.
 */
const BROKEN_WORDS = String.raw`(el) => {
  const broken = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const word of node.textContent.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
      if (lines.size > 1) broken.push(word[0]);
    }
  }
  return broken;
}`;

/**
 * Each part of a row, its title, its right side, the box of the lines under them and each of those
 * lines, whose box reaches past the row's left or right edge, with the two edges. The box of the
 * lines spans the row, so each line is measured too. A part pushed out of its row can keep its text
 * whole in its own box and still leave the screen, or be hidden by a box around it.
 */
const OUT_OF_ROW = String.raw`(row) => {
  const edge = row.getBoundingClientRect();
  return [...row.querySelectorAll(":scope > .t, :scope > .r, :scope > .s, :scope > .s > span")].flatMap((part) => {
    const box = part.getBoundingClientRect();
    if (box.left >= edge.left && box.right <= edge.right) return [];
    return [part.className + " " + JSON.stringify(part.textContent.replace(/\s+/g, " ").trim()) + ": from " + box.left + " to " + box.right + " in a row from " + edge.left + " to " + edge.right];
  });
}`;

/** Fails when a part of a row of Next reaches past its row, naming each. */
async function insideRows(next: Locator): Promise<void> {
  const rows = next.getByRole("link");
  for (let index = 0; index < (await rows.count()); index += 1) {
    const row = rows.nth(index);
    assert.deepEqual(await onPage(row, OUT_OF_ROW), [], `A part of Next's row ${squeeze(await row.textContent())} reaches past the row.`);
  }
}

/** Fails when the document is wider than the window. */
async function fits(page: Page): Promise<void> {
  await page.evaluate("document.fonts.ready.then(() => true)");
  const [wide, window] = (await page.evaluate("[document.documentElement.scrollWidth, window.innerWidth]")) as [number, number];
  assert.ok(wide <= window, `The document at ${page.url()} is ${wide} wide in a window of ${window}.`);
}

const fixture = await scheduleFixture({ after });
const url = await fixture.world.serve([], fixture.here);
const at = paths(fixture);

/** What each page of the sweep shows once it has its data. */
const PAGES: Array<{ name: string; path: string; check(page: Page, size: Size, now: number): Promise<void> }> = [
  {
    name: "Home",
    path: at.home,
    async check(page, _size, now) {
      const next = section(page, /^Next\b/);
      await next.waitFor({ state: "visible" });
      assert.equal(squeeze(await next.getByRole("heading", { level: 2 }).textContent()), "Next 2");
      const rows = next.getByRole("link");
      assert.equal(await rows.count(), 2, "Next has a row for triager and one for nightly.");
      assert.deepEqual(await partsOf(rows.nth(0)), ["triager", `billing-api, next at ${shown(nextFire(now), now)}`, "Last run done"]);
      assert.deepEqual(await partsOf(rows.nth(1)), ["nightly", "web, held", NIGHTLY_HELD]);
      assert.equal(await rows.nth(0).getAttribute("href"), at.triager);
      assert.equal(await rows.nth(1).getAttribute("href"), at.nightly);
      await next.getByText(SERVICE_LINE, { exact: true }).waitFor({ state: "visible" });
      await whole(next, "Home's Next");
      await insideRows(next);
    },
  },
  {
    name: "triager's page",
    path: at.triager,
    async check(page, size, now) {
      await details(page, size);
      const sched = section(page, /^Schedule$/);
      await sched.waitFor({ state: "visible" });
      assert.deepEqual(await factsOf(sched), [`Runs: ${CRON}`, "Inputs: label feature", "Hands-off: yes"]);
      const row = sched.locator(".sched");
      assert.equal(await row.count(), 1, "triager has one row, billing-api's.");
      assert.deepEqual(await partsOf(row), ["billing-api", `on, next at ${shown(nextFire(now), now)}`]);
      await row.getByRole("button", { name: "Turn off" }).waitFor({ state: "visible" });
      assert.equal(await row.getByRole("button", { name: /^Turn on/ }).count(), 0, "An on row has no Turn on.");
      await whole(sched, "triager's Schedule");
    },
  },
  {
    name: "nightly's page",
    path: at.nightly,
    async check(page, size) {
      await details(page, size);
      const sched = section(page, /^Schedule$/);
      await sched.waitFor({ state: "visible" });
      const row = sched.locator(".sched");
      await row.getByRole("button", { name: "Turn on again" }).waitFor({ state: "visible" });
      await row.getByRole("button", { name: "Turn off" }).waitFor({ state: "visible" });
      assert.deepEqual(await partsOf(row), ["web", "held", NIGHTLY_HELD]);
      await whole(sched, "nightly's Schedule");
    },
  },
  {
    name: "the run triager's schedule started",
    path: at.run,
    async check(page, _size, now) {
      const mark = page.locator("#main").getByText("Started by the schedule of");
      await mark.waitFor({ state: "visible" });
      assert.equal(squeeze(await mark.textContent()), `Started by the schedule of triager at ${shown(fixture.minute, now)}`);
      assert.equal(await mark.getByRole("link", { name: "triager" }).getAttribute("href"), at.triager);
      await whole(mark, "the run's mark");
    },
  },
];

for (const size of SIZES) {
  for (const theme of THEMES) {
    test(`the schedules show at ${size} in ${theme}`, async (t) => {
      for (const each of PAGES) {
        await t.test(each.name, async () => {
          const now = Date.now();
          const story = await open(new URL(each.path, url).href, size, theme, optionsAt(now));
          await closing(story, async () => {
            await each.check(story.page, size, now);
            await axe(story.page);
            if (size === "phone") await fits(story.page);
          });
        });
      }
    });
  }
}

/**
 * Project folders whose names are longer than half the phone: words between hyphens, 53 characters
 * between hyphens, and 53 characters with no place to break.
 */
const LONG_PROJECTS = ["payments-reconciliation-service", "a-very-long-project-folder-name-without-spaces-at-all", "paymentsreconciliationserviceforthebillingteamaccount"];
/** A workflow name of 55 characters with no place to break, which sous serve's name check allows. */
const LONG_WORKFLOW = "nightly_billing_reconciliation_report_for_payments_team";

for (const theme of THEMES) {
  test(`a Next row keeps its title whole beside a long project name, and long names stay in their rows, at 375 and 320 in ${theme}`, async (t) => {
    const own = await scheduleFixture(t);
    const home = homePaths(own.world.home);
    for (const name of LONG_PROJECTS) {
      const project = join(own.user, "code", name);
      mkdirSync(project, { recursive: true });
      git(project, "init", "--quiet");
      projectFlow(project, "triager", flow(...block(CRON)));
      turn(home, "on", "triager", project);
    }
    projectFlow(own.projects["billing-api"], LONG_WORKFLOW, flow(...block(CRON)));
    turn(home, "on", LONG_WORKFLOW, own.projects["billing-api"]);
    const ownUrl = await own.world.serve([], own.here);
    const now = Date.now();
    const story = await open(new URL("/", ownUrl).href, "phone", theme, optionsAt(now));
    const { page } = story;
    await closing(story, async () => {
      const next = section(page, /^Next\b/);
      await next.waitFor({ state: "visible" });
      await page.evaluate("document.fonts.ready.then(() => true)");
      const long = next.getByRole("link").filter({ has: page.locator(":scope > .t", { hasText: LONG_WORKFLOW }) });
      await long.waitFor({ state: "visible" });
      assert.deepEqual((await partsOf(long)).slice(0, 2), [LONG_WORKFLOW, `billing-api, next at ${shown(nextFire(now), now)}`]);
      for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: 812 });
        for (const name of LONG_PROJECTS) {
          const row = next.getByRole("link").filter({ has: page.locator(":scope > .r", { hasText: name }) });
          await row.waitFor({ state: "visible" });
          assert.deepEqual((await partsOf(row)).slice(0, 2), ["triager", `${name}, next at ${shown(nextFire(now), now)}`]);
          assert.deepEqual(await onPage(row.locator(":scope > .t"), BROKEN_WORDS), [], `At ${width}, Next breaks the title triager inside a word beside ${name}.`);
          await whole(row, `Next's row of triager in ${name} at ${width}`);
        }
        await whole(long, `Next's row of ${LONG_WORKFLOW} at ${width}`);
        await insideRows(next);
        await axe(page);
        await fits(page);
      }
    });
  });
}

for (const theme of THEMES) {
  test(`Turn on makes the row on and Home lists it, and a refusal's toast passes axe, at 1440 in ${theme}`, async (t) => {
    const own = await scheduleFixture(t);
    const ownUrl = await own.world.serve([], own.here);
    const ownAt = paths(own);
    const billing = own.projects["billing-api"];
    const now = Date.now();
    const story = await open(new URL(ownAt.sweeper, ownUrl).href, "desktop", theme, optionsAt(now));
    const { page } = story;
    await closing(story, async () => {

      // sweeper has no entry: billing-api's row is off, with Turn on. Turn on makes it on.
      const row = section(page, /^Schedule$/).locator(".sched");
      await row.getByRole("button", { name: "Turn on" }).waitFor({ state: "visible" });
      assert.deepEqual(await partsOf(row), ["billing-api", "off"]);
      await axe(page);
      await row.getByRole("button", { name: "Turn on" }).click();
      await row.getByRole("button", { name: "Turn off" }).waitFor({ state: "visible" });
      assert.deepEqual(await partsOf(row), ["billing-api", `on, next at ${shown(nextFire(now), now)}`]);
      const listed: string[] = [];
      schedule(homePaths(own.world.home), [], true, billing, (text) => listed.push(text));
      const rows = (JSON.parse(listed.join("\n")) as { schedules: Array<{ project: string; workflow: string; state: string }> }).schedules;
      assert.equal(rows.find((r) => r.project === billing && r.workflow === "sweeper")?.state, "on", "sous schedule lists sweeper on in billing-api.");
      await axe(page);

      // Home lists sweeper in Next.
      await page.goto(new URL(ownAt.home, ownUrl).href);
      const next = section(page, /^Next\b/);
      const sweeper = next.getByRole("link", { name: /^sweeper\b/ });
      await sweeper.waitFor({ state: "visible" });
      assert.deepEqual(await partsOf(sweeper), ["sweeper", `billing-api, next at ${shown(nextFire(now), now)}`]);
      assert.equal(await sweeper.getAttribute("href"), ownAt.sweeper);
      assert.equal(squeeze(await next.getByRole("heading", { level: 2 }).textContent()), "Next 3");
      await axe(page);

      // nightly's file loses its block while its page shows Turn on again, so sous serve refuses it.
      await page.goto(new URL(ownAt.nightly, ownUrl).href);
      const again = section(page, /^Schedule$/).getByRole("button", { name: "Turn on again" });
      await again.waitFor({ state: "visible" });
      projectFlow(own.projects.web, "nightly", flow());
      const logged: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") logged.push(`${message.location().url} ${message.text()}`);
      });
      await again.click();
      const toast = page.locator(".toast", { hasText: REFUSAL });
      await toast.waitFor({ state: "visible" });
      await axe(page);
      assert.ok(await toast.isVisible(), "The refusal's toast is still open after axe.");

      // sous serve answers the refusal with 409, and Chromium logs each answer that is not ok as a
      // console error. That one line, of the post to /schedules, is the refusal itself, so the story
      // takes it out of the page's problems. Any other problem still fails the story.
      assert.deepEqual(logged, [`${new URL("/schedules", ownUrl).href} ${REFUSED_POST}`]);
      story.problems.splice(story.problems.indexOf(`console error: ${REFUSED_POST}`), 1);
    });
  });
}
