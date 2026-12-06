// The page's motion, on the fixture home at 1440x900 in the light theme. The member card and its
// Join menu grow from where they open and come to rest at full size and full opacity, on the
// token curve, in 300 ms or less. With reduced motion they only fade. Nothing moves when a page
// loads, and a message that arrives while the run page is open fades in, where one that was there
// when the page opened does not. A hover on a Build link reads that link's page before the click,
// and a click from one Build page to the next always shows a page in main. No page has a console
// error, a page error or a CSP violation.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { appendMessage } from "../../src/store.js";
import { closeBrowser, open, settled } from "../helpers/browser.js";
import { fixtureHome } from "../helpers/fixture-home.js";
import { runOf } from "../helpers/world.js";

after(closeBrowser);

/** The --ease-out token, as a computed style writes it. */
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

/**
 * Records each transition that starts on the page in window.__runs: the element's role, id, class
 * and first words, and the property. It records once, however often it runs. A string, as this
 * package's TypeScript has no DOM types.
 */
const RECORD = `(() => {
  if (window.__runs) return;
  window.__runs = [];
  document.addEventListener("transitionrun", (event) => {
    const el = event.target;
    window.__runs.push({
      role: el.getAttribute?.("role") ?? "",
      id: el.id ?? "",
      cls: String(el.className?.baseVal ?? el.className ?? ""),
      inThread: Boolean(el.closest?.("#pane .msgs")),
      text: (el.textContent ?? "").slice(0, 200),
      property: event.propertyName,
    });
  }, true);
})()`;

/** One transition that started, as RECORD keeps it. */
interface Run {
  role: string;
  id: string;
  cls: string;
  inThread: boolean;
  text: string;
  property: string;
}

/** The transitions that started since the last call, and forgets them. */
const runs = async (page: Page) => (await page.evaluate("window.__runs.splice(0)")) as Run[];

/** Whether a transition moves or fades, as opposed to a color change. */
const moves = (run: Run) => run.property === "transform" || run.property === "opacity";

/** Whether a transition moves, fades or changes a size, such as a fold's height or the sidebar's column. */
const shifts = (run: Run) => moves(run) || run.property === "height" || run.property === "grid-template-columns";

/**
 * How an element of `selector` rests: its transform, its opacity, its curves, its longest duration
 * in ms, and whether it grows from --transform-origin. Base UI writes --transform-origin in
 * percents and calc(), such as "100% calc(100% + 6px)", so a hidden element of the same size beside
 * it, with that origin, turns it into pixels to compare. When no positioner wrote --transform-origin
 * on the element or an ancestor, `asked` is "none".
 */
const restOf = (selector: string) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return null;
  const style = getComputedStyle(el);
  const ms = (value) => value.split(",").map((each) => parseFloat(each) * (each.trim().endsWith("ms") ? 1 : 1000));
  const numbers = (value) => value.trim().split(/\\s+/).slice(0, 2).map((each) => Math.round(parseFloat(each)));
  // tokens.css gives every element a --transform-origin of 50% 50%, so only one that a positioner
  // wrote on the element or an ancestor's style counts.
  let placed = el;
  while (placed && !placed.style?.getPropertyValue("--transform-origin").trim()) placed = placed.parentElement;
  const asked = () => {
    if (!placed) return "none";
    const probe = document.createElement("div");
    probe.style.position = "absolute";
    probe.style.visibility = "hidden";
    probe.style.width = el.offsetWidth + "px";
    probe.style.height = el.offsetHeight + "px";
    probe.style.transformOrigin = "var(--transform-origin)";
    el.after(probe);
    const origin = numbers(getComputedStyle(probe).transformOrigin).join(" ");
    probe.remove();
    return origin;
  };
  return {
    transform: style.transform,
    opacity: style.opacity,
    curves: style.transitionTimingFunction,
    longest: Math.max(...ms(style.transitionDuration)),
    origin: numbers(style.transformOrigin).join(" "),
    asked: asked(),
  };
})()`;

/** How a popup rests, as restOf reads it. */
interface Rest {
  transform: string;
  opacity: string;
  curves: string;
  longest: number;
  origin: string;
  asked: string;
}

/** Fails unless the element of `selector` rests at full size and opacity, on the token curve, in 300 ms or less, grown from --transform-origin. */
async function atRest(page: Page, selector: string, what: string): Promise<void> {
  await settled(page);
  const rest = (await page.evaluate(restOf(selector))) as Rest | null;
  assert.ok(rest, `The page has ${what}.`);
  assert.ok(rest.transform === "none" || rest.transform === "matrix(1, 0, 0, 1, 0, 0)", `${what} rests with the transform ${rest.transform}.`);
  assert.equal(rest.opacity, "1", `${what} rests at opacity ${rest.opacity}.`);
  assert.ok(rest.curves.includes(EASE_OUT), `${what} moves on ${rest.curves}, not on --ease-out.`);
  assert.ok(rest.longest > 0 && rest.longest <= 300, `${what} takes ${rest.longest} ms.`);
  assert.equal(rest.origin, rest.asked, `${what} grows from ${rest.origin}, not from --transform-origin ${rest.asked}.`);
}

/** Opens r-7k2m's reviewer card and its Join menu, and returns what moved as each opened. */
async function openCardAndMenu(page: Page): Promise<{ card: Run[]; menu: Run[] }> {
  const node = page.locator('#canvas .node[data-member="reviewer"]');
  await node.waitFor({ state: "visible" });
  await settled(page);
  await page.evaluate(RECORD);
  await runs(page);
  await node.click();
  await page.getByRole("dialog").getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
  await atRest(page, '[role="dialog"]', "The member card");
  const card = (await runs(page)).filter((run) => run.role === "dialog");
  await page.getByRole("dialog").getByRole("button", { name: "Open with" }).click();
  await page.locator("#join-menu").waitFor({ state: "visible" });
  await atRest(page, "#join-menu", "The Join menu");
  const menu = (await runs(page)).filter((run) => run.id === "join-menu");
  return { card, menu };
}

test("the member card and the Join menu grow and fade in, and come to rest on the token curve", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve([], fixture.here);
  const story = await open(new URL("/runs/r-7k2m", url).href, "desktop", "light");
  const { card, menu } = await openCardAndMenu(story.page);
  for (const [what, moved] of [["The member card", card], ["The Join menu", menu]] as const) {
    assert.deepEqual([...new Set(moved.filter(moves).map((run) => run.property))].sort(), ["opacity", "transform"], `${what} grows and fades in.`);
  }
  await story.close();
});

test("with reduced motion the member card and the Join menu only fade", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve([], fixture.here);
  const story = await open(new URL("/runs/r-7k2m", url).href, "desktop", "light", { reducedMotion: true });
  const { card, menu } = await openCardAndMenu(story.page);
  for (const [what, moved] of [["The member card", card], ["The Join menu", menu]] as const) {
    assert.deepEqual([...new Set(moved.filter(moves).map((run) => run.property))], ["opacity"], `${what} only fades.`);
  }
  await story.close();
});

test("nothing moves as the run page loads, and a message that arrives after fades in", async (t) => {
  const fixture = fixtureHome(t);
  const w = fixture.world;
  const url = await w.serve([], fixture.here);
  const story = await open(new URL("/runs/r-3f9a", url).href, "desktop", "light");
  const { page } = story;
  await page.context().addInitScript(RECORD);
  await page.reload({ waitUntil: "load" });
  const pane = page.locator("#pane");
  await pane.locator(".msgs .msg").first().waitFor({ state: "visible" });
  // Three polls of the run, so a late part of the page has drawn.
  await page.waitForTimeout(3_000);
  await settled(page);
  assert.deepEqual((await runs(page)).filter(shifts), [], "Something moved or changed size as the page loaded.");

  const ARRIVED = "The retry test now covers a webhook that times out twice.";
  appendMessage(runOf(w, "r-3f9a"), "implementer", "reviewer", ARRIVED);
  await pane.locator(".msg", { hasText: ARRIVED }).waitFor({ state: "visible" });
  await settled(page);
  const moved = (await runs(page)).filter(moves);
  assert.ok(
    moved.some((run) => run.inThread && run.property === "opacity" && run.text.includes(ARRIVED)),
    `The new message did not fade in. What moved: ${JSON.stringify(moved)}`,
  );
  assert.deepEqual(
    moved.filter((run) => run.inThread && !run.text.includes(ARRIVED)),
    [],
    "A message that was there already moved.",
  );
  await story.close();
});

/** Counts each time main shows no page in window.__empty, from now on. A string, as this package's TypeScript has no DOM types. */
const WATCH_MAIN = `(() => {
  window.__empty = [];
  const check = () => {
    const main = document.querySelector("#main");
    if (!main || !main.textContent.trim()) window.__empty.push(location.pathname);
  };
  new MutationObserver(check).observe(document.body, { childList: true, subtree: true, characterData: true });
})()`;

test("a hover on a Build link reads its page first, and a click between Build pages always shows a page", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve([], fixture.here);
  const story = await open(new URL("/agents/reviewer?project=~", url).href, "desktop", "light");
  const { page } = story;
  await page.locator("#main").getByRole("heading", { level: 1, name: "reviewer" }).waitFor({ state: "visible" });
  const asked: string[] = [];
  page.on("request", (request) => void asked.push(new URL(request.url()).pathname));

  // A hover on a skill of the sidebar reads that skill before any click.
  const skill = page.locator('#side a.nav-item[href^="/skills/"]').first();
  await skill.waitFor({ state: "visible" });
  const name = decodeURIComponent(new URL((await skill.getAttribute("href")) ?? "", url).pathname.split("/")[2] ?? "");
  await skill.hover();
  const wanted = `/api/skills/${encodeURIComponent(name)}`;
  for (let wait = 0; wait < 30 && !asked.includes(wanted); wait += 1) await page.waitForTimeout(100);
  assert.ok(asked.includes(wanted), `A hover on ${name} asked for ${JSON.stringify(asked)}, not ${wanted}.`);

  // Clicks from one agent of the sidebar to the next always leave a page in main.
  await page.evaluate(WATCH_MAIN);
  const agents = page.locator('#side a.nav-item[href^="/agents/"]');
  const count = await agents.count();
  assert.ok(count >= 3, `The sidebar lists ${count} agents.`);
  for (let at = 0; at < count; at += 1) {
    const link = agents.nth(at);
    if ((await link.getAttribute("href")) === "/agents/reviewer?project=~") continue;
    const agent = ((await link.locator(".t").textContent()) ?? "").trim();
    await link.click();
    await page.locator("#main").getByRole("heading", { level: 1, name: agent }).waitFor({ state: "visible" });
  }
  await skill.click();
  await page.locator("#main").getByRole("heading", { level: 1, name }).waitFor({ state: "visible" });
  assert.deepEqual(await page.evaluate("window.__empty"), [], "main showed no page while a Build page loaded.");
  await story.close();
});

/**
 * Watches the search palette from the moment it is in the page: on its insertion and on each of the
 * next 20 frames, records in window.__palette its rect, its opacity and its scrim's, and the
 * animations and transitions that run on either, each as its element and its property or name. A
 * loop that runs forever, such as a running run's spinner, is left out. From a press of Escape, counts in window.__closing the
 * frames until the palette leaves the page. A string, as this package's TypeScript has no DOM types.
 */
const WATCH_PALETTE = `(() => {
  window.__palette = [];
  window.__closing = undefined;
  const find = () => document.querySelector('[role="dialog"][aria-label="Search"]');
  const take = () => {
    const popup = find();
    const scrim = document.querySelector(".palette-scrim");
    if (!popup) return;
    const box = popup.getBoundingClientRect();
    const running = document.getAnimations().filter((each) => {
      const target = each.effect?.target;
      const loops = each.effect?.getComputedTiming().iterations === Infinity;
      return target && !loops && (popup.contains(target) || (scrim && scrim.contains(target)));
    }).map((each) => each.effect.target.tagName.toLowerCase() + "." + [...each.effect.target.classList].join(".") + " " + (each.transitionProperty ?? each.animationName));
    window.__palette.push({
      rect: [box.x, box.y, box.width, box.height].map((n) => Math.round(n)).join(" "),
      opacity: getComputedStyle(popup).opacity,
      scrim: scrim ? getComputedStyle(scrim).opacity : "none",
      running,
    });
  };
  const watch = new MutationObserver(() => {
    if (!find()) return;
    watch.disconnect();
    take();
    let frames = 0;
    const next = () => {
      take();
      frames += 1;
      if (frames < 20) requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  });
  watch.observe(document.body, { childList: true, subtree: true });
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !find()) return;
    let frames = 0;
    const count = () => {
      if (!find() || frames >= 60) window.__closing = frames;
      else {
        frames += 1;
        requestAnimationFrame(count);
      }
    };
    requestAnimationFrame(count);
  }, true);
})()`;

/** One record of WATCH_PALETTE. */
interface PaletteFrame {
  rect: string;
  opacity: string;
  scrim: string;
  running: string[];
}

/** The palette's lists, which the page reads before the palette first opens. */
const LISTS = ["/api/workflows", "/api/agents", "/api/skills", "/api/mcp"];

/** The path of each read the page has finished, from its resource timings. A string, as this package's TypeScript has no DOM types. */
const READ_PATHS = `performance.getEntriesByType("resource").filter((each) => each.responseEnd > 0).map((each) => new URL(each.name).pathname)`;

test("the search palette opens and closes with no motion, from its first open", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve([], fixture.here);
  const story = await open(url, "desktop", "light");
  const { page } = story;
  await page.locator("#main").getByRole("heading", { level: 1, name: "Home" }).waitFor({ state: "visible" });
  // Once the first page shows, the page reads the palette's lists while it is idle, with no open
  // of the palette. The open the story watches is the page's first.
  let missing = LISTS;
  for (let wait = 0; wait < 50 && missing.length > 0; wait += 1) {
    await page.waitForTimeout(100);
    const read = (await page.evaluate(READ_PATHS)) as string[];
    missing = LISTS.filter((path) => !read.includes(path));
  }
  assert.deepEqual(missing, [], "The page did not read the palette's lists before it first opened.");
  await settled(page);
  const palette = page.getByRole("dialog", { name: "Search" });
  await page.evaluate(WATCH_PALETTE);
  await page.keyboard.press("ControlOrMeta+K");
  await palette.waitFor({ state: "visible" });
  await page.waitForTimeout(500);
  const frames = (await page.evaluate("window.__palette")) as PaletteFrame[];
  assert.ok(frames.length >= 20, `The palette was seen in ${frames.length} frames.`);
  const first = frames[0] as PaletteFrame;
  assert.deepEqual(
    frames.filter((frame) => frame.rect !== first.rect || frame.opacity !== "1" || frame.scrim !== "1" || frame.running.length > 0),
    [],
    `The palette moved, faded or animated as it opened. Its first frame: ${JSON.stringify(first)}`,
  );

  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "detached" });
  for (let wait = 0; wait < 20 && (await page.evaluate("window.__closing")) === undefined; wait += 1) await page.waitForTimeout(50);
  const closing = (await page.evaluate("window.__closing")) as number | undefined;
  assert.ok(closing !== undefined && closing <= 3, `The palette took ${closing} frames to leave after Escape.`);
  await story.close();
});

/**
 * Records in window.__frames, on each frame for `ms`, the sidebar's column of #app's grid, the
 * sidebar's width and right edge, the main area's left edge and the sidebar's visibility. A string,
 * as this package's TypeScript has no DOM types.
 */
const FRAMES = (ms: number) => `(() => {
  window.__frames = [];
  const app = document.querySelector("#app");
  const side = document.querySelector("#side");
  const main = document.querySelector("#main");
  const until = performance.now() + ${ms};
  const take = () => {
    const box = side.getBoundingClientRect();
    window.__frames.push({
      column: parseFloat(getComputedStyle(app).gridTemplateColumns),
      width: box.width,
      right: box.right,
      main: main.getBoundingClientRect().left,
      visibility: getComputedStyle(side).visibility,
    });
    if (performance.now() < until) requestAnimationFrame(take);
  };
  requestAnimationFrame(take);
})()`;

/** One record of FRAMES. */
interface SideFrame {
  column: number;
  width: number;
  right: number;
  main: number;
  visibility: string;
}

/** The frames FRAMES recorded. */
const framesOf = async (page: Page) => (await page.evaluate("window.__frames")) as SideFrame[];

/**
 * The frames where the sidebar shows but its right edge is more than 1 px off its column, or off the
 * main area's left edge: a gap between the two, or an overlap.
 */
const astray = (frames: SideFrame[]) =>
  frames.filter((frame) => frame.visibility === "visible" && (Math.abs(frame.right - frame.column) > 1 || Math.abs(frame.right - frame.main) > 1));

/** How the page's #app moves its columns: its curves and its longest duration in ms. */
const APP_TIMING = `(() => {
  const style = getComputedStyle(document.querySelector("#app"));
  const ms = (value) => value.split(",").map((each) => parseFloat(each) * (each.trim().endsWith("ms") ? 1 : 1000));
  return { curves: style.transitionTimingFunction, longest: Math.max(...ms(style.transitionDuration)) };
})()`;

/** Fails unless the sidebar ended hidden: a column of 0, not visible, inert and out of the accessibility tree. */
async function sideHidden(page: Page): Promise<void> {
  await settled(page);
  const column = (await page.evaluate(`parseFloat(getComputedStyle(document.querySelector("#app")).gridTemplateColumns)`)) as number;
  assert.equal(column, 0, `The hidden sidebar's column is ${column} px wide.`);
  assert.equal(await page.locator("#side").isVisible(), false, "The hidden sidebar shows.");
  assert.equal(await page.locator("#side").getAttribute("inert"), "", "The hidden sidebar is not inert.");
  assert.equal(await page.getByRole("complementary", { name: "Sidebar" }).count(), 0, "The hidden sidebar is in the accessibility tree.");
}

test("the sidebar slides out and back on the token curve, whole, beside the main area, and turns back midway", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve([], fixture.here);
  const story = await open(url, "desktop", "light");
  const { page } = story;
  await page.locator("#main").getByRole("heading", { level: 1, name: "Home" }).waitFor({ state: "visible" });
  await settled(page);
  const full = (await page.locator("#side").boundingBox())?.width ?? 0;
  assert.ok(full > 0, "The sidebar shows as the page opens.");
  await page.evaluate(RECORD);
  await runs(page);

  // The Hide button slides it out: its column narrows over several frames, the sidebar keeps its
  // width, and on each frame its right edge sits on its column and on the main area's left edge,
  // with no gap and no overlap.
  await page.evaluate(FRAMES(600));
  await page.getByRole("button", { name: "Hide the sidebar" }).click();
  await page.waitForTimeout(700);
  const out = await framesOf(page);
  assert.ok(out.filter((frame) => frame.column > 0 && frame.column < full).length >= 3, `The sidebar did not slide: ${JSON.stringify(out.map((frame) => frame.column))}`);
  assert.deepEqual(out.filter((frame) => Math.abs(frame.width - full) > 0.5), [], "The sidebar changed width as it slid.");
  assert.deepEqual(astray(out), [], "The sidebar left its column as it slid.");
  await sideHidden(page);
  assert.ok((await runs(page)).some((run) => run.id === "app" && run.property === "grid-template-columns"), "The sidebar's column did not move.");
  const timing = (await page.evaluate(APP_TIMING)) as { curves: string; longest: number };
  assert.ok(timing.curves.includes(EASE_OUT), `The sidebar slides on ${timing.curves}, not on --ease-out.`);
  assert.ok(timing.longest > 0 && timing.longest <= 300, `The sidebar's slide takes ${timing.longest} ms.`);

  // Cmd+B twice, quickly, from hidden (show, then hide) and then from shown (hide, then show): the
  // slide turns back from where it is, with no jump, and the sidebar stays on its column on every
  // frame. `away` is how far the column is from where it started, so both orders read the same.
  for (const start of ["hidden", "shown"] as const) {
    await page.evaluate(FRAMES(700));
    await page.keyboard.press("ControlOrMeta+B");
    await page.waitForTimeout(70);
    await page.keyboard.press("ControlOrMeta+B");
    await page.waitForTimeout(800);
    const frames = await framesOf(page);
    const away = frames.map((frame) => (start === "hidden" ? frame.column : full - frame.column));
    const peak = Math.max(...away);
    const at = away.indexOf(peak);
    const seen = `from ${start}: ${JSON.stringify(frames.map((frame) => [frame.column, frame.right]))}`;
    assert.ok(peak > 0 && peak < full - 1, `The slide did not turn back midway ${seen}`);
    assert.deepEqual(away.slice(0, at + 1).filter((each, index) => index > 0 && each < (away[index - 1] as number)), [], `The slide turned before its peak ${seen}`);
    assert.deepEqual(away.slice(at).filter((each, index) => index > 0 && each > (away[at + index - 1] as number)), [], `The slide went on after it turned ${seen}`);
    assert.ok(away.slice(at + 1).filter((each) => each > 0 && each < peak).length >= 3, `The column jumped as it turned ${seen}`);
    assert.deepEqual(astray(frames), [], `The sidebar left its column as it turned ${seen}`);
    if (start === "hidden") {
      await sideHidden(page);
      await page.keyboard.press("ControlOrMeta+B");
      await settled(page);
      assert.equal((await page.locator("#side").boundingBox())?.width, full, "The sidebar did not show again.");
    }
  }
  await settled(page);
  const column = (await page.evaluate(`parseFloat(getComputedStyle(document.querySelector("#app")).gridTemplateColumns)`)) as number;
  assert.equal(column, full, `The shown sidebar's column is ${column} px wide.`);
  await story.close();
});

test("with reduced motion the sidebar hides at once, with no slide", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve([], fixture.here);
  const story = await open(url, "desktop", "light", { reducedMotion: true });
  const { page } = story;
  await page.locator("#main").getByRole("heading", { level: 1, name: "Home" }).waitFor({ state: "visible" });
  await settled(page);
  const full = (await page.locator("#side").boundingBox())?.width ?? 0;
  await page.evaluate(RECORD);
  await runs(page);
  await page.evaluate(FRAMES(400));
  await page.getByRole("button", { name: "Hide the sidebar" }).click();
  await page.waitForTimeout(500);
  const columns = (await framesOf(page)).map((frame) => frame.column);
  assert.deepEqual(columns.filter((column) => column > 0 && column < full), [], `The sidebar slid: ${JSON.stringify(columns)}`);
  const moved = (await runs(page)).filter((run) => run.id === "app" || run.id === "side");
  assert.deepEqual(moved.filter((run) => moves(run) || run.property === "grid-template-columns"), [], "The sidebar moved.");
  await sideHidden(page);
  await story.close();
});
