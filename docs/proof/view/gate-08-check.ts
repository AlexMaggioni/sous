// Gate 8's extra checks, beyond the repository's tests. Run from packages/cli:
//
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-08-check.ts
//
// 1. A whole good line sets the avatar everywhere the page draws the agent. The fixture home's
//    reviewer has E's line `avatar: { shape: hex, color: lavender }`, and its pick from the name
//    is a teal drop, so a lavender hex anywhere shows the line won. The check reads the avatar on
//    the agent page, the Build sidebar row, the agents list, the skill page's Used by chip, the
//    home's needs card, the run's graph node, its thread message, a "to" chip, the box's
//    recipient chip, the @ list and the member card, and again after a reload. build-pages.test.ts
//    covers decision 106's places with a half-bad line; this check adds the box, the @ list, the
//    card, the chips and the home for a whole line.
// 2. sous check names a bad shape, a line with both keys bad, and a Codex file's bad color, each
//    with exit 1, and says a good file is fine with exit 0.
//
// Each test starts its own sous serve on port 0 on a temporary HOME, and stops it at its end.
// Screenshots go to docs/proof/view/gate-08/.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import type { Locator, Page } from "playwright";
import { pickAvatar } from "../../../packages/cli/src/avatar.js";
import { closeBrowser, open } from "../../../packages/cli/test/helpers/browser.js";
import { fixtureHome } from "../../../packages/cli/test/helpers/fixture-home.js";
import { world } from "../../../packages/cli/test/helpers/world.js";

after(closeBrowser);

const SHOTS = resolve(import.meta.dirname, "gate-08");
mkdirSync(SHOTS, { recursive: true });

const COLORS = "sage, lavender, teal, rose, olive, sand, slate, stone";
const SHAPES = "circle, square, hex, blob, drop";

/** An avatar as an svg.av draws it: its g's fill and the shapes inside the g. */
async function drawn(svg: Locator): Promise<{ fill: string | null; shape: string }> {
  await svg.waitFor({ state: "visible" });
  const g = svg.locator(":scope > g");
  return { fill: await g.getAttribute("fill"), shape: await g.innerHTML() };
}

/** Every place the page draws reviewer, each as [place, the svg.av there]. */
async function reviewerPlaces(page: Page, url: string): Promise<Array<[string, { fill: string | null; shape: string }]>> {
  const seen: Array<[string, { fill: string | null; shape: string }]> = [];
  const go = (path: string) => page.goto(new URL(path, url).href);

  await go("/agents/reviewer?project=~");
  const main = page.locator("#main");
  await main.getByRole("heading", { level: 1, name: "reviewer" }).waitFor({ state: "visible" });
  seen.push(["the agent page's head", await drawn(main.locator(".head svg.av"))]);
  seen.push(["the Build sidebar's row", await drawn(page.locator('#side a.nav-item[href="/agents/reviewer?project=~"] svg.av'))]);
  await page.screenshot({ path: join(SHOTS, "agent-page.png") });

  await go("/agents");
  seen.push(["the agents list's row", await drawn(main.locator('a.row[href="/agents/reviewer?project=~"] svg.av'))]);

  await go("/skills/reviewing?project=~");
  seen.push(["the skill page's Used by chip", await drawn(main.getByRole("link", { name: "reviewer" }).locator("svg.av"))]);

  await go("/");
  const needs = main.locator(".needs svg.av, [class*=need] svg.av").first();
  seen.push(["the home's needs card", await drawn(needs)]);
  await page.screenshot({ path: join(SHOTS, "home.png") });

  await go("/runs/r-7k2m");
  seen.push(["the run's graph node", await drawn(page.locator('#canvas .node[data-member="reviewer"] svg.av'))]);
  seen.push(["the thread's message from reviewer", await drawn(page.locator('#pane .msg[data-route^="reviewer>"] .av-b svg.av').first())]);
  seen.push(['a "to" chip naming reviewer', await drawn(page.locator("#pane .tochip", { hasText: "reviewer" }).first().locator("svg.av"))]);
  seen.push(["the box's recipient chip", await drawn(page.locator("#composer .rchip", { hasText: "reviewer" }).locator("svg.av"))]);
  await page.screenshot({ path: join(SHOTS, "run-r-7k2m.png") });

  await go("/runs/r-3f9a");
  const message = page.getByRole("textbox", { name: "Message" });
  await message.click();
  await page.keyboard.type("@");
  const menu = page.locator(".menu.mention");
  await menu.waitFor({ state: "visible" });
  seen.push(["the @ list's reviewer", await drawn(menu.locator("button", { hasText: "@reviewer" }).locator("svg.av"))]);
  await page.screenshot({ path: join(SHOTS, "mention-list.png") });
  await page.keyboard.press("Escape");

  await go("/runs/r-7k2m/reviewer");
  const card = page.getByRole("dialog", { name: "reviewer" });
  await card.waitFor({ state: "visible" });
  seen.push(["the member card", await drawn(card.locator("svg.av").first())]);
  await page.screenshot({ path: join(SHOTS, "member-card.png") });
  return seen;
}

test("reviewer's whole avatar line shows the same lavender hex everywhere the page draws reviewer, also after a reload", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve([], fixture.here);
  const pick = pickAvatar("reviewer");
  assert.notEqual(pick.shape, "hex", "reviewer's pick is not the line's hex, so a hex shows the line won");
  assert.notEqual(pick.color, "lavender", "reviewer's pick is not the line's lavender");

  const story = await open(url, "desktop", "light");
  const first = await reviewerPlaces(story.page, url);
  const head = first[0]![1];
  assert.equal(head.fill, "var(--av-lavender)", "the agent page draws the line's lavender");
  assert.match(head.shape, /^<path d="M12 1\.9l8\.8 5\.05v10\.1L12 22\.1/, "the agent page draws the line's hex");
  for (const [place, avatar] of first) {
    console.log(`reviewer in ${place}: ${avatar.fill} ${avatar.shape.slice(0, 40)}`);
    assert.deepEqual(avatar, head, `${place} draws reviewer's line, as the agent page does`);
  }
  await story.page.reload({ waitUntil: "load" });
  const again = await reviewerPlaces(story.page, url);
  assert.deepEqual(again, first, "each place draws the same avatar after a reload");
  await story.close();
});

test("sous check names a bad shape, a line with both keys bad and a Codex file's bad color, and says a good file is fine", async (t) => {
  const w = world(t);
  w.agent("etcher", "---\nname: etcher\navatar: { shape: star, color: teal }\n---\nYou etch.\n");
  w.agent("carver", "---\nname: carver\navatar: { shape: star, color: pink }\n---\nYou carve.\n");
  w.agent("gilder", 'developer_instructions = "You gild."\navatar = { shape = "drop", color = "gold" }\n', "codex");
  w.agent("inker", "---\nname: inker\navatar: { shape: hex, color: teal }\n---\nYou ink.\n");
  const claude = (name: string) => join(w.projectDir, ".claude", "agents", `${name}.md`);

  const cases: Array<[string, number, string[]]> = [
    ["etcher", 1, [`${claude("etcher")}: avatar shape "star" is not one of ${SHAPES}.`]],
    ["carver", 1, [`${claude("carver")}: avatar shape "star" is not one of ${SHAPES}. avatar color "pink" is not one of ${COLORS}.`]],
    ["gilder", 1, [`${join(w.projectDir, ".codex", "agents", "gilder.toml")}: avatar color "gold" is not one of ${COLORS}.`]],
    ["inker", 0, [`${claude("inker")} is fine.`]],
  ];
  for (const [name, code, lines] of cases) {
    const result = await w.sous("check", name);
    const out = result.stdout + result.stderr;
    console.log(`$ sous check ${name}\n${out.trim()}\nexit ${result.code}`);
    assert.equal(result.code, code, `sous check ${name} exits ${code}: ${out}`);
    for (const line of lines) assert.ok(out.includes(line), `sous check ${name} says: ${line}\n${out}`);
  }
});
