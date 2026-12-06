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

/**
 * How an element of `selector` rests: its transform, its opacity, its curves, its longest duration
 * in ms, and whether it grows from --transform-origin. Base UI writes --transform-origin in
 * percents and calc(), such as "100% calc(100% + 6px)", so a hidden element of the same size beside
 * it, with that origin, turns it into pixels to compare. With no --transform-origin, `asked` is
 * "none".
 */
const restOf = (selector: string) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return null;
  const style = getComputedStyle(el);
  const ms = (value) => value.split(",").map((each) => parseFloat(each) * (each.trim().endsWith("ms") ? 1 : 1000));
  const numbers = (value) => value.trim().split(/\\s+/).slice(0, 2).map((each) => Math.round(parseFloat(each)));
  const asked = () => {
    if (!style.getPropertyValue("--transform-origin").trim()) return "none";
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
  assert.deepEqual((await runs(page)).filter(moves), [], "Something moved as the page loaded.");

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
