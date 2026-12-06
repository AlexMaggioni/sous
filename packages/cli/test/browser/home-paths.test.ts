// The home folder's paths on the served page (stage 6, F6 and F12). It starts `sous serve
// --new-page` on the fixture home (helpers/fixture-home.ts), whose projects sit under the server's
// HOME, as E's ~/code/<project> do. A path under HOME reads "~/...": r-2b7e's Works in at 375 keeps
// its label on one line and shows ~/code/web, its meta stays one row at 1440, and the workflow
// page's file reads ~/... and wraps inside 375. The workflow page's Start fields stack each label
// above its full-width input, as E's do.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { runOf } from "../../src/api.js";
import { homePaths } from "../../src/home.js";
import { closeBrowser, open, type Size } from "../helpers/browser.js";
import { FIXTURE_NOW, fixtureHome } from "../helpers/fixture-home.js";

after(closeBrowser);

const fixture = fixtureHome({ after });
const url = await fixture.world.serve(["--new-page"], fixture.here);

/** How each page runs: no motion, and the clock at the fixture's now. */
const OPTIONS = { reducedMotion: true, now: FIXTURE_NOW };

/** "~" and what follows the fixture's HOME in `path`, which lies under it. */
function tilde(path: string): string {
  assert.ok(path.startsWith(`${fixture.user}/`), `${path} lies under the fixture's HOME ${fixture.user}`);
  return `~${path.slice(fixture.user.length)}`;
}

/** Opens `path` of the served page at `size` in the light theme. */
const openAt = (path: string, size: Size) => open(new URL(path, url).href, size, "light", OPTIONS);

/**
 * The line boxes the text of the element `find` gives takes, as the distinct tops of a range's
 * rects, with its rect's right edge and the window's width. `find` is a JavaScript expression,
 * since the code runs in the page as a string, as this package's TypeScript has no DOM types.
 */
async function linesOf(page: Page, find: string): Promise<{ text: string; lines: number; right: number; width: number }> {
  return (await page.evaluate(`(() => {
    const el = ${find};
    const range = document.createRange();
    range.selectNodeContents(el);
    const tops = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
    return { text: el.textContent, lines: tops.size, right: el.getBoundingClientRect().right, width: document.documentElement.clientWidth };
  })()`)) as { text: string; lines: number; right: number; width: number };
}

/** The run head's Works in item of the meta, for page.locator. */
const WORKS_IN = '.run-top .meta > span:has(> span:text-is("Works in"))';

/** The same item, found in the page: the meta's item whose first span says Works in. */
const WORKS_IN_JS = `[...document.querySelectorAll(".run-top .meta > span")].find((item) => item.querySelector(":scope > span")?.textContent.trim() === "Works in")`;

test("on r-2b7e at 375, Works in stays on one line and its folder reads ~/code/web", async () => {
  const story = await openAt("/runs/r-2b7e", "phone");
  const { page } = story;
  await page.locator(WORKS_IN).waitFor({ state: "visible" });
  const label = await linesOf(page, `${WORKS_IN_JS}.querySelector(":scope > span")`);
  const folder = await linesOf(page, `${WORKS_IN_JS}.querySelector(":scope > b")`);
  await story.close();
  assert.equal(label.text.trim(), "Works in");
  assert.equal(label.lines, 1, "the Works in label takes one line");
  // r-2b7e works in the web project's folder, as GET /api/runs/r-2b7e names it whole.
  const run = runOf(homePaths(fixture.world.home), "r-2b7e");
  assert.equal(run?.folder, fixture.projects.web);
  assert.equal(folder.text, tilde(fixture.projects.web));
  assert.equal(folder.text, "~/code/web");
  assert.ok(folder.right <= folder.width, `the folder ends at ${folder.right}, inside ${folder.width}`);
});

test("on r-2b7e at 1440, the run head's meta is one row", async () => {
  const story = await openAt("/runs/r-2b7e", "desktop");
  const { page } = story;
  await page.locator(WORKS_IN).waitFor({ state: "visible" });
  const tops = (await page.evaluate(`[...document.querySelectorAll(".run-top .meta > span")]
    .filter((el) => el.getClientRects().length > 0)
    .map((el) => Math.round(el.getBoundingClientRect().top))`)) as number[];
  await story.close();
  assert.ok(tops.length >= 4, `the meta shows its items: ${tops.length}`);
  // A mono item sits a pixel off the others in its row, and a second row starts a line, about 24
  // px, lower. So the items share one row while their tops lie within half a line of each other.
  const spread = Math.max(...tops) - Math.min(...tops);
  assert.ok(spread < 12, `the meta's items sit on one row, at the tops ${tops.join(", ")}`);
});

/** The workflow page of implement-ticket, as its sidebar row links it. */
const WORKFLOW = `/workflows/implement-ticket?project=${encodeURIComponent(fixture.projects["billing-api"])}`;

/** The workflow page's file, the first mono item of its meta. */
const FILE = ".run-top .meta > span.mono";

test("on the workflow page at 375, the file reads ~/... and wraps inside the window", async () => {
  const story = await openAt(WORKFLOW, "phone");
  const { page } = story;
  await page.locator(FILE).first().waitFor({ state: "visible" });
  const file = await linesOf(page, `document.querySelector(${JSON.stringify(FILE)})`);
  await story.close();
  const whole = `${fixture.projects["billing-api"]}/.sous/workflows/implement-ticket.md`;
  assert.equal(file.text, tilde(whole));
  assert.equal(file.text, "~/code/billing-api/.sous/workflows/implement-ticket.md");
  assert.ok(file.right <= file.width, `the file ends at ${file.right}, inside ${file.width}`);
});

test("on the workflow page at 1440, each Start input sits under its label at the field's full width", async () => {
  const story = await openAt(WORKFLOW, "desktop");
  const { page } = story;
  await page.locator("#wf-start input").first().waitFor({ state: "visible" });
  const fields = (await page.evaluate(`[...document.querySelectorAll("#wf-start .field")]
    .filter((field) => field.querySelector("input"))
    .map((field) => {
      const box = field.getBoundingClientRect();
      const label = field.querySelector("label").getBoundingClientRect();
      const input = field.querySelector("input").getBoundingClientRect();
      const style = getComputedStyle(field);
      const inner = box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return { name: field.querySelector("label").textContent.trim(), under: input.top >= label.bottom, left: Math.abs(input.left - label.left), gap: Math.abs(input.width - inner), hints: field.querySelectorAll(".hint").length };
    })`)) as Array<{ name: string; under: boolean; left: number; gap: number; hints: number }>;
  await story.close();
  assert.deepEqual(
    fields.map((field) => field.name),
    ["ticket required", "test"],
  );
  for (const field of fields) {
    assert.ok(field.under, `${field.name}'s input sits under its label`);
    assert.ok(field.left < 1, `${field.name}'s input starts where its label does, ${field.left} px apart`);
    assert.ok(field.gap < 1, `${field.name}'s input takes the field's width, ${field.gap} px short`);
    assert.equal(field.hints, 0, `${field.name} has no hint line`);
  }
});
