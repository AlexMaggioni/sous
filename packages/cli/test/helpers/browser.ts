// The browser of the browser stories: Chromium through the playwright library, launched once per
// test file. A story opens a page at E's two sizes, 1440x900 (desktop) or 375x812 (phone), in the
// light or the dark theme. The page records each console error, page error and CSP violation, and
// the story fails when its page had any. axe(page) runs axe and fails on a serious or critical
// issue, naming each.
//
// The browsers come from PLAYWRIGHT_BROWSERS_PATH, which test/with-temp-home.mjs points at the real
// home's browser cache. With no Chromium there, the launch fails and names the command that
// installs it. A story never skips (DESIGN.md decision 14).

import assert from "node:assert/strict";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

/** The command that installs the Chromium the stories run on. */
const INSTALL = "pnpm --filter @sous-run/cli exec playwright install chromium";

const SIZES = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 375, height: 812 },
} as const;

export type Size = keyof typeof SIZES;
export type Theme = "light" | "dark";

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
export function browser(): Promise<Browser> {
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

/** How a story's page runs, beyond its size and theme. Each option is off when it is left out. */
export interface OpenOptions {
  /** The page prefers reduced motion, so a spinner stands still for a shot. */
  reducedMotion?: boolean;
  /** The page's clock stands at this time, in milliseconds since the epoch, such as FIXTURE_NOW, while its timers still run. */
  now?: number;
}

/** Opens `url` at `size` in `theme`, with `options`, and waits until it loaded. */
export async function open(url: string, size: Size, theme: Theme, options: OpenOptions = {}): Promise<Story> {
  const context: BrowserContext = await (await browser()).newContext({
    viewport: SIZES[size],
    colorScheme: theme,
    ...(options.reducedMotion ? { reducedMotion: "reduce" as const } : {}),
  });
  if (options.now !== undefined) await context.clock.setFixedTime(options.now);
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

/** Waits until no animation or transition of the page that ends still runs, nor is about to start, for a measure or a shot. */
export async function settled(page: Page): Promise<void> {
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
