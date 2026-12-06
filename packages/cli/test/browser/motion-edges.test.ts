// Motion at its edges, on the fixture home in the light theme. settled() returns only once a dialog
// that just opened has come to rest, with or without reduced motion. A project group of the
// sidebar folds shut and opens again over its height, its waiting runs with it. A message written
// while the person was on another run shows still when they come back, as it was there when the
// page opened. At 375 the Discard dialog stays inside the window while it opens and at rest. The
// search palette keeps its height while it is open, as the lists it shows come after it opened. As
// the sidebar hides and shows, a page's title moves with it, smoothly. No page has a console error,
// a page error or a CSP violation.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { appendMessage } from "../../src/store.js";
import { closeBrowser, open, settled } from "../helpers/browser.js";
import { fixtureHome } from "../helpers/fixture-home.js";
import { runOf, world } from "../helpers/world.js";

after(closeBrowser);

/** The alert dialog's opacity, its transform, and the animations that end and still run on it or its backdrop. */
const DIALOG_NOW = `(() => {
  const popup = document.querySelector('[role="alertdialog"]');
  if (!popup) return null;
  const style = getComputedStyle(popup);
  const running = document.getAnimations().filter((each) => each.playState === "running" && each.effect?.getComputedTiming().iterations !== Infinity).length;
  return { opacity: style.opacity, transform: style.transform, running };
})()`;

/** What DIALOG_NOW reads. */
interface DialogNow {
  opacity: string;
  transform: string;
  running: number;
}

for (const reducedMotion of [false, true]) {
  test(`settled waits for the Discard dialog that just opened to rest${reducedMotion ? ", with reduced motion" : ""}`, async (t) => {
    const fixture = fixtureHome(t);
    const url = await fixture.world.serve([], fixture.here);
    const story = await open(new URL("/runs/r-9d4c", url).href, "desktop", "light", { reducedMotion });
    const { page } = story;
    const dialog = page.getByRole("alertdialog");
    // Three opens, as a race shows on some of them only.
    for (let round = 0; round < 3; round += 1) {
      await page.locator("#main").getByRole("button", { name: "Discard", exact: true }).click();
      await dialog.getByRole("heading", { name: "Discard this run?" }).waitFor({ state: "visible" });
      await settled(page);
      const now = (await page.evaluate(DIALOG_NOW)) as DialogNow | null;
      assert.ok(now, "The Discard dialog is open.");
      assert.deepEqual(
        { opacity: now.opacity, still: now.transform === "none" || now.transform === "matrix(1, 0, 0, 1, 0, 0)", running: now.running },
        { opacity: "1", still: true, running: 0 },
        `Open ${round + 1}: settled returned while the dialog was at ${JSON.stringify(now)}.`,
      );
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    }
    await story.close();
  });
}

/**
 * Records in window.__fold, on each frame from now for `ms`, the height of the .fold of the group
 * marked data-probe, 0 while it has none, and how many runs show outside it. A string, as this
 * package's TypeScript has no DOM types.
 */
const WATCH_FOLD = (ms: number) => `(() => {
  window.__fold = [];
  const start = performance.now();
  const take = () => {
    const group = document.querySelector("[data-probe]");
    const fold = group?.querySelector(".fold");
    const outside = group ? [...group.querySelectorAll(":scope > .nav-item")].filter((each) => each.getBoundingClientRect().height > 0).length : 0;
    window.__fold.push({ height: fold ? Math.round(fold.getBoundingClientRect().height) : 0, outside });
    if (performance.now() - start < ${ms}) requestAnimationFrame(take);
  };
  requestAnimationFrame(take);
})()`;

/** One frame of WATCH_FOLD. */
interface FoldFrame {
  height: number;
  outside: number;
}

test("a project group folds shut and opens again over its height, and its waiting runs fold with it", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve([], fixture.here);
  const story = await open(url, "desktop", "light");
  const { page } = story;
  await page.locator("#main").getByRole("heading", { level: 1, name: "Home" }).waitFor({ state: "visible" });
  // The first project with a waiting run, as its head's dot says, and another run, all in its fold.
  const marked = (await page.evaluate(`(() => {
    const group = [...document.querySelectorAll("#side .group")].find((each) => each.querySelector(".group-h.proj .pdot") && each.querySelectorAll(".fold .nav-item").length > 1);
    if (!group) return false;
    group.setAttribute("data-probe", "");
    return true;
  })()`)) as boolean;
  assert.ok(marked, "The sidebar has a project with a waiting run and other runs.");
  await settled(page);
  const full = (await page.evaluate(`Math.round(document.querySelector("[data-probe] .fold").getBoundingClientRect().height)`)) as number;
  const outside = (await page.evaluate(`document.querySelectorAll("[data-probe] > .nav-item").length`)) as number;
  assert.equal(outside, 0, "No run of the group is outside its fold.");
  assert.ok(full > 0, `The open fold is ${full} px high.`);

  for (const [what, from, to] of [["folds shut", full, 0], ["opens again", 0, full]] as const) {
    await page.evaluate(WATCH_FOLD(450));
    await page.locator("[data-probe] .group-h.proj").click();
    await page.waitForTimeout(600);
    await settled(page);
    const frames = (await page.evaluate("window.__fold")) as FoldFrame[];
    const between = frames.filter((frame) => frame.height > 0 && frame.height < full).map((frame) => frame.height);
    assert.ok(between.length >= 3, `The group ${what} in ${between.length} frames between 0 and ${full} px: ${JSON.stringify(frames.map((frame) => frame.height))}.`);
    assert.equal(frames.at(-1)?.height, to, `The group ${what} to ${frames.at(-1)?.height} px, from ${from}.`);
    assert.deepEqual([...new Set(frames.map((frame) => frame.outside))], [0], `A run showed outside the fold as the group ${what}.`);
  }
  await story.close();
});

/**
 * Counts in window.__stale each time main shows `title`'s run page while its pane lacks `text`, and
 * in window.__arrived each time an entry with `text` is marked arrived. A string, as this package's
 * TypeScript has no DOM types.
 */
const WATCH_BACK = (title: string, text: string) => `(() => {
  window.__stale = 0;
  window.__arrived = 0;
  const check = () => {
    const heading = document.querySelector("#main h1");
    const pane = document.querySelector("#pane .msgs");
    if (heading?.textContent?.trim() === ${JSON.stringify(title)} && pane && !pane.textContent.includes(${JSON.stringify(text)})) window.__stale += 1;
    if ([...document.querySelectorAll("#pane .msgs .arrived")].some((each) => each.textContent.includes(${JSON.stringify(text)}))) window.__arrived += 1;
  };
  new MutationObserver(check).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class"] });
})()`;

/** What the person saw on coming back to r-3f9a, after a message was written there while they were on r-7k2m. */
interface Back {
  stale: number;
  arrived: number;
}

/**
 * Opens r-3f9a, goes to r-7k2m, writes a message on r-3f9a, waits 2.5 seconds, and goes back. With
 * `slow`, r-3f9a's reads take 1.5 seconds from the moment the person left it, longer than a loader
 * waits.
 */
async function comeBack(t: { after(fn: () => void): void }, slow: boolean): Promise<Back> {
  const fixture = fixtureHome(t);
  const w = fixture.world;
  const url = await w.serve([], fixture.here);
  const story = await open(new URL("/runs/r-3f9a", url).href, "desktop", "light");
  const { page } = story;
  const pane = page.locator("#pane");
  await pane.locator(".msgs .msg").first().waitFor({ state: "visible" });
  const title = ((await page.locator("#main h1").textContent()) ?? "").trim();
  await page.locator('#side a.nav-item[href="/runs/r-7k2m"]').click();
  await page.waitForURL(/\/runs\/r-7k2m$/);
  await page.locator("#main h1", { hasNotText: title }).waitFor({ state: "visible" });
  if (slow) {
    await page.route(/\/api\/runs\/r-3f9a$/, async (route) => {
      await new Promise((done) => setTimeout(done, 1_500));
      await route.continue();
    });
  }

  const WRITTEN = "The retry test now covers a webhook that times out twice.";
  appendMessage(runOf(w, "r-3f9a"), "implementer", "reviewer", WRITTEN);
  await page.waitForTimeout(2_500);
  await page.evaluate(WATCH_BACK(title, WRITTEN));
  await page.locator('#side a.nav-item[href="/runs/r-3f9a"]').click();
  await pane.locator(".msg", { hasText: WRITTEN }).waitFor({ state: "visible" });
  await page.waitForTimeout(500);
  await settled(page);
  const back = (await page.evaluate("({ stale: window.__stale, arrived: window.__arrived })")) as Back;
  await story.close();
  return back;
}

test("a message written while the person was on another run shows still when they come back", async (t) => {
  const back = await comeBack(t, false);
  assert.equal(back.stale, 0, "The run page showed its thread from before the message was written.");
  assert.equal(back.arrived, 0, "The message written while the person was away faded in as if it just arrived.");
});

test("on a slow read, a message written while the person was away shows still when it comes", async (t) => {
  const back = await comeBack(t, true);
  // The loader waits one second, so the page may show what it held. What the read adds then was
  // there before the page opened.
  assert.equal(back.arrived, 0, "The message written while the person was away faded in as if it just arrived.");
});

/** Records in window.__boxes the alert dialog's box on each frame from now for `ms`. A string, as this package's TypeScript has no DOM types. */
const WATCH_BOX = (ms: number) => `(() => {
  window.__boxes = [];
  const start = performance.now();
  const take = () => {
    const popup = document.querySelector('[role="alertdialog"]');
    if (popup) {
      const box = popup.getBoundingClientRect();
      window.__boxes.push({ left: box.left, right: box.right, top: box.top, bottom: box.bottom });
    }
    if (performance.now() - start < ${ms}) requestAnimationFrame(take);
  };
  requestAnimationFrame(take);
})()`;

/** One frame of WATCH_BOX. */
interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

test("at 375 the Discard dialog stays inside the window as it opens and at rest", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve([], fixture.here);
  const story = await open(new URL("/runs/r-9d4c", url).href, "phone", "light");
  const { page } = story;
  const discard = page.locator("#main").getByRole("button", { name: "Discard", exact: true });
  await discard.waitFor({ state: "visible" });
  await settled(page);
  await page.evaluate(WATCH_BOX(450));
  await discard.click();
  await page.getByRole("alertdialog").getByRole("heading", { name: "Discard this run?" }).waitFor({ state: "visible" });
  await page.waitForTimeout(600);
  await settled(page);
  const boxes = (await page.evaluate("window.__boxes")) as Box[];
  const rest = (await page.evaluate(`(() => { const box = document.querySelector('[role="alertdialog"]').getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom }; })()`)) as Box;
  assert.ok(boxes.length >= 3, `The dialog was seen in ${boxes.length} frames.`);
  const outside = (box: Box) => box.left < -0.5 || box.right > 375.5 || box.top < -0.5 || box.bottom > 812.5;
  assert.deepEqual(boxes.filter(outside), [], "The dialog left the window as it opened.");
  assert.ok(!outside(rest), `The dialog rests at ${JSON.stringify(rest)}, outside the 375x812 window.`);
  await story.close();
});

/** Records in window.__heights the search palette's height on each frame from now for `ms`, once it is in the page. A string, as this package's TypeScript has no DOM types. */
const WATCH_HEIGHT = (ms: number) => `(() => {
  window.__heights = [];
  const start = performance.now();
  const take = () => {
    const popup = document.querySelector('[role="dialog"][aria-label="Search"]');
    if (popup) window.__heights.push(Math.round(popup.getBoundingClientRect().height));
    if (performance.now() - start < ${ms}) requestAnimationFrame(take);
  };
  requestAnimationFrame(take);
})()`;

// On the fixture home the lists fill the palette. On a home with nothing in it they come empty, so
// the list has no row once they are in.
for (const kind of ["fixture", "empty"] as const) {
  test(`the search palette keeps its height while it is open, as slow lists come in, on ${kind === "fixture" ? "the fixture home" : "an empty home"}`, async (t) => {
    let url: string;
    if (kind === "fixture") {
      const fixture = fixtureHome(t);
      url = await fixture.world.serve([], fixture.here);
    } else url = await world(t).serve();
    const story = await open(url, "desktop", "light");
    const { page } = story;
    // Each Build list takes 1.5 seconds, so the palette opens before any has come.
    await page.route(/\/api\/(workflows|agents|skills|mcp)$/, async (route) => {
      await new Promise((done) => setTimeout(done, 1_500));
      await route.continue();
    });
    await page.reload({ waitUntil: "load" });
    await page.locator("#main").getByRole("heading", { level: 1, name: "Home" }).waitFor({ state: "visible" });
    const mcp = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/mcp");
    await page.evaluate(WATCH_HEIGHT(2_500));
    await page.keyboard.press("ControlOrMeta+K");
    const palette = page.getByRole("dialog", { name: "Search" });
    await mcp;
    if (kind === "fixture") await palette.getByRole("group", { name: "MCP servers" }).waitFor({ state: "visible" });
    await page.waitForTimeout(2_600);
    const heights = (await page.evaluate("window.__heights")) as number[];
    assert.ok(heights.length >= 20, `The palette was seen in ${heights.length} frames.`);
    const changed = heights.filter((height, at) => at > 0 && height !== (heights[at - 1] as number));
    assert.deepEqual(changed, [], `The palette changed height as its lists came: ${JSON.stringify(heights)}.`);
    await page.keyboard.press("Escape");
    await palette.waitFor({ state: "detached" });
    await story.close();
  });
}

/**
 * Records in window.__titles, on each frame for `ms`, the sidebar's column of #app's grid and the
 * left edge of the main area's title. A string, as this package's TypeScript has no DOM types.
 */
const WATCH_TITLE = (ms: number) => `(() => {
  window.__titles = [];
  const app = document.querySelector("#app");
  const until = performance.now() + ${ms};
  const take = () => {
    const title = document.querySelector("#main h1");
    window.__titles.push({ column: parseFloat(getComputedStyle(app).gridTemplateColumns), left: title.getBoundingClientRect().left });
    if (performance.now() < until) requestAnimationFrame(take);
  };
  requestAnimationFrame(take);
})()`;

/** One record of WATCH_TITLE. */
interface TitleFrame {
  column: number;
  left: number;
}

// The pages' tops make room for the Show button as the sidebar hides. Home's room is .page's padding,
// a run page's is .run-top's. On each frame the title moves by no more than 1 px plus the column's
// own step, and never against the slide: left as the sidebar hides, right as it shows.
for (const [path, title] of [
  ["/", "Home"],
  ["/runs/r-3f9a", "a run page"],
] as const) {
  test(`on ${title} the title moves with the sidebar as it hides and shows, with no jump`, async (t) => {
    const fixture = fixtureHome(t);
    const url = await fixture.world.serve([], fixture.here);
    const story = await open(new URL(path, url).href, "desktop", "light");
    const { page } = story;
    await page.locator("#main h1").first().waitFor({ state: "visible" });
    await settled(page);
    for (const [button, way] of [
      ["Hide the sidebar", -1],
      ["Show the sidebar", 1],
    ] as const) {
      await page.evaluate(WATCH_TITLE(500));
      await page.getByRole("button", { name: button }).click();
      await page.waitForTimeout(600);
      await settled(page);
      const frames = (await page.evaluate("window.__titles")) as TitleFrame[];
      const seen = `as "${button}" ran: ${JSON.stringify(frames.map((frame) => [frame.column, frame.left]))}`;
      const full = Math.max(...frames.map((frame) => frame.column));
      assert.ok(frames.filter((frame) => frame.column > 0 && frame.column < full).length >= 3, `The sidebar did not slide ${seen}`);
      const steps = frames.slice(1).map((frame, at) => ({ title: frame.left - (frames[at] as TitleFrame).left, column: frame.column - (frames[at] as TitleFrame).column }));
      assert.deepEqual(steps.filter((step) => Math.abs(step.title) > Math.abs(step.column) + 1), [], `The title jumped ${seen}`);
      assert.deepEqual(steps.filter((step) => step.title * way < -0.5), [], `The title moved against the slide ${seen}`);
      const moved = ((frames.at(-1) as TitleFrame).left - (frames[0] as TitleFrame).left) * way;
      assert.ok(moved > 100, `The title moved ${moved} px with the sidebar ${seen}`);
    }
    await story.close();
  });
}
