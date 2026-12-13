// Takes one of the README's screenshots of the page sous serve sends, in the light and in the dark
// theme, with the Chromium of the playwright library in packages/cli (the page's browser stories
// use the same). The viewport is 1440 by 860 at a device scale factor of 2, so each file is 2880 by
// 1720. take.sh runs it at each moment of the run.
//
//   node shoot.mjs <page url> <shot> <out folder> [<run id>]
//
// <shot> is one of:
//   home  the home page, while the plan's approval waits
//   run   the run's page, with its steps on the graph and its events beside it
//   step  the run's page with the panel of the implement step open
// Each writes <shot>-light.png and <shot>-dark.png into the out folder.

import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../..");
const { chromium } = createRequire(join(REPO, "packages/cli/package.json"))("playwright");

const [url, shot, out, run] = process.argv.slice(2);
const PATHS = { home: "/", run: `/runs/${run}`, step: `/runs/${run}?step=implement` };
if (!url || !(shot in PATHS) || !out || (shot !== "home" && !run)) {
  console.error("usage: node shoot.mjs <page url> <home|run|step> <out folder> [<run id>]");
  process.exit(2);
}

/**
 * Waits until no animation or transition that ends still runs, nor is about to start, as the
 * browser stories' helper does (packages/cli/test/helpers/browser.ts). A spinner, which never
 * ends, is left out.
 */
const SETTLE = `(async () => {
  const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const marked = () => document.querySelector("[data-starting-style], [data-ending-style]") !== null;
  const ending = () => document.getAnimations().filter((each) => each.playState === "running" && each.effect?.getComputedTiming().iterations !== Infinity);
  const until = performance.now() + 5000;
  await frames();
  while (marked() && performance.now() < until) await frames();
  let quiet = 0;
  while (quiet < 2 && performance.now() < until) {
    await frames();
    const running = ending();
    if (running.length === 0 && !marked()) quiet += 1;
    else {
      quiet = 0;
      await Promise.all(running.map((each) => each.finished.catch(() => undefined)));
    }
  }
  return quiet >= 2;
})()`;

/** What each shot waits for before it is taken. */
async function ready(page) {
  if (shot === "home") {
    await page.locator(".home-needs").getByText("approve-plan", { exact: false }).first().waitFor();
    return;
  }
  await page.locator(".react-flow__node").first().waitFor();
  if (shot === "step") await page.locator(".step-pop").waitFor();
}

mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
try {
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 2, colorScheme: theme });
    context.setDefaultTimeout(30_000);
    // Join names Terminal, which every Mac has, and not the first app this machine happens to have.
    await context.addInitScript(() => {
      try {
        localStorage.setItem("sous.joinApp", "terminal");
      } catch {
        // A browser that refuses storage shows the first app it finds.
      }
    });
    const page = await context.newPage();
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    await page.goto(new URL(PATHS[shot], url).href, { waitUntil: "load" });
    await ready(page);
    await page.evaluate("document.fonts.ready.then(() => true)");
    // The graph fits itself to the canvas once it has its sizes, and the page reads the run each second.
    await page.waitForTimeout(1500);
    if (!(await page.evaluate(SETTLE))) console.error(`${shot} in ${theme}: the page kept starting animations.`);
    const file = join(out, `${shot}-${theme}.png`);
    await page.screenshot({ path: file });
    console.log(`wrote ${file}${problems.length ? `, with page errors: ${problems.join("; ")}` : ""}`);
    await context.close();
  }
} finally {
  await browser.close();
}
