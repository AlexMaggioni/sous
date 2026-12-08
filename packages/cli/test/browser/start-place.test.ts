// The story of Start's place choice (dynamic workflows DESIGN.md section 6, "On the page"). It
// starts `sous serve` in a world on the fake programs, with the page pnpm build makes, and opens
// /start in Chromium at 1440x900 in the light and the dark theme. The choice "Where it works" has
// "A new worktree" and "This folder", and shows the default pressed: the workflow's place, else a
// new worktree. A pick goes to sous serve as the start request's place, and the run's record
// works there: a session in this git project that picks This folder works in the project, and the
// workflow that says place: folder gets its own worktree on sous/<run> once A new worktree is
// picked. Each screen passes axe, and each page closes with no console error, page error or CSP
// violation.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { runOf as runView } from "../../src/api.js";
import { homePaths } from "../../src/home.js";
import { axe, closeBrowser, open, type Theme } from "../helpers/browser.js";
import { recordOf, workflowText, world } from "../helpers/world.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];

/** The toggle `name` of Start's place choice. */
const placeToggle = (page: Page, name: string) => page.locator("#main").getByRole("group", { name: "Where it works" }).getByRole("button", { name, exact: true });

/** Whether the toggle `name` of the place choice shows pressed. */
async function pressed(page: Page, name: string): Promise<boolean> {
  return (await placeToggle(page, name).getAttribute("aria-pressed")) === "true";
}

/** Clicks Start, waits for the page of the new run, and gives its id. */
async function startRun(page: Page): Promise<string> {
  const before = page.url();
  await page.locator("#main").getByRole("button", { name: "Start", exact: true }).click();
  await page.waitForURL((address) => address.href !== before && /^\/runs\/[^/]+$/.test(address.pathname));
  return decodeURIComponent(new URL(page.url()).pathname.split("/")[2]!);
}

test("Start's place choice shows the default, and the run works where the person picked", async (t) => {
  const w = world(t);
  w.workflow("notes", workflowText(["name: notes", "place: folder", "team:", "  writer:", "    to: [done]"], "Write the release notes."));
  const url = await w.serve();

  for (const theme of THEMES) {
    await t.test(`in ${theme}`, async () => {
      const story = await open(new URL("start?size=session", url).href, "desktop", theme);
      const { page } = story;
      const main = page.locator("#main");

      // A session's default is a new worktree. This folder keeps it in the project.
      await placeToggle(page, "A new worktree").waitFor({ state: "visible" });
      assert.deepEqual([await pressed(page, "A new worktree"), await pressed(page, "This folder")], [true, false]);
      await placeToggle(page, "This folder").click();
      assert.deepEqual([await pressed(page, "A new worktree"), await pressed(page, "This folder")], [false, true]);
      await main.getByRole("textbox", { name: "Prompt" }).fill(`Fix the failing date test in ${theme}.`);
      await axe(page);
      const sessionId = await startRun(page);
      const session = recordOf(w, sessionId);
      assert.equal(session.place, "folder");
      assert.equal(session.folder, w.projectDir);
      assert.equal(session.branch, undefined);
      assert.equal(runView(homePaths(w.home), sessionId)?.place, "folder", "the run's view says where it works");
      await main.locator(".meta").getByText("Works in", { exact: true }).waitFor({ state: "visible" });
      assert.doesNotMatch(await main.locator(".meta").innerText(), /\bBranch\b/, "the run's page names no branch");

      // The workflow says place: folder, so This folder shows pressed. A new worktree isolates it.
      await page.goto(new URL("start?size=workflow&workflow=notes", url).href);
      await placeToggle(page, "This folder").waitFor({ state: "visible" });
      await main.getByRole("button", { name: "Start", exact: true }).and(page.locator(":enabled")).waitFor({ state: "attached" });
      assert.deepEqual([await pressed(page, "A new worktree"), await pressed(page, "This folder")], [false, true]);
      await placeToggle(page, "A new worktree").click();
      await axe(page);
      const id = await startRun(page);
      const flow = recordOf(w, id);
      assert.equal(flow.place, "worktree");
      assert.equal(flow.branch, `sous/${id}`);
      assert.notEqual(flow.folder, w.projectDir);
      assert.equal(runView(homePaths(w.home), id)?.place, "worktree", "the run's view says where it works");
      await main.locator(".meta").getByText(`sous/${id}`, { exact: true }).waitFor({ state: "visible" });

      await story.close();
    });
  }
});
