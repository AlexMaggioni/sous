// The story of a helper run's head (dynamic workflows DESIGN.md section 6). The head's line "Started
// by <member> in run <id>: <why>" and the label "Workflow <name>, made for this run" each read as
// one line of text. Each span of the head's meta is a flex box (style.css .meta > span), so each
// node in it is an item of its own, with a gap between items: these two spans hold one inner span,
// so the flex box has a single item and the text flows as a sentence. It runs on the fixture home
// (helpers/fixture-home.ts), whose helper r-7k2m-h1 gets a long why and a workflow made for the
// run, at 1440x900 in the light and the dark theme. Each screen passes axe, and each page closes
// with no console error, page error or CSP violation.

import assert from "node:assert/strict";
import { join } from "node:path";
import { after, test } from "node:test";
import { homePaths } from "../../src/home.js";
import { runPaths, updateRecord } from "../../src/store.js";
import { axe, closeBrowser, open, type Theme } from "../helpers/browser.js";
import { fixtureHome } from "../helpers/fixture-home.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];
const HELPER = "r-7k2m-h1";
const WHY = "Map where invoices are listed and filtered, and whether the project has CSV code.";

// Each span of the head's meta: its text, and its flex items, the element and text children that
// show. A string, as this package's TypeScript has no DOM types.
const META = `[...document.querySelectorAll(".meta > span")].map((span) => ({
  text: span.textContent,
  items: [...span.childNodes].filter((node) => node.nodeType === Node.ELEMENT_NODE || node.textContent.trim() !== "").length,
}))`;

interface MetaSpan {
  text: string;
  items: number;
}

test("a helper run's head shows its starter's line and its made workflow as one flex item each", async (t) => {
  const fixture = fixtureHome(t);
  const w = fixture.world;
  const made = join(w.dir, "made", "fix-loop.md");
  updateRecord(runPaths(homePaths(w.home), HELPER), (record) => {
    record.parent = { ...record.parent!, why: WHY };
    record.workflow = { name: "fix-loop", file: made };
  });
  const url = await w.serve([], fixture.here);

  for (const theme of THEMES) {
    await t.test(`in ${theme}`, async () => {
      const story = await open(new URL(`/runs/${HELPER}`, url).href, "desktop", theme);
      const { page } = story;
      await page.locator(".meta").getByText(WHY, { exact: false }).waitFor({ state: "visible" });
      const spans = (await page.evaluate(META)) as MetaSpan[];
      const started = spans.find((span) => span.text.startsWith("Started by"));
      const what = spans.find((span) => span.text.startsWith("Workflow"));
      assert.deepEqual(
        [started, what],
        [
          { text: `Started by implementer in run r-7k2m: ${WHY}`, items: 1 },
          { text: "Workflow fix-loop, made for this run", items: 1 },
        ],
      );
      await axe(page);
      await story.close();
    });
  }
});
