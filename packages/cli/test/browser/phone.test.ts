// The run page's story on a phone, at 375x812 in both themes (PLAN.md gates 11 and 2). A run shows
// E's Team and Thread tabs, or Session and Thread for one session. The Thread tab shows the thread
// at its foot, and the strip opens it. A member's card is a sheet from the bottom, whose "See its
// messages" and Message open the thread. A new run starts on Team, the sidebar is a drawer, and the
// workflow page has Team and Details tabs. No tab, sheet, drawer or menu moves a scroll position.
//
// The file opens one world, E's fixture home, and serves it once for every test.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { runOf } from "../../src/api.js";
import { homePaths } from "../../src/home.js";
import { closeBrowser, open, type Size, type Story, type Theme } from "../helpers/browser.js";
import { fixtureHome, type Fixture } from "../helpers/fixture-home.js";

const THEMES: Theme[] = ["light", "dark"];

/** What the world's end runs, once every test is done. */
const ends: Array<() => void | Promise<void>> = [];
after(async () => {
  for (const end of ends.reverse()) await end();
  await closeBrowser();
});

let served: Promise<{ fixture: Fixture; url: string }> | undefined;

/** E's fixture home and the address of its `sous serve --new-page`, made on the first call. */
function server(): Promise<{ fixture: Fixture; url: string }> {
  served ??= (async () => {
    const fixture = fixtureHome({ after: (end) => void ends.push(end) });
    const url = await fixture.world.serve(["--new-page"], fixture.here);
    return { fixture, url };
  })();
  return served;
}

/** The run `id` as GET /api/runs/<id> answers it. */
async function runView(id: string) {
  const { fixture } = await server();
  const run = runOf(homePaths(fixture.world.home), id);
  assert.ok(run, `The fixture has the run ${id}.`);
  return run;
}

/** Opens `path` of the served page at `size` in `theme`. */
async function openAt(path: string, theme: Theme, size: Size = "phone"): Promise<Story> {
  const { url } = await server();
  return open(new URL(path, url).href, size, theme);
}

/** The tab whose name starts with `name`. */
const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}\\b`) });

/** Waits until the tab whose name starts with `name` is the selected one. */
async function selected(page: Page, name: string): Promise<void> {
  await page.locator('[role="tab"][aria-selected="true"]', { hasText: new RegExp(`^\\s*${name}\\b`) }).waitFor({ state: "attached" });
}

/** The tab texts, with their spaces made single. */
async function tabTexts(page: Page): Promise<string[]> {
  return (await page.getByRole("tab").allTextContents()).map((text) => text.replace(/\s+/g, " ").trim());
}

/** The thread's list's scrollTop, clientHeight and scrollHeight. A string, as this package's TypeScript has no DOM types. */
const THREAD_SCROLL = `(() => { const list = document.querySelector("#pane .msgs"); return list ? [list.scrollTop, list.clientHeight, list.scrollHeight] : null; })()`;

/**
 * The scroll positions of the window, of main and of the graph's #canvas, as left and top. An
 * element that is not drawn, as #canvas under the Thread tab, has no position, since a hidden
 * element reads 0 and 0 whatever it held.
 */
const POSITIONS = `(() => {
  const at = (el) => (el && el.getClientRects().length > 0 ? [el.scrollLeft, el.scrollTop] : undefined);
  return { window: [window.scrollX, window.scrollY], main: at(document.querySelector("#main")), canvas: at(document.querySelector("#canvas")) };
})()`;

/** The scroll positions now, of each element that is drawn. */
const positions = (page: Page) => page.evaluate(POSITIONS) as Promise<Record<string, number[] | undefined>>;

/**
 * Runs `opening` and fails when it moved a scroll position of the window, main or #canvas that is
 * drawn both before and after it.
 */
async function still(page: Page, what: string, opening: () => Promise<void>): Promise<void> {
  const before = await positions(page);
  await opening();
  // The panel shows where it lands once its animation and its focus are done.
  await page.waitForTimeout(300);
  const now = await positions(page);
  const both = Object.keys(before).filter((key) => before[key] && now[key]);
  assert.ok(both.includes("window") && both.includes("main"), `${what} left the window or main undrawn.`);
  assert.deepEqual(
    Object.fromEntries(both.map((key) => [key, now[key]])),
    Object.fromEntries(both.map((key) => [key, before[key]])),
    `${what} moved a scroll position.`,
  );
}

/** Opens the card of `member` on the run's graph, and gives the sheet. */
async function cardOf(page: Page, member: string) {
  const node = page.locator(`#canvas .node[data-member="${member}"]`);
  await node.waitFor({ state: "visible" });
  await node.click();
  const card = page.getByRole("dialog");
  await card.getByRole("heading", { level: 3, name: member }).waitFor({ state: "visible" });
  return card;
}

test("a run shows Team and Thread tabs", async (t) => {
  const team = await runView("r-7k2m");
  assert.ok(team.needs.length > 0, "r-7k2m has an open need.");
  const calm = await runView("r-3f9a");
  assert.equal(calm.needs.length, 0, "r-3f9a has no open need.");
  const session = await runView("r-8c1d");
  assert.equal(session.size, "session", "r-8c1d is one session.");

  for (const theme of THEMES) {
    await t.test(theme, async () => {
      const story = await openAt("/runs/r-7k2m", theme);
      const { page } = story;
      await tab(page, "Team").waitFor({ state: "visible" });
      assert.deepEqual(await tabTexts(page), ["Team", `Thread ${team.thread.length}`]);
      assert.equal(await tab(page, "Team").getAttribute("aria-selected"), "true");
      assert.equal(await tab(page, "Thread").getAttribute("aria-selected"), "false");
      await tab(page, "Thread").locator(".tdot").waitFor({ state: "visible" });

      await page.goto(new URL(`/runs/${calm.id}`, page.url()).href);
      await tab(page, "Team").waitFor({ state: "visible" });
      assert.deepEqual(await tabTexts(page), ["Team", `Thread ${calm.thread.length}`]);
      assert.equal(await tab(page, "Thread").locator(".tdot").count(), 0, "A run with no open need shows no dot.");

      await page.goto(new URL(`/runs/${session.id}`, page.url()).href);
      await tab(page, "Session").waitFor({ state: "visible" });
      assert.deepEqual(await tabTexts(page), ["Session", `Thread ${session.thread.length}`]);
      assert.equal(await tab(page, "Session").getAttribute("aria-selected"), "true");
      await story.close();
    });
  }
});

test("the Thread tab shows the thread at its bottom", async (t) => {
  for (const theme of THEMES) {
    await t.test(theme, async () => {
      const story = await openAt("/runs/r-7k2m", theme);
      const { page } = story;
      await page.locator("#canvas").waitFor({ state: "visible" });
      await tab(page, "Thread").click();
      await selected(page, "Thread");
      await page.locator("#canvas").waitFor({ state: "hidden" });
      await page.locator("#pane .msgs").waitFor({ state: "visible" });
      await page.waitForTimeout(300);
      const at = (await page.evaluate(THREAD_SCROLL)) as [number, number, number] | null;
      assert.ok(at, "The thread has its list.");
      const [top, height, full] = at;
      assert.ok(full > height + 2, `The thread's list is ${full} high in a ${height} high box, so it cannot show a foot.`);
      assert.ok(top + height >= full - 2, `The thread shows ${top} to ${top + height} of its ${full}, not its foot.`);
      await story.close();
    });
  }
});

test("the strip opens the thread", async (t) => {
  for (const theme of THEMES) {
    await t.test(theme, async () => {
      const story = await openAt("/runs/r-7k2m", theme);
      const { page } = story;
      const strip = page.locator("#canvas-wrap button.peek");
      await strip.waitFor({ state: "visible" });
      await selected(page, "Team");
      await strip.click();
      await selected(page, "Thread");
      await page.locator("#pane .msgs").waitFor({ state: "visible" });
      await page.locator("#canvas").waitFor({ state: "hidden" });
      await story.close();
    });
  }
});

test("the card is a sheet and See its messages opens the thread", async (t) => {
  for (const theme of THEMES) {
    await t.test(theme, async () => {
      const story = await openAt("/runs/r-7k2m", theme);
      const { page } = story;
      const card = await cardOf(page, "reviewer");
      // The sheet shows where it lands once its Drawer has slid in.
      await page.waitForTimeout(400);
      const box = await card.boundingBox();
      assert.ok(box, "The sheet has a box.");
      const viewport = page.viewportSize();
      assert.ok(viewport, "The page has a viewport.");
      assert.ok(Math.abs(box.y + box.height - viewport.height) <= 2, `The sheet ends at ${box.y + box.height}, not at the foot of the ${viewport.height} high page.`);
      assert.ok(box.width >= viewport.width - 2, `The sheet is ${box.width} wide on a ${viewport.width} wide page.`);

      await card.getByRole("button", { name: "See its messages" }).click();
      await page.waitForURL((address) => address.pathname === "/runs/r-7k2m" && address.searchParams.get("member") === "reviewer");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await selected(page, "Thread");
      const pane = page.locator("#pane");
      await pane.locator(".filter", { hasText: "reviewer" }).waitFor({ state: "visible" });
      await pane.locator(".msg", { hasText: "Do you mean the invoices" }).waitFor({ state: "visible" });
      assert.equal(await pane.locator(".msg", { hasText: "Installed the packages" }).count(), 0, "The thread shows setup's handoff to the implementer under the reviewer's filter.");
      await story.close();
    });
  }
});

test("Message opens the thread with the receiver set", async (t) => {
  for (const theme of THEMES) {
    await t.test(theme, async () => {
      const story = await openAt("/runs/r-7k2m", theme);
      const { page } = story;
      const card = await cardOf(page, "implementer");
      await card.getByRole("button", { name: "Message", exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await selected(page, "Thread");
      await page.locator("#composer textarea:focus").waitFor({ state: "attached" });
      // A chip reads its avatar's letter, then its name.
      const chips = (await page.locator("#composer .rchip").allTextContents()).map((text) => text.trim());
      assert.equal(chips.length, 1, `The box writes to ${chips.length} members, not to the implementer only.`);
      assert.match(chips[0] ?? "", /implementer$/);
      await story.close();
    });
  }
});

test("a new run starts on Team", async (t) => {
  for (const theme of THEMES) {
    await t.test(theme, async () => {
      const story = await openAt("/runs/r-7k2m", theme);
      const { page } = story;
      await tab(page, "Thread").click();
      await selected(page, "Thread");
      await page.getByRole("button", { name: "Open the sidebar" }).click();
      await page.locator('#side a[href="/runs/r-3f9a"]').click();
      await page.waitForURL((address) => address.pathname === "/runs/r-3f9a");
      await page.getByRole("heading", { level: 1, name: (await runView("r-3f9a")).title }).waitFor({ state: "visible" });
      await selected(page, "Team");
      await page.locator("#canvas").waitFor({ state: "visible" });
      await story.close();
    });
  }
});

test("the sidebar is a drawer", async (t) => {
  for (const theme of THEMES) {
    await t.test(theme, async () => {
      const story = await openAt("/runs/r-7k2m", theme);
      const { page } = story;
      const side = page.locator("#side");
      const menu = page.getByRole("button", { name: "Open the sidebar" });
      await menu.waitFor({ state: "visible" });
      await side.waitFor({ state: "hidden" });

      // A link click navigates and closes the drawer.
      await menu.click();
      await side.waitFor({ state: "visible" });
      await side.locator('a[href="/runs/r-3f9a"]').click();
      await page.waitForURL((address) => address.pathname === "/runs/r-3f9a");
      await side.waitFor({ state: "hidden" });

      // Escape closes it.
      await menu.click();
      await side.waitFor({ state: "visible" });
      await page.keyboard.press("Escape");
      await side.waitFor({ state: "hidden" });
      assert.equal(new URL(page.url()).pathname, "/runs/r-3f9a", "Escape moved the page.");
      await story.close();
    });
  }
});

test("the workflow page has Team and Details tabs", async (t) => {
  const { fixture } = await server();
  const path = `/workflows/implement-ticket?project=${encodeURIComponent(fixture.here)}`;
  for (const theme of THEMES) {
    await t.test(theme, async () => {
      const phone = await openAt(path, theme);
      await phone.page.getByRole("heading", { level: 1, name: "implement-ticket" }).waitFor({ state: "visible" });
      await tab(phone.page, "Team").waitFor({ state: "visible" });
      assert.deepEqual(await tabTexts(phone.page), ["Team", "Details"]);
      await selected(phone.page, "Team");
      await phone.page.locator("#canvas").waitFor({ state: "visible" });
      await tab(phone.page, "Details").click();
      await selected(phone.page, "Details");
      await phone.page.locator("#canvas").waitFor({ state: "hidden" });
      await phone.close();

      const desktop = await openAt(path, theme, "desktop");
      await desktop.page.getByRole("heading", { level: 1, name: "implement-ticket" }).waitFor({ state: "visible" });
      await desktop.page.locator("#canvas").waitFor({ state: "visible" });
      assert.equal(await desktop.page.locator('[role="tab"]').count(), 0, "The workflow page has tabs at 1440.");
      await desktop.close();
    });
  }
});

test("no panel moves the page on a phone", async (t) => {
  for (const theme of THEMES) {
    await t.test(theme, async () => {
      const story = await openAt("/runs/r-7k2m", theme);
      const { page } = story;
      await page.locator('#canvas .node[data-member="reviewer"]').waitFor({ state: "visible" });
      await page.waitForTimeout(300);

      await still(page, "The Thread tab", async () => {
        await tab(page, "Thread").click();
        await selected(page, "Thread");
      });
      await still(page, "The Team tab", async () => {
        await tab(page, "Team").click();
        await selected(page, "Team");
      });

      let card = page.getByRole("dialog");
      await still(page, "The sheet", async () => {
        card = await cardOf(page, "reviewer");
      });
      await still(page, "The Join menu", async () => {
        await card.getByRole("button", { name: "Open with" }).click();
        await page.locator("#join-menu").waitFor({ state: "visible" });
      });
      await page.keyboard.press("Escape");
      await page.locator("#join-menu").waitFor({ state: "hidden" });
      await page.keyboard.press("Escape");
      await card.waitFor({ state: "hidden" });
      await page.waitForURL((address) => address.pathname === "/runs/r-7k2m");

      await still(page, "The drawer", async () => {
        await page.getByRole("button", { name: "Open the sidebar" }).click();
        await page.locator("#side").waitFor({ state: "visible" });
      });
      await page.keyboard.press("Escape");
      await page.locator("#side").waitFor({ state: "hidden" });
      await story.close();
    });
  }
});
