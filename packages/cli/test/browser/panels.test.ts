// The member card's story on r-7k2m, in both themes. At 1440x900 the card opens beside its node,
// and at 375 wide as a bottom sheet. Opening the Join menu moves no scroll position. Copy command
// shows its toast, and a pick in the menu posts the app, which SOUS_JOIN_LOG records in place of
// opening it. Each screen passes axe.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { joinApps } from "../../src/command.js";
import { axe, closeBrowser, open, type Size, type Theme } from "../helpers/browser.js";
import { fixtureHome } from "../helpers/fixture-home.js";

after(closeBrowser);

const SIZES: Size[] = ["desktop", "phone"];
const THEMES: Theme[] = ["light", "dark"];

/** One line SOUS_JOIN_LOG got. */
interface Logged {
  app: string;
  folder: string;
  line: string;
}

/** The lines the join log got so far. */
const logged = (file: string): Logged[] =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((text) => JSON.parse(text) as Logged)
    : [];

/**
 * The scroll position of the window and of each element that can scroll, as one line each. It runs
 * in the page as a string, since the page's CSP allows no eval of its own.
 */
const SCROLLS = `[\`window \${window.scrollX} \${window.scrollY}\`, ...[...document.querySelectorAll("*")]
  .filter((el) => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth)
  .map((el) => \`\${el.tagName.toLowerCase()}\${el.id ? "#" + el.id : ""}.\${String(el.className?.baseVal ?? el.className).trim().split(/\\s+/).join(".")} \${el.scrollLeft} \${el.scrollTop}\`)]`;

/** The scroll positions of the page now. */
const scrolls = async (page: Page) => (await page.evaluate(SCROLLS)) as string[];

test("the member card opens beside its node or as a sheet, and its Join menu copies and joins with no scroll", async (t) => {
  const fixture = fixtureHome(t);
  const w = fixture.world;
  const logFile = join(w.dir, "join.log");
  w.env.SOUS_JOIN_LOG = logFile;
  const url = await w.serve([], fixture.here);
  // With SOUS_JOIN_LOG set, the server offers every app sous knows, so the story can pick Terminal.
  const saved = process.env.SOUS_JOIN_LOG;
  process.env.SOUS_JOIN_LOG = logFile;
  const terminal = joinApps().find((app) => app.id === "terminal");
  if (saved === undefined) delete process.env.SOUS_JOIN_LOG;
  else process.env.SOUS_JOIN_LOG = saved;
  assert.ok(terminal, "sous offers Terminal while SOUS_JOIN_LOG is set");

  for (const size of SIZES) {
    for (const theme of THEMES) {
      await t.test(`${size} in ${theme}`, async () => {
        const story = await open(new URL("/runs/r-7k2m", url).href, size, theme);
        const { page } = story;
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(url).origin });
        const node = page.locator('#canvas .node[data-member="reviewer"]');
        await node.waitFor({ state: "visible" });
        await node.click();

        const card = page.getByRole("dialog");
        await card.getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
        await page.waitForURL((address) => address.pathname === "/runs/r-7k2m/reviewer");
        // The card shows where it lands once its panel has placed it.
        await page.waitForTimeout(400);
        const box = await card.boundingBox();
        assert.ok(box, "The card has a box.");
        const viewport = page.viewportSize();
        assert.ok(viewport, "The page has a viewport.");
        if (size === "desktop") {
          const at = await node.boundingBox();
          assert.ok(at, "The node has a box.");
          const beside = box.x >= at.x + at.width - 1 || box.x + box.width <= at.x + 1;
          assert.ok(beside, `The card at x ${box.x} to ${box.x + box.width} is not beside its node at x ${at.x} to ${at.x + at.width}.`);
          assert.ok(box.y < at.y + at.height && box.y + box.height > at.y, `The card at y ${box.y} to ${box.y + box.height} is not level with its node at y ${at.y} to ${at.y + at.height}.`);
        } else {
          assert.ok(Math.abs(box.y + box.height - viewport.height) <= 2, `The sheet ends at ${box.y + box.height}, not at the foot of the ${viewport.height} high page.`);
          assert.ok(box.width >= viewport.width - 2, `The sheet is ${box.width} wide on a ${viewport.width} wide page.`);
        }
        await axe(page);

        // The Join menu opens with every scroll position as it was.
        const before = await scrolls(page);
        await card.getByRole("button", { name: "Open with" }).click();
        const menu = page.locator("#join-menu");
        await menu.waitFor({ state: "visible" });
        await page.waitForTimeout(200);
        const during = await scrolls(page);
        assert.deepEqual(
          during.filter((line) => before.some((was) => was.split(" ")[0] === line.split(" ")[0])),
          before,
          "Opening the Join menu moved a scroll position.",
        );
        await axe(page);

        // Copy command shows its toast.
        await menu.getByRole("menuitem", { name: /Copy command/ }).click();
        await page.getByText("Command copied").waitFor({ state: "visible" });
        await menu.waitFor({ state: "hidden" });

        // A pick in the menu posts the app, and the server logs it in place of opening it.
        const count = logged(logFile).length;
        await card.getByRole("button", { name: "Open with" }).click();
        await menu.getByRole("menuitem", { name: terminal.name }).click();
        await w.until("the join in the log", () => logged(logFile).length > count);
        const last = logged(logFile).at(-1);
        assert.equal(last?.app, "terminal");
        assert.match(last?.line ?? "", / join r-7k2m reviewer$/);

        await story.close();
      });
    }
  }
});

test("on a short window the member card, its Open with arrow and the Join menu stay inside the window", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve([], fixture.here);
  const story = await open(new URL("/runs/r-7k2m", url).href, "desktop", "light");
  const { page } = story;
  // 1100x640: no room beside the node at the left or the right, and little room under it.
  await page.setViewportSize({ width: 1100, height: 640 });
  const node = page.locator('#canvas .node[data-member="reviewer"]');
  await node.waitFor({ state: "visible" });
  await node.click();
  const card = page.getByRole("dialog");
  await card.getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
  await page.waitForTimeout(400);
  const box = await card.boundingBox();
  assert.ok(box, "The card has a box.");
  assert.ok(box.y >= 0 && box.y + box.height <= 640, `The card at y ${box.y} to ${box.y + box.height} runs out of the 640 high window.`);

  const arrow = card.getByRole("button", { name: "Open with" });
  await arrow.click();
  await page.locator("#join-menu").waitFor({ state: "visible" });
  const at = await arrow.boundingBox();
  assert.ok(at && at.y >= 0 && at.y + at.height <= 640, `The Open with arrow at y ${at?.y} is outside the 640 high window.`);
  const menu = await page.locator("#join-menu").boundingBox();
  assert.ok(menu && menu.y >= 0 && menu.y + menu.height <= 640, `The Join menu at y ${menu?.y} to ${menu ? menu.y + menu.height : "?"} runs out of the 640 high window.`);
  await story.close();
});
