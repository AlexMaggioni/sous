// Gate 12's extra check. a11y-keys.test.ts drives most actions of gates 2 to 7 from the keyboard,
// and a11y.test.ts walks Tab over every screen in the light theme. This check drives, with only
// Tab, Shift+Tab, Enter, Space, the arrow keys and Escape, and typing where words are needed, the
// actions that test leaves out:
//
// - gate 2: the folded strip's Answer, at 1440, and the strip on a phone;
// - gate 3: a thread row's focus lights its arrow, and a message's avatar filters by its member;
// - gate 4: the answer from the box, Write to someone else and Back to your answer, the @ button,
//   everyone picked in the @ list, a chip removed, and a send to everyone reaching each member;
// - gate 5: Join's main button, an app picked in the Join menu, and the card's See its messages
//   and Message at 1440, and See its messages on a phone's sheet;
// - gate 6: the Run and Build switch, runs by status and by project, and a project's fold;
// - gate 7: the agent page's Used by link, the workflow page's Details tab on a phone, and the
//   hints of Edit and New agent shown on focus;
// - the home page's needs card: approve with the keyboard.
//
// Then focus: Tab walks every screen of helpers/screens.ts at 1440 and 375 in both themes, and the
// stops inside each open panel: the card, the sheet, the drawer, the Join menu, the Discard dialog
// and the @ list. Each stop must look different with the focus than without it (an outline, or a
// change of box-shadow, background or border), and its box must overlap the viewport.
//
// It saves screenshots in docs/proof/view/gate-12/.
//
// Run it from packages/cli:
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-12-check.ts

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import type { Locator, Page } from "playwright";
import { runOf } from "../../../packages/cli/src/api.js";
import { joinApps } from "../../../packages/cli/src/command.js";
import { homePaths } from "../../../packages/cli/src/home.js";
import { readMessages, runPaths } from "../../../packages/cli/src/store.js";
import { PERSON } from "../../../packages/cli/src/workflow.js";
import { closeBrowser, open, type Size, type Story, type Theme } from "../../../packages/cli/test/helpers/browser.js";
import { FIXTURE_NOW, fixtureHome } from "../../../packages/cli/test/helpers/fixture-home.js";
import { SCREENS, type Screen } from "../../../packages/cli/test/helpers/screens.js";

after(closeBrowser);

const SHOTS = fileURLToPath(new URL("./gate-12/", import.meta.url));
mkdirSync(SHOTS, { recursive: true });

const fixture = fixtureHome({ after });
const w = fixture.world;
const logFile = join(w.dir, "join.log");
w.env.SOUS_JOIN_LOG = logFile;
const url = await w.serve([], fixture.here);
const home = homePaths(w.home);
const billing = encodeURIComponent(fixture.here);

const saved = process.env.SOUS_JOIN_LOG;
process.env.SOUS_JOIN_LOG = logFile;
const terminal = joinApps().find((app) => app.id === "terminal");
if (saved === undefined) delete process.env.SOUS_JOIN_LOG;
else process.env.SOUS_JOIN_LOG = saved;
assert.ok(terminal, "sous offers Terminal while SOUS_JOIN_LOG is set");

const ANSWER = "The invoices in the current filter, answered from the keyboard.";
const EVERYONE_SAYS = "A word to everyone, sent from the keyboard.";

const logged = (): Array<{ app: string; line: string }> =>
  existsSync(logFile)
    ? readFileSync(logFile, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((text) => JSON.parse(text))
    : [];

const OPTIONS = { reducedMotion: true, now: FIXTURE_NOW };
const openAt = (path: string, size: Size = "desktop", theme: Theme = "light"): Promise<Story> => open(new URL(path, url).href, size, theme, OPTIONS);

/** The person's messages to `member` in run `id`, as the store holds them. */
const toMember = (id: string, member: string) => readMessages(runPaths(home, id)).filter((m) => m.from === PERSON && m.to === member);

/** True when `target` has the focus, or is the option a list highlights. */
const has = async (page: Page, target: Locator) => (await target.and(page.locator(":focus, [data-highlighted]")).count()) > 0;

/** Presses `key` until `target` has the focus, and fails after `most` presses. */
async function pressTo(page: Page, key: string, target: Locator, what: string, most = 150): Promise<void> {
  await target.first().waitFor({ state: "attached" });
  for (let press = 0; press < most; press += 1) {
    if (await has(page, target)) return;
    await page.keyboard.press(key);
  }
  assert.fail(`${key} never reached ${what}.`);
}
const tabTo = (page: Page, target: Locator, what: string) => pressTo(page, "Tab", target, what);

const at = (page: Page, path: string, search: Record<string, string> = {}) =>
  page.waitForURL((address) => address.pathname === path && JSON.stringify(Object.fromEntries(address.searchParams)) === JSON.stringify(search));

const nodeOf = (page: Page, member: string) => page.locator(`#canvas .node[data-member="${member}"]`);
const tabOf = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}\\b`) });
const selected = (page: Page, name: string) => page.locator('[role="tab"][aria-selected="true"]', { hasText: new RegExp(`^\\s*${name}\\b`) }).waitFor({ state: "attached" });
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}${name}.png` });

/** The look that shows focus: the outline when one draws, the box-shadow, the background and the border colors. */
const LOOK = `(el) => {
  const s = getComputedStyle(el);
  const clear = (color) => /^rgba\\(.*,\\s*0\\)$/.test(color) || color === "transparent";
  const outline = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0 && !clear(s.outlineColor) ? s.outlineStyle + " " + s.outlineWidth + " " + s.outlineColor : "none";
  return { outline, shadow: s.boxShadow, bg: s.backgroundColor, border: s.borderTopColor + " " + s.borderBottomColor + " " + s.borderLeftColor + " " + s.borderRightColor };
}`;

/**
 * The stop that has the focus now, and the verdict on the stop before it, now that it lost the
 * focus: whether its look with the focus differs from its look without. A string, as the page runs
 * no code of the test's.
 */
const STEP = `(() => {
  const look = ${LOOK};
  const named = (el) => {
    const classes = String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className).trim().split(/\\s+/).filter(Boolean);
    const label = el.getAttribute("aria-label") || (el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 40);
    return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + classes.map((one) => "." + one).join("") + (label ? ' "' + label + '"' : "");
  };
  const result = { stop: null, prev: null };
  const prev = window.__sousPrev;
  const el = document.activeElement;
  if (prev && prev !== el && prev.isConnected) {
    const rest = look(prev);
    const focused = window.__sousPrevLook;
    const shows = focused.outline !== "none" || focused.shadow !== rest.shadow || focused.bg !== rest.bg || focused.border !== rest.border;
    result.prev = { name: window.__sousPrevName, shows, focused, rest };
  }
  if (!el || el === document.body || el === document.documentElement) { window.__sousPrev = undefined; return result; }
  const again = el.__sousStop === true;
  el.__sousStop = true;
  const box = el.getBoundingClientRect();
  window.__sousPrev = el;
  window.__sousPrevLook = look(el);
  window.__sousPrevName = named(el);
  result.stop = { name: named(el), again, seen: box.width > 0 && box.height > 0 && box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight };
  return result;
})()`;

interface StepResult {
  stop: { name: string; again: boolean; seen: boolean } | null;
  prev: { name: string; shows: boolean; focused: unknown; rest: unknown } | null;
}

/** Presses `key` until a stop comes round or `most` presses, and gives each stop that shows no focus. */
async function walk(page: Page, where: string, key = "Tab", most = 200, round = true): Promise<{ stops: number; bad: string[] }> {
  await page.mouse.move(0, 0);
  const bad: string[] = [];
  let stops = 0;
  for (let press = 0; press < most; press += 1) {
    await page.keyboard.press(key);
    const step = (await page.evaluate(STEP)) as StepResult;
    if (step.prev && !step.prev.shows) bad.push(`${step.prev.name} looks the same with and without the focus: ${JSON.stringify(step.prev.rest)}`);
    if (!step.stop) continue;
    if (step.stop.again) {
      console.log(`${where}: ${stops} stops, ${bad.length} without a visible focus`);
      return { stops, bad };
    }
    stops += 1;
    if (!step.stop.seen) bad.push(`${step.stop.name} is outside the viewport`);
  }
  if (round) assert.fail(`${key} on ${where} never came round after ${most} presses.`);
  console.log(`${where}: ${stops} stops in ${most} presses, ${bad.length} without a visible focus`);
  return { stops, bad };
}

async function openScreen(screen: Screen, size: Size, theme: Theme): Promise<Story> {
  const story = await openAt(screen.path, size, theme);
  await story.page.locator(screen.ready).first().waitFor({ state: "visible" });
  if (screen.step) await screen.step(story.page);
  return story;
}

test("focus shows on every stop of every screen, in both themes", async (t) => {
  for (const screen of SCREENS(fixture)) {
    for (const size of ["desktop", "phone"] as Size[]) {
      for (const theme of ["light", "dark"] as Theme[]) {
        await t.test(`${screen.name} at ${size} in ${theme}`, async () => {
          const story = await openScreen(screen, size, theme);
          const { stops, bad } = await walk(story.page, `${screen.name} at ${size} in ${theme}`);
          await story.close();
          assert.ok(stops > 0, "Tab reached nothing.");
          assert.deepEqual(bad, []);
        });
      }
    }
  }
});

test("focus shows inside each open panel, in both themes", async (t) => {
  for (const theme of ["light", "dark"] as Theme[]) {
    await t.test(`the card at 1440 in ${theme}`, async () => {
      const story = await openAt("/runs/r-7k2m", "desktop", theme);
      const { page } = story;
      await tabTo(page, nodeOf(page, "reviewer"), "reviewer's node");
      await page.keyboard.press("Enter");
      await page.getByRole("dialog").getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
      const { stops, bad } = await walk(page, "the card", "Tab", 40, false);
      await shot(page, `card-${theme}`);
      await story.close();
      assert.ok(stops > 0);
      assert.deepEqual(bad, []);
    });

    await t.test(`the sheet and the drawer at 375 in ${theme}`, async () => {
      const story = await openAt("/runs/r-7k2m", "phone", theme);
      const { page } = story;
      await tabTo(page, nodeOf(page, "reviewer"), "reviewer's node");
      await page.keyboard.press("Enter");
      await page.getByRole("dialog").getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
      const sheet = await walk(page, "the sheet", "Tab", 40, false);
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await tabTo(page, page.getByRole("button", { name: "Open the sidebar" }), "Open the sidebar");
      await page.keyboard.press("Enter");
      await page.locator("#side").waitFor({ state: "visible" });
      const drawer = await walk(page, "the drawer", "Tab", 60, false);
      await story.close();
      assert.ok(sheet.stops > 0 && drawer.stops > 0);
      assert.deepEqual([...sheet.bad, ...drawer.bad], []);
    });

    await t.test(`the Join menu at 1440 in ${theme}`, async () => {
      const story = await openAt("/runs/r-7k2m", "desktop", theme);
      const { page } = story;
      await tabTo(page, nodeOf(page, "reviewer"), "reviewer's node");
      await page.keyboard.press("Enter");
      const card = page.getByRole("dialog");
      await card.getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
      const arrow = card.getByRole("button", { name: "Open with" });
      await tabTo(page, arrow, "Join's arrow");
      await page.keyboard.press("Enter");
      await page.locator("#join-menu").waitFor({ state: "visible" });
      // The menu's items take the focus as the arrow keys move.
      const { stops, bad } = await walk(page, "the Join menu", "ArrowDown", 12, false);
      await shot(page, `join-menu-${theme}`);
      await story.close();
      assert.ok(stops > 1, `The arrow keys reached ${stops} items of the Join menu.`);
      assert.deepEqual(bad, []);
    });

    await t.test(`the Discard dialog at 1440 in ${theme}`, async () => {
      const story = await openAt("/runs/r-9d4c", "desktop", theme);
      const { page } = story;
      await tabTo(page, page.locator("#main").getByRole("button", { name: "Discard", exact: true }), "Discard");
      await page.keyboard.press("Enter");
      await page.getByRole("alertdialog").waitFor({ state: "visible" });
      const { stops, bad } = await walk(page, "the Discard dialog", "Tab", 10, false);
      await shot(page, `discard-dialog-${theme}`);
      await story.close();
      assert.ok(stops > 0);
      assert.deepEqual(bad, []);
    });

    await t.test(`the @ list at 1440 in ${theme}`, async () => {
      const story = await openAt("/runs/r-3f9a", "desktop", theme);
      const { page } = story;
      const box = page.getByRole("textbox", { name: "Message" });
      await tabTo(page, box, "the Message box");
      await page.keyboard.type("@");
      const list = page.locator(".menu.mention");
      await list.waitFor({ state: "visible" });
      // The keys stay in the box, and the list marks its option with .on. That option must look
      // different from the others.
      const looks = (await page.evaluate(`(() => {
        const look = ${LOOK};
        const items = [...document.querySelectorAll(".menu.mention button")];
        return items.map((el) => ({ on: el.classList.contains("on"), look: JSON.stringify(look(el)) }));
      })()`)) as Array<{ on: boolean; look: string }>;
      await shot(page, `mention-on-${theme}`);
      await story.close();
      const on = looks.filter((item) => item.on);
      const off = looks.filter((item) => !item.on);
      assert.equal(on.length, 1, "The list marks one option.");
      assert.ok(off.length > 0);
      assert.ok(off.every((item) => item.look !== on[0]!.look), `The marked option looks like the others: ${on[0]!.look}`);
    });
  }
});

// Last, as its actions answer the fixture's needs, which the home screen's walk above needs.
test("the actions a11y-keys.test.ts leaves out work from the keyboard", async (t) => {
  await t.test("gate 3: a row's focus lights its arrow, and its avatar filters by member", async () => {
    const story = await openAt("/runs/r-7k2m");
    const { page } = story;
    const pane = page.locator("#pane");
    const row = pane.locator(".msg", { hasText: "Moved the CSV writer" });
    await tabTo(page, row.locator("button.av-b"), "the avatar of implementer's message");
    await page.locator('#canvas button.elabel.hl[data-route="implementer>reviewer"]').waitFor({ state: "visible" });
    await shot(page, "row-focus-lights-arrow");
    await page.keyboard.press("Enter");
    // A member's selection opens its card, whose address filters the thread by it.
    await at(page, "/runs/r-7k2m/implementer");
    await pane.locator(".filter", { hasText: "implementer" }).waitFor({ state: "visible" });
    await tabTo(page, pane.getByRole("button", { name: "Show all" }), "Show all");
    await page.keyboard.press("Enter");
    await at(page, "/runs/r-7k2m");
    await story.close();
  });

  // See its messages shows on a phone only (card.tsx's phone-only class); the phone case below drives it.
  await t.test("gate 5: the card's Message at 1440", async () => {
    const story = await openAt("/runs/r-7k2m");
    const { page } = story;
    const card = page.getByRole("dialog");
    await tabTo(page, nodeOf(page, "implementer"), "implementer's node");
    await page.keyboard.press("Enter");
    await card.getByRole("heading", { level: 3, name: "implementer" }).waitFor({ state: "visible" });
    await tabTo(page, card.getByRole("button", { name: "Message", exact: true }), "Message");
    await page.keyboard.press("Enter");
    await card.waitFor({ state: "hidden" });
    await page.locator("#composer textarea:focus").waitFor({ state: "attached" });
    const chips = (await page.locator("#composer .rchip").allTextContents()).map((text) => text.trim());
    assert.equal(chips.length, 1);
    assert.match(chips[0] ?? "", /implementer$/);
    await story.close();
  });

  await t.test("gate 5: Join's main button and an app in the Join menu", async () => {
    const story = await openAt("/runs/r-7k2m/reviewer");
    const { page } = story;
    const card = page.getByRole("dialog");
    await card.getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
    const count = logged().length;
    await tabTo(page, card.getByRole("button", { name: /^Join in / }), "Join's main button");
    await page.keyboard.press("Enter");
    await w.until("the main button's join in the log", () => logged().length > count);
    assert.match(logged().at(-1)?.line ?? "", / join r-7k2m reviewer$/);

    const menu = page.locator("#join-menu");
    await tabTo(page, card.getByRole("button", { name: "Open with" }), "Join's arrow");
    await page.keyboard.press("Enter");
    await menu.waitFor({ state: "visible" });
    await pressTo(page, "ArrowDown", menu.getByRole("menuitem", { name: terminal!.name }), terminal!.name, 20);
    await shot(page, "join-menu-item-highlighted");
    const before = logged().length;
    await page.keyboard.press("Enter");
    await w.until("the menu's join in the log", () => logged().length > before);
    assert.equal(logged().at(-1)?.app, "terminal");
    await story.close();
  });

  await t.test("gate 4: the @ button, everyone, a chip removed, and a send to everyone", async () => {
    const story = await openAt("/runs/r-3f9a");
    const { page } = story;
    const chips = page.locator("#composer .rchip");
    await chips.first().waitFor({ state: "visible" });
    await tabTo(page, page.getByRole("button", { name: "Add a member" }), "the @ button");
    await page.keyboard.press("Enter");
    await page.locator(".menu.mention").waitFor({ state: "visible" });
    await shot(page, "mention-list-from-keys");
    // The list's first option is everyone.
    await page.keyboard.press("Enter");
    await page.locator(".menu.mention").waitFor({ state: "detached" });
    // A member's chip reads its avatar's letter, then its name; everyone's has a stack and no letter.
    const names = async () => (await chips.allTextContents()).map((text) => text.trim());
    assert.ok((await names()).some((name) => /everyone/.test(name)), `The chips are ${JSON.stringify(await names())}, with no everyone.`);

    // Remove a chip from the keyboard: the last one's x.
    const before = await chips.count();
    const xs = page.locator("#composer .rchip button.x");
    if (before > 1) {
      await tabTo(page, xs.last(), "the last chip's x");
      await page.keyboard.press("Enter");
      await page.waitForFunction(`document.querySelectorAll("#composer .rchip").length === ${before - 1}`);
      // Put everyone back with the keyboard if it went.
      if (!(await names()).some((name) => /everyone/.test(name))) {
        await tabTo(page, page.getByRole("button", { name: "Add a member" }), "the @ button");
        await page.keyboard.press("Enter");
        await page.locator(".menu.mention").waitFor({ state: "visible" });
        await page.keyboard.press("Enter");
        await page.locator(".menu.mention").waitFor({ state: "detached" });
      }
    } else {
      // Everyone alone: remove it, then add it back.
      await tabTo(page, xs.first(), "everyone's x");
      await page.keyboard.press("Enter");
      await page.waitForFunction(`document.querySelectorAll("#composer .rchip").length === 0`);
      await tabTo(page, page.getByRole("button", { name: "Add a member" }), "the @ button");
      await page.keyboard.press("Enter");
      await page.locator(".menu.mention").waitFor({ state: "visible" });
      await page.keyboard.press("Enter");
      await page.locator(".menu.mention").waitFor({ state: "detached" });
    }
    assert.ok((await names()).some((name) => /everyone/.test(name)), "everyone is picked again.");
    await tabTo(page, page.getByRole("textbox", { name: "Message" }), "the Message box");
    await page.keyboard.type(EVERYONE_SAYS);
    await tabTo(page, page.getByRole("button", { name: "Send", exact: true }), "Send");
    await page.keyboard.press("Enter");
    // Everyone is each member but setup and the overseer, as the @ list's "all N members" counts them.
    const team = runOf(home, "r-3f9a")!.members.map((member) => member.name).filter((name) => name !== "setup" && name !== "overseer");
    assert.ok(team.length >= 2, `r-3f9a has ${team.length} members.`);
    await w.until("the send to everyone in r-3f9a's store", () => team.every((member) => toMember("r-3f9a", member).some((m) => m.text === EVERYONE_SAYS)));
    await story.close();
  });

  await t.test("gate 6: the Run and Build switch, the grouping and a fold", async () => {
    const story = await openAt("/");
    const { page } = story;
    const side = page.locator("#side");
    await tabTo(page, side.getByRole("button", { name: "Run", exact: true }), "the Run switch");
    await pressTo(page, "ArrowRight", side.getByRole("button", { name: "Build", exact: true }), "the Build switch", 3);
    await page.keyboard.press("Enter");
    await at(page, "/workflows");
    await side.getByRole("button", { name: "Run", exact: true }).waitFor({ state: "visible" });
    await pressTo(page, "ArrowLeft", side.getByRole("button", { name: "Run", exact: true }), "the Run switch", 3);
    await page.keyboard.press("Enter");
    await at(page, "/");

    const status = side.getByRole("button", { name: "status", exact: true });
    await tabTo(page, side.getByRole("button", { name: "project", exact: true }), "the project toggle");
    await pressTo(page, "ArrowRight", status, "the status toggle", 3);
    await page.keyboard.press("Space");
    await side.locator(".group-h", { hasText: "Needs you" }).waitFor({ state: "visible" });
    assert.equal(await status.getAttribute("aria-pressed"), "true");
    await pressTo(page, "ArrowLeft", side.getByRole("button", { name: "project", exact: true }), "the project toggle", 3);
    await page.keyboard.press("Enter");
    const head = side.locator(".group-h.proj").first();
    await head.waitFor({ state: "visible" });
    await tabTo(page, head, "a project's head");
    assert.equal(await head.getAttribute("aria-expanded"), "true");
    await page.keyboard.press("Enter");
    await page.waitForFunction(`document.querySelector("#side .group-h.proj").getAttribute("aria-expanded") === "false"`);
    await page.keyboard.press("Space");
    await page.waitForFunction(`document.querySelector("#side .group-h.proj").getAttribute("aria-expanded") === "true"`);
    await story.close();
  });

  await t.test("gate 7: Used by, and the hints of Edit and New agent on focus", async () => {
    const story = await openAt("/agents/implementer?project=~");
    const { page } = story;
    const main = page.locator("#main");
    await main.getByRole("heading", { level: 1, name: "implementer" }).waitFor({ state: "visible" });
    await tabTo(page, main.getByRole("button", { name: "Edit", exact: true }), "Edit");
    await page.getByText("Editing from the page comes later", { exact: true }).first().waitFor({ state: "visible" });
    await shot(page, "edit-hint-on-focus");
    const used = main.locator("a.row.plain").first();
    await tabTo(page, used, "the first Used by link");
    const name = ((await used.locator(".t").textContent()) ?? "").trim();
    await page.keyboard.press("Enter");
    await page.waitForURL((address) => address.pathname === `/workflows/${name}`);
    await page.getByRole("heading", { level: 1, name }).waitFor({ state: "visible" });

    await tabTo(page, main.getByRole("button", { name: "Edit", exact: true }), "the workflow's Edit");
    await page.getByText("Editing from the page comes later", { exact: true }).first().waitFor({ state: "visible" });

    await page.goto(new URL("/agents", url).href);
    await tabTo(page, main.getByRole("button", { name: /New agent/ }), "New agent");
    await page.getByText("Creating agents from the page comes later", { exact: true }).first().waitFor({ state: "visible" });
    await story.close();
  });

  await t.test("on a phone: the strip, the sheet's See its messages, and the workflow's Details tab", async () => {
    const story = await openAt("/runs/r-7k2m", "phone");
    const { page } = story;
    await tabTo(page, page.locator("#canvas-wrap button.peek"), "the strip");
    await page.keyboard.press("Enter");
    await selected(page, "Thread");
    await page.locator("#pane .msgs").waitFor({ state: "visible" });

    await page.goto(new URL("/runs/r-7k2m", url).href);
    const sheet = page.getByRole("dialog");
    await tabTo(page, nodeOf(page, "reviewer"), "reviewer's node");
    await page.keyboard.press("Enter");
    await sheet.getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
    await tabTo(page, sheet.getByRole("button", { name: "See its messages" }), "See its messages");
    await page.keyboard.press("Enter");
    await at(page, "/runs/r-7k2m", { member: "reviewer" });
    await selected(page, "Thread");

    await page.goto(new URL(`/workflows/implement-ticket?project=${billing}`, url).href);
    await tabTo(page, tabOf(page, "Team"), "the Team tab");
    await pressTo(page, "ArrowRight", tabOf(page, "Details"), "the Details tab", 3);
    await page.keyboard.press("Enter");
    await selected(page, "Details");
    await page.locator("#canvas").waitFor({ state: "hidden" });
    await story.close();
  });

  await t.test("home: approve from a needs card", async () => {
    const story = await openAt("/");
    const { page } = story;
    const card = page.locator("article.needs-card", { has: page.getByRole("textbox", { name: "Note for writer" }) });
    await tabTo(page, card.getByRole("textbox", { name: "Note for writer" }), "the needs card's note");
    await page.keyboard.type("Approved from the home page's keyboard.");
    await tabTo(page, card.getByRole("button", { name: "Approve", exact: true }), "the needs card's Approve");
    await page.keyboard.press("Enter");
    await w.until("the approval in r-2b7e's store", () => toMember("r-2b7e", "writer").some((m) => m.text.startsWith("Approved.") && m.text.includes("home page's keyboard")));
    await story.close();
  });

  // Last of the run's actions, as it answers r-7k2m's question.
  await t.test("gates 2 and 4: the folded strip's Answer, the box's switches, and the answer", async () => {
    const story = await openAt("/runs/r-7k2m");
    const { page } = story;
    await tabTo(page, page.getByRole("button", { name: "Fold the thread" }), "Fold the thread");
    await page.keyboard.press("Enter");
    await page.locator("#runview.pane-closed").waitFor({ state: "attached" });
    await tabTo(page, page.locator("#canvas-wrap button.peek"), "the strip");
    await shot(page, "strip-focused");
    await page.keyboard.press("Enter");
    await page.locator("#runview:not(.pane-closed)").waitFor({ state: "attached" });
    await page.locator('#composer textarea[aria-label="Your answer"]:focus').waitFor({ state: "attached" });

    await tabTo(page, page.getByRole("button", { name: "Write to someone else" }), "Write to someone else");
    await page.keyboard.press("Enter");
    await page.getByRole("textbox", { name: "Message" }).waitFor({ state: "visible" });
    await tabTo(page, page.getByRole("button", { name: "Back to your answer" }), "Back to your answer");
    await page.keyboard.press("Enter");
    const answer = page.getByRole("textbox", { name: "Your answer" });
    await answer.waitFor({ state: "visible" });
    await tabTo(page, answer, "the answer box");
    await page.keyboard.type(ANSWER);
    await tabTo(page, page.getByRole("button", { name: "Send answer" }), "Send answer");
    await page.keyboard.press("Enter");
    await w.until("the answer in r-7k2m's store", () => toMember("r-7k2m", "reviewer").some((m) => m.text === ANSWER));
    await story.close();
  });
});
