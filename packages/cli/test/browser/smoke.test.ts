// The smoke story of the page. It starts `sous serve` in a world on the fake
// programs, with the page pnpm build makes in packages/view/dist, and opens / in Chromium at both
// sizes in both themes. Each page loads with no console error, page error or CSP violation, shows
// the Run and Build switch, shows the Build lists on Build, keeps to its width on a phone, and
// passes axe.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import { homePaths } from "../../src/home.js";
import { homeOf } from "../../src/api.js";
import { axe, closeBrowser, open, type Size, type Theme } from "../helpers/browser.js";
import { world } from "../helpers/world.js";

after(closeBrowser);

const SIZES: Size[] = ["desktop", "phone"];
const THEMES: Theme[] = ["light", "dark"];

test("the page loads, switches to Build and passes axe at both sizes in both themes", async (t) => {
  const w = world(t);
  // The story runs on a home with no run, so the page shows the shell and its placeholders.
  assert.deepEqual(homeOf(homePaths(w.home), w.projectDir).runs, []);
  const url = await w.serve();

  for (const size of SIZES) {
    for (const theme of THEMES) {
      await t.test(`${size} in ${theme}`, async () => {
        const story = await open(url, size, theme);
        const { page } = story;
        const side = page.locator("#side");

        if (size === "phone") {
          await page.locator("#topbar").waitFor({ state: "visible" });
          const width = (await page.evaluate("[document.documentElement.scrollWidth, window.innerWidth]")) as [number, number];
          assert.ok(width[0] <= width[1], `At 375 wide the page scrolls sideways: scrollWidth ${width[0]}, width ${width[1]}.`);
          await axe(page);
          await page.getByRole("button", { name: "Open the sidebar" }).click();
        } else {
          await side.waitFor({ state: "visible" });
          await axe(page);
        }

        await side.getByRole("button", { name: "Run" }).waitFor({ state: "visible" });
        const build = side.getByRole("button", { name: "Build" });
        await build.waitFor({ state: "visible" });
        await build.click();

        // Build has no page of its own, and this world has no workflow, agent, skill or MCP server,
        // so the switch shows the Build lists over Home and the address stays. On a phone the open
        // drawer hides the main area from the accessibility tree, so Home's heading is read by its tag.
        await side.getByRole("button", { name: "Workflows 0", exact: true }).waitFor({ state: "visible" });
        assert.equal(await build.getAttribute("aria-pressed"), "true");
        assert.equal(new URL(page.url()).pathname, "/");
        assert.equal(await page.locator("#main h1").textContent(), "Home");

        await story.close();
      });
    }
  }
});
