// The browser of the page's browser stories: Chromium through the playwright library, launched once
// per test file. A story opens a page of the world's server at two sizes, 1440x900 (desktop) or
// 375x812 (phone), in the light or the dark theme. The page records each console error, page error
// and CSP violation, and the story fails when its page had any. axe(page) runs axe and fails on a
// serious or critical issue, naming each. Adapted from the old page's helper in packages/cli.
//
// The browsers come from PLAYWRIGHT_BROWSERS_PATH, which test/with-temp-home.mjs points at the real
// home's browser cache. With no Chromium there, the launch fails and names the command that
// installs it. The page is the one pnpm build makes in packages/view2/dist. A story never skips.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import type { World } from "./world.js";

const HERE = dirname(fileURLToPath(import.meta.url));

/** The command that installs the Chromium the stories run on. */
const INSTALL = "pnpm --filter @sous-run/cli2 exec playwright install chromium";

const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 375, height: 812 },
} as const;

export type Size = keyof typeof VIEWPORTS;
export type Theme = "light" | "dark";

export const SIZES: Size[] = ["desktop", "phone"];
export const THEMES: Theme[] = ["light", "dark"];

/** A page of a story, and what went wrong on it so far. */
export interface Story {
  page: Page;
  /** Each console error, page error and CSP violation, in the order they came. */
  problems: string[];
  /** Fails when the page had a problem, naming each, and closes the page's context. */
  close(): Promise<void>;
}

/** Tells the test of each CSP violation through the console, from before the page's first script runs. */
const CSP_LISTENER = `document.addEventListener("securitypolicyviolation", (event) => {
  window.__sousCsp(event.violatedDirective + " blocked " + (event.blockedURI || "inline") + (event.sample ? " (" + event.sample + ")" : ""));
});`;

let launched: Promise<Browser> | undefined;

/** Chromium, launched on the first call. With no Chromium, the error names the install command. */
function browser(): Promise<Browser> {
  launched ??= chromium.launch().catch((error: Error) => {
    launched = undefined;
    throw new Error(`Chromium did not start. Install it with: ${INSTALL}\n${error.message}`);
  });
  return launched;
}

/** Closes Chromium, when a story launched it. */
export async function closeBrowser(): Promise<void> {
  const open = launched;
  launched = undefined;
  if (open) await (await open).close();
}

/**
 * The address of the page the world's server sends. It fails when no server runs, or when the
 * page is not built, as serve.ts takes the page from packages/cli2/view, else packages/view2/dist.
 */
export function pageOf(w: World): string {
  const built = [resolve(HERE, "../../view"), resolve(HERE, "../../../view2/dist")].some((folder) => existsSync(join(folder, "index.html")));
  assert.ok(built, "The page is not built. Run pnpm build.");
  const server = w.server();
  assert.ok(server, `No server runs for ${w.home}.`);
  return server.url;
}

/**
 * Opens `url` at `size` in `theme`, and waits until it loaded. With `clock`, the page runs on
 * Playwright's clock, whose time flows as it does until the story moves it on with fastForward.
 */
export async function open(url: string, size: Size, theme: Theme, options: { clock?: boolean } = {}): Promise<Story> {
  const context: BrowserContext = await (await browser()).newContext({ viewport: VIEWPORTS[size], colorScheme: theme });
  if (options.clock) await context.clock.install();
  // A step that waits fails in 10 seconds, so a missing part names itself well within the test's time.
  context.setDefaultTimeout(10_000);
  const problems: string[] = [];
  await context.exposeBinding("__sousCsp", (_source, text: string) => void problems.push(`CSP violation: ${text}`));
  await context.addInitScript(CSP_LISTENER);
  const page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console error: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  await page.goto(url, { waitUntil: "load" });
  return {
    page,
    problems,
    async close() {
      await context.close();
      assert.deepEqual(problems, [], `The page at ${size} in ${theme} had problems:\n${problems.join("\n")}`);
    },
  };
}

/** Runs `story` as a subtest at each size in each theme. */
export async function atEach(t: TestContext, story: (size: Size, theme: Theme) => Promise<void>): Promise<void> {
  for (const size of SIZES) {
    for (const theme of THEMES) await t.test(`${size} in ${theme}`, () => story(size, theme));
  }
}

/** Fails when the page scrolls sideways, as it must not at 375 wide. */
export async function keepsWidth(page: Page): Promise<void> {
  const [scroll, width] = (await page.evaluate("[document.documentElement.scrollWidth, window.innerWidth]")) as [number, number];
  assert.ok(scroll <= width, `The page at ${page.url()} scrolls sideways: scrollWidth ${scroll}, width ${width}.`);
}

/**
 * Waits until the page is still, and says whether it got there within 5 seconds. First it waits
 * until Base UI marks no part as starting or ending (data-starting-style, data-ending-style), as a
 * part's transition starts only once that mark goes. Then it counts the animations and transitions
 * that end and still run, two frames apart, waiting for each it finds, and is done once two counts
 * in a row find none and no mark. A loop that runs forever, such as a spinner, never ends and is
 * left out. A string, as this package's TypeScript has no DOM types.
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

/** Waits until no animation or transition of the page that ends still runs, nor is about to start. */
async function settled(page: Page): Promise<void> {
  assert.ok(await page.evaluate(SETTLE), `The page at ${page.url()} kept starting animations.`);
}

/**
 * Runs axe on the page once its transitions have ended, and fails on each serious or critical
 * issue, naming it and where it is. A panel that still fades in would read as low contrast.
 */
export async function axe(page: Page): Promise<void> {
  await settled(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  const bad = violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => `${violation.impact} ${violation.id}: ${violation.help} at ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
  assert.deepEqual(bad, [], `axe found serious or critical issues on ${page.url()}:\n${bad.join("\n")}`);
}
