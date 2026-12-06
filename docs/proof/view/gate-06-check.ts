// Gate 6's cases beyond a reload of one tab, in Chromium on E's fixture home:
// - the grouping and the folds the person chose show in a second tab of the same browser;
// - a group folded and then opened again stays open after a reload, beside one that stays folded;
// - Build goes back to the last Build page after a reload.
//
// Run it from packages/cli through the temp-HOME wrapper:
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-06-check.ts
// Screenshots go to docs/proof/view/gate-06/.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";
import { closeBrowser, open, type Theme } from "../../../packages/cli/test/helpers/browser.js";
import { fixtureHome } from "../../../packages/cli/test/helpers/fixture-home.js";

after(closeBrowser);

const SHOTS = join(dirname(fileURLToPath(import.meta.url)), "gate-06");
mkdirSync(SHOTS, { recursive: true });

const THEMES: Theme[] = ["light", "dark"];

async function groupHeads(page: Page): Promise<string[]> {
  return (await page.locator("#side .side-scroll .group-h").allTextContents()).map((text) => text.replace(/\s+/g, " ").trim());
}

const projectHead = (page: Page, name: string) => page.locator("#side .group-h.proj", { hasText: name });

for (const theme of THEMES) {
  test(`the sidebar's choices hold in a second tab and through reloads in ${theme}`, async (t) => {
    const fixture = fixtureHome(t);
    const url = await fixture.world.serve([], fixture.here);
    const story = await open(url, "desktop", theme);
    const { page } = story;
    const side = page.locator("#side");
    await projectHead(page, "billing-api").waitFor({ state: "visible" });
    await page.screenshot({ path: join(SHOTS, `by-project-${theme}.png`) });

    // By status, then a second tab of the same browser shows the runs by status.
    await side.getByRole("button", { name: "status", exact: true }).click();
    await side.locator(".group-h", { hasText: "Needs you" }).waitFor({ state: "visible" });
    const byStatus = await groupHeads(page);
    assert.deepEqual(
      byStatus.map((head) => head.replace(/ \d+$/, "")),
      ["Needs you", "Running", "Finished"],
    );
    await page.screenshot({ path: join(SHOTS, `by-status-${theme}.png`) });
    const second = await page.context().newPage();
    await second.goto(url, { waitUntil: "load" });
    await second.locator("#side .group-h", { hasText: "Needs you" }).waitFor({ state: "visible" });
    assert.deepEqual(await groupHeads(second), byStatus, "A second tab groups by status.");
    assert.equal(await second.locator("#side").getByRole("button", { name: "status", exact: true }).getAttribute("aria-pressed"), "true");
    console.log(`${theme}: second tab groups by status: ${byStatus.join(" | ")}`);

    // By project: fold billing-api and web, open web again, and reload.
    await side.getByRole("button", { name: "project", exact: true }).click();
    await projectHead(page, "billing-api").click();
    await projectHead(page, "web").click();
    assert.equal(await projectHead(page, "web").getAttribute("aria-expanded"), "false");
    await projectHead(page, "web").click();
    assert.equal(await projectHead(page, "web").getAttribute("aria-expanded"), "true");
    await page.reload({ waitUntil: "load" });
    await projectHead(page, "billing-api").waitFor({ state: "visible" });
    assert.equal(await projectHead(page, "billing-api").getAttribute("aria-expanded"), "false", "billing-api stays folded after a reload.");
    assert.equal(await projectHead(page, "web").getAttribute("aria-expanded"), "true", "web, opened again, stays open after a reload.");
    assert.equal(await projectHead(page, "sous").getAttribute("aria-expanded"), "true", "sous, never folded, is open.");
    await page.screenshot({ path: join(SHOTS, `folded-after-reload-${theme}.png`) });

    // The second tab, reloaded, groups by project with the same folds.
    await second.reload({ waitUntil: "load" });
    await projectHead(second, "billing-api").waitFor({ state: "visible" });
    assert.equal(await projectHead(second, "billing-api").getAttribute("aria-expanded"), "false", "The second tab shows billing-api folded.");
    assert.equal(await projectHead(second, "web").getAttribute("aria-expanded"), "true", "The second tab shows web open.");
    console.log(`${theme}: after reloads, billing-api folded and web open in both tabs`);
    await second.close();

    // Build goes back to the last Build page after a reload.
    await side.getByRole("button", { name: "Build", exact: true }).click();
    await page.waitForURL((address) => address.pathname === "/workflows");
    await side.getByRole("link", { name: "Skills" }).click();
    await page.waitForURL((address) => address.pathname === "/skills");
    await side.getByRole("button", { name: "Run", exact: true }).click();
    await page.waitForURL((address) => address.pathname === "/");
    await page.reload({ waitUntil: "load" });
    await side.getByRole("button", { name: "Build", exact: true }).click();
    await page.waitForURL((address) => address.pathname === "/skills");
    assert.equal(await side.getByRole("button", { name: "Build", exact: true }).getAttribute("aria-pressed"), "true");
    await page.screenshot({ path: join(SHOTS, `build-${theme}.png`) });
    console.log(`${theme}: Build went back to /skills after a reload`);

    await story.close();
  });
}
