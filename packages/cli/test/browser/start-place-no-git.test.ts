// The story of Start's place choice in a project with no git commit (dynamic workflows DESIGN.md
// section 6, "On the page"). A worktree branches from the project's HEAD, so a project that is in
// no git repository, or has no commit, has none to branch from, and a run there works in the folder.
// The form says so: This folder shows pressed, A new worktree is disabled, and the hint says why.
// The run Start makes works in the folder, and its page says "Works in". It starts `sous serve` in
// a plain folder, with the page pnpm build makes, and opens /start in Chromium at 1440x900 in the
// light and the dark theme. Each screen passes axe, and each page closes with no console error,
// page error or CSP violation.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { hasCommit } from "../../src/place.js";
import { axe, closeBrowser, open, type Theme } from "../helpers/browser.js";
import { recordOf, world } from "../helpers/world.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];
const NO_COMMIT = "The project has no git commit to branch from, so the run works in this folder.";

/** The toggle `name` of Start's place choice. */
const placeToggle = (page: Page, name: string) => page.locator("#main").getByRole("group", { name: "Where it works" }).getByRole("button", { name, exact: true });

/** Whether the toggle `name` of the place choice shows pressed. */
async function pressed(page: Page, name: string): Promise<boolean> {
  return (await placeToggle(page, name).getAttribute("aria-pressed")) === "true";
}

test("Start in a project with no git commit shows This folder, and the run works there", async (t) => {
  const w = world(t);
  const plain = join(w.dir, "notes");
  mkdirSync(plain);
  assert.equal(hasCommit(plain), false, "the folder is in no git repository");
  const url = await w.serve([], plain);

  for (const theme of THEMES) {
    await t.test(`in ${theme}`, async () => {
      const story = await open(new URL("start?size=session", url).href, "desktop", theme);
      const { page } = story;
      const main = page.locator("#main");

      await placeToggle(page, "This folder").waitFor({ state: "visible" });
      assert.deepEqual([await pressed(page, "A new worktree"), await pressed(page, "This folder")], [false, true], "the form shows where the run works");
      assert.equal(await placeToggle(page, "A new worktree").isDisabled(), true, "a worktree cannot be picked");
      await main.getByText(NO_COMMIT, { exact: true }).waitFor({ state: "visible" });
      await main.getByRole("textbox", { name: "Prompt" }).fill(`Tidy the notes in ${theme}.`);
      await axe(page);

      const before = page.url();
      await main.getByRole("button", { name: "Start", exact: true }).click();
      await page.waitForURL((address) => address.href !== before && /^\/runs\/[^/]+$/.test(address.pathname));
      const id = decodeURIComponent(new URL(page.url()).pathname.split("/")[2]!);
      const record = recordOf(w, id);
      assert.equal(record.place, "folder");
      assert.equal(record.folder, plain);
      await main.locator(".meta").getByText("Works in", { exact: true }).waitFor({ state: "visible" });

      await story.close();
    });
  }
});
