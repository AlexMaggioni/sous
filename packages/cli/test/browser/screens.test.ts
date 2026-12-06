// The proof story of the page (PLAN.md gate 1). It starts `sous serve` on the fixture
// home (helpers/fixture-home.ts) and shoots every screen of helpers/screens.ts at 1440x900 and
// 375x812, in the light and the dark theme, with reduced motion and the clock at FIXTURE_NOW, so
// the ages read as E's. Each screen shows its data, and its page has no console error, page error
// or CSP violation.
//
// When SOUS_PROOF_DIR is set, the story also shoots mock E's screen of each, opened from its file
// at the screen's hash with E's mock control hidden. E loads its fonts from Google Fonts, so E's
// half needs the network, and the default tests leave it out. The story writes
// e/<name>-<size>-<theme>.png, page/<name>-<size>-<theme>.png and screens.md, a table with a row
// per screen and an empty notes column for the person who compares the pairs. The folder is
// SOUS_PROOF_DIR, or a temporary folder that the story removes at its end. A relative
// SOUS_PROOF_DIR is read from the repository root, as the package's test script runs in
// packages/cli, so SOUS_PROOF_DIR=docs/proof/view writes to <repo>/docs/proof/view. An absolute
// one stays as it is.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { homeOf } from "../../src/api.js";
import { homePaths } from "../../src/home.js";
import { closeBrowser, open, settled, type Size, type Story, type Theme } from "../helpers/browser.js";
import { FIXTURE_NOW, fixtureHome } from "../helpers/fixture-home.js";
import { SCREENS, type Screen } from "../helpers/screens.js";

after(closeBrowser);

const SIZES: Size[] = ["desktop", "phone"];
const THEMES: Theme[] = ["light", "dark"];

const HERE = dirname(fileURLToPath(import.meta.url));
/** The repository's root folder. */
const ROOT = resolve(HERE, "../../../..");
const MOCK = join(ROOT, "docs/features/view/mocks/e-graph-chat");
/** Mock E's page, as a file URL to put a hash after. */
const E = pathToFileURL(join(MOCK, "index.html")).href;

/**
 * Where the shots go: the proof folder the verifier names, or a temporary folder. A relative
 * SOUS_PROOF_DIR is read from the repository root, not the working directory, and an absolute one
 * stays as it is.
 */
const PROOF = process.env.SOUS_PROOF_DIR === undefined ? undefined : resolve(ROOT, process.env.SOUS_PROOF_DIR);
const OUT = PROOF ?? mkdtempSync(join(tmpdir(), "sous-screens-"));
if (PROOF === undefined) after(() => rmSync(OUT, { recursive: true, force: true }));

/** How each shot's page runs: no motion, and the clock at the fixture's now. */
const OPTIONS = { reducedMotion: true, now: FIXTURE_NOW };

/** The time a screen gets after its data and fonts, for the graph's layout and the last paint. */
const SETTLE = 300;

/** The words a shot of E fails with when its fonts came from no network. */
const NO_FONTS = "E's fonts did not load, the shot needs the network";

/**
 * Whether Newsreader, E's heading font, loaded from Google Fonts. document.fonts.check alone is
 * true when no face of the family exists at all, so a loaded face must exist too. A string, as
 * this package's TypeScript has no DOM types.
 */
const FONTS = `document.fonts.load("500 24px Newsreader").then(
  () => document.fonts.check("500 24px Newsreader") && [...document.fonts].some((face) => face.family.replace(/["']/g, "") === "Newsreader" && face.status === "loaded"),
  () => false,
)`;

/** The clock and the motion preference of a page, as [Date.now(), reduced motion]. */
const CLOCK = `[Date.now(), matchMedia("(prefers-reduced-motion: reduce)").matches]`;

/** E's screens of a Build list, which the page has no page for. */
const LISTS = ["agents", "skills", "mcp"];

/** The screen's names in mock E's control, from E's app.js, in E's order, as `run/r-7k2m`. */
function eHashes(): string[] {
  const app = readFileSync(join(MOCK, "app.js"), "utf8");
  const links = /const links = \[(.*)\];/.exec(app)?.[1];
  assert.ok(links, "E's app.js lists its screens in renderMock's links.");
  return [...links.matchAll(/\["#([^"]+)", "/g)].map((match) => match[1]!);
}

/** The file of a screen's shot, such as r-7k2m-reviewer-phone-dark.png. */
const shotFile = (screen: Screen, size: Size, theme: Theme) => `${screen.name.replaceAll("/", "-")}-${size}-${theme}.png`;

/** Waits for the screen's data, its step and its fonts, lets it settle, and shoots it into `file`, which must not be empty. */
async function shoot(story: Story, screen: Screen, file: string): Promise<void> {
  const { page } = story;
  await page.locator(screen.ready).first().waitFor({ state: "visible" });
  if (screen.step) await screen.step(page);
  await page.evaluate("document.fonts.ready.then(() => true)");
  await page.waitForTimeout(SETTLE);
  // Reduced motion keeps the fades, so a panel that opens in a step may still be fading in.
  await settled(page);
  mkdirSync(dirname(file), { recursive: true });
  await page.screenshot({ path: file });
  assert.ok(statSync(file).size > 0, `The shot ${file} is empty.`);
}

const fixture = fixtureHome({ after });
const url = await fixture.world.serve([], fixture.here);

test("every screen renders at both sizes in both themes", async (t) => {
  const screens = SCREENS(fixture);
  // The list is E's 16 screens, by E's hashes, in E's order, except E's three Build lists. The
  // page has no list pages, as the sidebar holds the lists.
  assert.deepEqual(
    screens.map((screen) => screen.hash),
    eHashes().filter((hash) => !LISTS.includes(hash)),
  );
  // Each run screen opens a run of the fixture.
  const runs = homeOf(homePaths(fixture.world.home), fixture.here).runs.map((row) => row.id);
  const opened = screens.flatMap((screen) => /^\/runs\/([^/?]+)/.exec(screen.path)?.[1] ?? []);
  assert.deepEqual(
    opened.filter((id) => !runs.includes(id)),
    [],
  );

  for (const screen of screens) {
    for (const size of SIZES) {
      for (const theme of THEMES) {
        await t.test(`${screen.name} at ${size} in ${theme}`, async () => {
          const story = await open(new URL(screen.path, url).href, size, theme, OPTIONS);
          assert.deepEqual(await story.page.evaluate(CLOCK), [FIXTURE_NOW, true], "The shot's clock stands at FIXTURE_NOW and its page prefers reduced motion.");
          await shoot(story, screen, join(OUT, "page", shotFile(screen, size, theme)));
          await story.close();
        });
      }
    }
  }
});

test("E's screens shoot with its fonts", { skip: PROOF === undefined ? "E loads its fonts over the network, so its shots run only when SOUS_PROOF_DIR is set" : false }, async (t) => {
  for (const screen of SCREENS(fixture)) {
    if (screen.hash === undefined) continue;
    for (const size of SIZES) {
      for (const theme of THEMES) {
        await t.test(`${screen.name} at ${size} in ${theme}`, async () => {
          const story = await open(`${E}#${screen.hash}`, size, theme, OPTIONS);
          await story.page.addStyleTag({ content: ".mockctl{display:none}" });
          assert.equal(await story.page.evaluate(FONTS), true, NO_FONTS);
          await shoot(story, screen, join(OUT, "e", shotFile(screen, size, theme)));
          await story.close();
        });
      }
    }
  }
});

/** A screen's path as screens.md shows it: each fixture project's dir is <its name>, since the dirs are temporary. */
function shownPath(screen: Screen): string {
  let path = screen.path;
  for (const [name, dir] of Object.entries(fixture.projects)) path = path.replaceAll(encodeURIComponent(dir), `<${name}>`);
  return path;
}

/** screens.md: a row per screen with its page path, E's hash, the four pairs of shots and an empty notes column. */
function screensMd(screens: Screen[]): string {
  const combos = SIZES.flatMap((size) => THEMES.map((theme) => [size, theme] as const));
  const lines = [
    "# The page beside mock E",
    "",
    `Each pair is E's shot and the page's, at 1440x900 (desktop) and 375x812 (phone). The page ran on the fixture home with its clock at ${new Date(FIXTURE_NOW).toISOString()} and reduced motion.`,
    "",
    `| Screen | Page | E | ${combos.map(([size, theme]) => `${size} ${theme}`).join(" | ")} | Notes |`,
    `| --- | --- | --- | ${combos.map(() => "---").join(" | ")} | --- |`,
  ];
  for (const screen of screens) {
    const pairs = combos.map(([size, theme]) => {
      const file = shotFile(screen, size, theme);
      const e = screen.hash === undefined ? "no E screen" : PROOF === undefined ? "E not shot" : `[E](e/${file})`;
      return `${e} [page](page/${file})`;
    });
    lines.push(`| ${screen.name} | \`${shownPath(screen)}\` | ${screen.hash === undefined ? "no E screen" : `#${screen.hash}`} | ${pairs.join(" | ")} |  |`);
  }
  return `${lines.join("\n")}\n`;
}

test("screens.md lists every screen", () => {
  const screens = SCREENS(fixture);
  const file = join(OUT, "screens.md");
  writeFileSync(file, screensMd(screens));

  const table = readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.startsWith("|"));
  // The head and its rule, then a row per screen.
  const rows = table.slice(2).map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
  assert.deepEqual(
    rows.map((cells) => cells[0]),
    screens.map((screen) => screen.name),
  );
  for (const [i, cells] of rows.entries()) {
    const screen = screens[i]!;
    // The screen, the page, E's hash, the four pairs and the notes.
    assert.equal(cells.length, 8, `The row of ${screen.name} has 8 cells.`);
    const links = [...cells.join(" ").matchAll(/\[(E|page)\]\(([^)]+)\)/g)].map((match) => [match[1]!, match[2]!] as const);
    const proofOfE = PROOF !== undefined && screen.hash !== undefined;
    assert.equal(links.filter(([side]) => side === "page").length, 4, `The row of ${screen.name} links the page's four shots.`);
    assert.equal(links.filter(([side]) => side === "E").length, proofOfE ? 4 : 0, `The row of ${screen.name} links E's four shots when E was shot.`);
    for (const [, link] of links) assert.ok(statSync(join(OUT, link)).size > 0, `${link} of ${screen.name} is empty.`);
  }
});
