// The story of a helper's card in a session run (dynamic workflows DESIGN.md section 6). A session
// has no team graph, so its canvas holds the solo card. A click on a helper's name in the thread
// opens the helper's card beside the solo card, on screen and fully shown, at 1440x900 in the light
// and the dark theme. It runs on the fixture home (helpers/fixture-home.ts), whose helper explore
// moves from r-7k2m to the session r-6e0b, a lead with a helper as story 1 has. Each screen passes
// axe, and each page closes with no console error, page error or CSP violation.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import { homePaths } from "../../src/home.js";
import { runPaths, updateRecord } from "../../src/store.js";
import { axe, closeBrowser, open, settled, type Theme } from "../helpers/browser.js";
import { fixtureHome } from "../helpers/fixture-home.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];
const SESSION = "r-6e0b";
const HELPER = "r-7k2m-h1";

// The card's box and the opacity it shows at, its own times each of its holders', read in the page.
// A string, as this package's TypeScript has no DOM types.
const CARD = `(() => {
  const card = document.querySelector('[role="dialog"]');
  if (!card) return null;
  const box = card.getBoundingClientRect();
  let opacity = 1;
  for (let each = card; each; each = each.parentElement) opacity *= Number(getComputedStyle(each).opacity);
  return { x: box.x, y: box.y, width: box.width, height: box.height, opacity };
})()`;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
}

test("a helper's card opens on screen from the thread of a session run", async (t) => {
  const fixture = fixtureHome(t);
  const w = fixture.world;
  const home = homePaths(w.home);
  updateRecord(runPaths(home, "r-7k2m"), (record) => delete record.helpers);
  updateRecord(runPaths(home, HELPER), (record) => (record.parent = { run: SESSION, member: "agent", name: "explore" }));
  updateRecord(runPaths(home, SESSION), (record) => (record.helpers = [{ id: HELPER, name: "explore", member: "agent", delivered: record.endedAt! }]));
  const url = await w.serve([], fixture.here);

  for (const theme of THEMES) {
    await t.test(`in ${theme}`, async () => {
      const story = await open(new URL(`/runs/${SESSION}`, url).href, "desktop", theme);
      const { page } = story;
      await page.locator("#canvas-wrap .solo").waitFor({ state: "visible" });
      await page.locator(`#pane button.who[data-helper="${HELPER}"]`).click();

      const card = page.getByRole("dialog");
      await card.getByText("helper of agent", { exact: true }).waitFor({ state: "attached" });
      assert.equal(await card.locator("dd.mono").filter({ hasText: HELPER }).count(), 1, "the card is the helper's");
      await settled(page);
      const box = (await page.evaluate(CARD)) as Box;
      assert.equal(box.opacity, 1, `the card shows once it has grown in: ${JSON.stringify(box)}`);
      const view = page.viewportSize()!;
      assert.ok(box.width > 0 && box.height > 0, `the card has a size: ${JSON.stringify(box)}`);
      assert.ok(box.x > 0 && box.y > 0, `the card sits beside the solo card, not at 0,0: ${JSON.stringify(box)}`);
      assert.ok(box.x + box.width <= view.width && box.y + box.height <= view.height, `the card is inside the window: ${JSON.stringify(box)}`);
      await axe(page);

      await story.close();
    });
  }
});
