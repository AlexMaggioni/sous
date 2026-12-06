// Gate 1's own check: the spec table names Start a run with three sizes (one session, a team of
// agents, a workflow), but screens.test.ts shoots Start only at E's default size, the workflow.
// This check shoots the two other sizes on E and on the page, at 1440x900 and 375x812, light and
// dark, with the clock at FIXTURE_NOW and reduced motion, as screens.test.ts does. It picks the
// size with a click on its button in each, and writes the pairs to docs/proof/view/gate-01/.
// Then it holds every pair, these and screens.test.ts's, to its row in gate-01-review.tsv, the
// record of a person reading it (see the comment above the review below).
//
// Run it from packages/cli through the temp-HOME wrapper:
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-01-check.ts
// E loads its fonts from Google Fonts, so the check needs the network.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Page } from "playwright";
import { browser, closeBrowser, open, type Size, type Story, type Theme } from "../../../packages/cli/test/helpers/browser.js";
import { FIXTURE_NOW, fixtureHome } from "../../../packages/cli/test/helpers/fixture-home.js";

after(closeBrowser);

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const E = pathToFileURL(join(ROOT, "docs/features/view/mocks/e-graph-chat/index.html")).href;
const OUT = join(HERE, "gate-01");
const OPTIONS = { reducedMotion: true, now: FIXTURE_NOW };
const SIZES: Size[] = ["desktop", "phone"];
const THEMES: Theme[] = ["light", "dark"];
const KINDS = [
  { file: "start-session", label: "One session", field: "Prompt" },
  { file: "start-team", label: "A team of agents", field: "Brief" },
] as const;

const FONTS = `document.fonts.load("500 24px Newsreader").then(
  () => document.fonts.check("500 24px Newsreader") && [...document.fonts].some((face) => face.family.replace(/["']/g, "") === "Newsreader" && face.status === "loaded"),
  () => false,
)`;

const fixture = fixtureHome({ after });
const url = await fixture.world.serve([], fixture.here);

/** Clicks the size's button, waits for its form, lets it settle and shoots it into `file`. */
async function shoot(story: Story, label: string, field: string, file: string): Promise<void> {
  const { page } = story;
  await page.locator('h1:text-is("Start a run")').waitFor({ state: "visible" });
  await page.locator(".qbar button").filter({ hasText: label }).first().click();
  await page.locator(`label:text-is("${field}")`).first().waitFor({ state: "visible" });
  await page.mouse.move(0, 0);
  await page.evaluate("document.fonts.ready.then(() => true)");
  await page.waitForTimeout(300);
  mkdirSync(dirname(file), { recursive: true });
  await page.screenshot({ path: file });
  assert.ok(statSync(file).size > 0, `The shot ${file} is empty.`);
}

for (const kind of KINDS) {
  for (const size of SIZES) {
    for (const theme of THEMES) {
      test(`${kind.file} on the page at ${size} in ${theme}`, async () => {
        const story = await open(new URL("/start", url).href, size, theme, OPTIONS);
        await shoot(story, kind.label, kind.field, join(OUT, "page", `${kind.file}-${size}-${theme}.png`));
        await story.close();
      });
      test(`${kind.file} on E at ${size} in ${theme}`, async () => {
        const story = await open(`${E}#start`, size, theme, OPTIONS);
        await story.page.addStyleTag({ content: ".mockctl{display:none}" });
        assert.equal(await story.page.evaluate(FONTS), true, "E's fonts did not load, the shot needs the network");
        await shoot(story, kind.label, kind.field, join(OUT, "e", `${kind.file}-${size}-${theme}.png`));
        await story.close();
      });
    }
  }
}

// The review: gate-01-review.tsv holds, for each pair of shots, the share of pixels that differed
// when a person read the pair, and what they found: "same", "named" (each difference has a
// decision or an owner-check item) or "unnamed" (a difference with no written reason). A pair
// fails when its review says unnamed, when it has no review, or when its share has moved by more
// than TOLERANCE points since, which means the screen changed and needs reading again.
// GATE01_REVIEW points at another review file, to see the check fail.
const REVIEW = process.env.GATE01_REVIEW ?? join(HERE, "gate-01-review.tsv");
// Two shots of the same screen differ by up to about 1.1 points from run to run, as text lands a
// subpixel apart (r-7k2m-reviewer-desktop-dark read 2.13, then 3.20, with the same content), so the
// tolerance sits above that and below a change a person would notice, such as a missing row.
const TOLERANCE = 1.5;
const PAIRS = [
  { e: join(HERE, "e"), page: join(HERE, "page") },
  { e: join(OUT, "e"), page: join(OUT, "page") },
];

interface Review { share: number; outcome: string; reason: string }

function readReview(): Map<string, Review> {
  const rows = new Map<string, Review>();
  for (const line of readFileSync(REVIEW, "utf8").split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [file, share, outcome, reason = ""] = line.split("\t");
    rows.set(file!, { share: Number(share), outcome: outcome!, reason });
  }
  return rows;
}

// The page script that counts the pixels whose color differs by more than 40 summed over RGB. It
// is a string, as tsx names the functions it compiles and the page has no such helper.
const SHARE = `window.share = async (a, b) => {
  const load = async (s) => {
    const image = new Image();
    image.src = "data:image/png;base64," + s;
    await image.decode();
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height).data;
  };
  const x = await load(a), y = await load(b);
  let n = 0;
  for (let i = 0; i < x.length; i += 4) {
    if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 40) n++;
  }
  return (100 * n) / (x.length / 4);
}`;

/** The share, in percent, of the pixels that differ between the two shots. */
async function share(page: Page, eFile: string, pageFile: string): Promise<number> {
  const [a, b] = [readFileSync(eFile).toString("base64"), readFileSync(pageFile).toString("base64")];
  return page.evaluate(`window.share(${JSON.stringify(a)}, ${JSON.stringify(b)})`) as Promise<number>;
}

let blank: Page | undefined;
async function comparer(): Promise<Page> {
  if (!blank) {
    const context = await (await browser()).newContext();
    blank = await context.newPage();
    await blank.setContent("<html></html>");
    await blank.evaluate(SHARE);
  }
  return blank;
}

const review = readReview();
const measured: string[] = [];
after(() => {
  // What this run measured, for the evidence and to refresh the review after a person reads again.
  writeFileSync(join(OUT, "shares.tsv"), measured.sort().join("\n") + "\n");
});

/** The E shot and the page shot of a reviewed file, from screens.test.ts's folders or this check's. */
function pairOf(file: string): { e: string; page: string } | undefined {
  for (const pair of PAIRS) {
    if (existsSync(join(pair.page, file))) return { e: join(pair.e, file), page: join(pair.page, file) };
  }
  return undefined;
}

// After the shots above, so a fresh run reads the Start pairs it has just taken.
test("every pair of shots on disk has a review row", () => {
  const missing: string[] = [];
  for (const pair of PAIRS) {
    if (!existsSync(pair.page)) continue;
    for (const file of readdirSync(pair.page).filter((name) => name.endsWith(".png"))) {
      if (existsSync(join(pair.e, file)) && !review.has(file)) missing.push(file);
    }
  }
  assert.deepEqual(missing, [], `No row in ${REVIEW} for: a person has not read these pairs.`);
});

for (const [file, row] of review) {
  test(`review of ${file}`, async () => {
    const pair = pairOf(file);
    assert.ok(pair && existsSync(pair.e), `${file}: the E shot or the page shot is missing.`);
    const value = await share(await comparer(), pair.e, pair.page);
    measured.push(`${file}\t${value.toFixed(2)}`);
    assert.ok(
      Math.abs(value - row.share) <= TOLERANCE,
      `${file} differs from E on ${value.toFixed(2)}% of its pixels, ${row.share}% when it was read: read it again.`,
    );
    assert.notEqual(row.outcome, "unnamed", `${file}: ${row.reason}`);
    assert.ok(["same", "named"].includes(row.outcome), `${file}: unknown outcome ${row.outcome}`);
  });
}
