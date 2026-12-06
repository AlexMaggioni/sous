// How a message's text sits in the thread, on the fixture's runs at 1440x900 in the light theme.
// E prints a message's text with white-space: pre-wrap, so a Markdown heading is a line at the
// text's own size, and a blank line is one empty line. The page keeps that look: a heading in a
// message is the message's size in bold, two blocks sit one empty line apart, and a list adds no
// space under it. A pending approval's draft is the draft's text as written, as Home's card shows it.
// Blocks with no blank line between them in the source touch, and a list's first line starts at the
// paragraph's left edge with its marker, as r-7k2m's reviewer message shows.
//
// The file opens one world, E's fixture home with one more message on r-3f9a, and serves it once.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { appendMessage } from "../../src/store.js";
import { closeBrowser, open, type Story } from "../helpers/browser.js";
import { fixtureHome } from "../helpers/fixture-home.js";
import { runOf } from "../helpers/world.js";

/** What the world's end runs, once every test is done. */
const ends: Array<() => void | Promise<void>> = [];
after(async () => {
  for (const end of ends.reverse()) await end();
  await closeBrowser();
});

const HEADING = "Retry queue";
const FIRST = "The queue is in src/webhooks/retry.ts.";
const SECOND = "It backs off 1, 4, 16, 64 and 256 seconds.";
const AFTER_LIST = "The test covers the dead state.";
const SAID = `## ${HEADING}\n\n${FIRST}\n\n${SECOND}\n\n- dead after five tries\n- logged once\n\n${AFTER_LIST}`;

/** Where each block of the element `selector` sits, with that element's font size and line height. A string, as this package's TypeScript has no DOM types. */
const blocksOf = (selector: string) => `(() => {
  const box = document.querySelector(${JSON.stringify(selector)});
  if (!box) return null;
  const style = getComputedStyle(box);
  const blocks = [...box.querySelectorAll("p, h1, h2, h3, h4, h5, h6, ul, ol")].map((block) => {
    const rect = block.getBoundingClientRect();
    const own = getComputedStyle(block);
    return { tag: block.tagName.toLowerCase(), text: block.textContent, top: rect.top, bottom: rect.bottom, size: parseFloat(own.fontSize), weight: Number(own.fontWeight) };
  });
  return { size: parseFloat(style.fontSize), line: parseFloat(style.lineHeight), blocks };
})()`;

interface Block {
  tag: string;
  text: string;
  top: number;
  bottom: number;
  size: number;
  weight: number;
}
interface Blocks {
  size: number;
  line: number;
  blocks: Block[];
}

async function measure(page: Page, selector: string): Promise<Blocks> {
  const found = (await page.evaluate(blocksOf(selector))) as Blocks | null;
  assert.ok(found, `The page has ${selector}.`);
  return found;
}

/** The block whose text starts with `text`. */
function blockOf(found: Blocks, text: string): Block {
  const block = found.blocks.find((each) => each.text.startsWith(text));
  assert.ok(block, `A block starts with "${text}": ${JSON.stringify(found.blocks.map((each) => each.text))}`);
  return block;
}

/** Fails unless `below` starts one empty line under `above`, as a blank line of E's pre-wrap text. */
function oneLineApart(found: Blocks, above: Block, below: Block, what: string): void {
  const gap = below.top - above.bottom;
  assert.ok(Math.abs(gap - found.line) <= 0.5, `${what} sit ${gap} px apart, not one line of ${found.line} px.`);
}

let served: Promise<string> | undefined;

/** The address of `sous serve --new-page` on E's fixture home, with SAID from r-3f9a's implementer to its reviewer. */
function server(): Promise<string> {
  served ??= (async () => {
    const fixture = fixtureHome({ after: (end) => void ends.push(end) });
    appendMessage(runOf(fixture.world, "r-3f9a"), "implementer", "reviewer", SAID);
    return fixture.world.serve(["--new-page"], fixture.here);
  })();
  return served;
}

/** Opens r-3f9a's thread at 1440x900 in light, marks SAID's text box data-said, and measures it. */
async function openSaid(): Promise<{ story: Story; said: Blocks }> {
  const story = await open(new URL("/runs/r-3f9a", await server()).href, "desktop", "light");
  const { page } = story;
  await page.locator("#pane .msg", { hasText: FIRST }).waitFor({ state: "visible" });
  await page.evaluate(`[...document.querySelectorAll("#pane .mt")].find((mt) => mt.textContent.includes(${JSON.stringify(FIRST)}))?.setAttribute("data-said", "")`);
  return { story, said: await measure(page, "[data-said]") };
}

test("a heading in a message is the message's own size, in bold", async () => {
  const { story, said } = await openSaid();
  const heading = blockOf(said, HEADING);
  assert.equal(heading.size, said.size, `The heading is ${heading.size} px, the message ${said.size} px.`);
  assert.ok(heading.weight >= 600, `The heading's weight is ${heading.weight}, not bold.`);
  await story.close();
});

test("two blocks of a message sit one empty line apart, and a list adds nothing under it", async () => {
  const { story, said } = await openSaid();
  oneLineApart(said, blockOf(said, FIRST), blockOf(said, SECOND), "Two paragraphs");
  oneLineApart(said, blockOf(said, HEADING), blockOf(said, FIRST), "The heading and the paragraph under it");
  const list = said.blocks.find((block) => block.tag === "ul");
  assert.ok(list, "The message has its list.");
  oneLineApart(said, list, blockOf(said, AFTER_LIST), "The list and the paragraph under it");
  await story.close();
});

test("r-3f9a's whole brief shows its paragraphs one empty line apart", async () => {
  const story = await open(new URL("/runs/r-3f9a", await server()).href, "desktop", "light");
  const pane = story.page.locator("#pane");
  await pane.getByRole("button", { name: "The full brief" }).click();
  await pane.locator(".out.prose").waitFor({ state: "visible" });
  const brief = await measure(story.page, "#pane .out.prose");
  const paragraphs = brief.blocks.filter((block) => block.tag === "p");
  assert.equal(paragraphs.length, 3, `The whole brief has its three paragraphs: ${JSON.stringify(paragraphs.map((p) => p.text))}`);
  for (let i = 1; i < paragraphs.length; i++) oneLineApart(brief, paragraphs[i - 1]!, paragraphs[i]!, `The brief's paragraphs ${i} and ${i + 1}`);
  await story.close();
});

test("r-2b7e's pending draft shows its text as written, as Home's approval card does", async () => {
  const url = await server();
  const home = await open(url, "desktop", "light");
  const card = home.page.locator(".needs-card .draft", { hasText: "Draft for v2.4.0:" });
  await card.waitFor({ state: "visible" });
  const onHome = await card.innerText();
  await home.close();
  assert.match(onHome, /^## New$/m, "Home's card shows the draft as written.");

  const run = await open(new URL("/runs/r-2b7e", url).href, "desktop", "light");
  const draft = run.page.locator("#pane .msg.asks .draft");
  await draft.waitFor({ state: "visible" });
  assert.equal(await draft.innerText(), onHome, "The thread's draft reads as Home's card.");
  assert.equal(await draft.locator("h1, h2, h3, ul, li").count(), 0, "The draft holds no Markdown blocks.");
  assert.equal(await run.page.evaluate(`getComputedStyle(document.querySelector("#pane .msg.asks .draft")).fontSize`), "13px", "The draft is E's .draft, 13 px.");
  await run.close();
});

const REVIEW_FIRST = "Two changes, most important first:";

/** Where r-7k2m's reviewer message's first paragraph, its list's first item and that item's first character sit. A string, as this package's TypeScript has no DOM types. */
const reviewLines = `(() => {
  const mt = [...document.querySelectorAll("#pane .mt")].find((each) => each.textContent.startsWith(${JSON.stringify(REVIEW_FIRST)}));
  const p = mt?.querySelector(":scope > p");
  const li = mt?.querySelector(":scope > ol > li");
  if (!p || !li) return null;
  const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
  const text = walker.nextNode();
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, 1);
  const para = p.getBoundingClientRect();
  const item = li.getBoundingClientRect();
  return { paraLeft: para.left, paraBottom: para.bottom, itemLeft: item.left, itemTop: item.top, charLeft: range.getBoundingClientRect().left };
})()`;

test("r-7k2m's reviewer message shows '1.' on the line under 'first:', at the paragraph's left edge", async () => {
  const story = await open(new URL("/runs/r-7k2m", await server()).href, "desktop", "light");
  const { page } = story;
  await page.locator("#pane .mt", { hasText: REVIEW_FIRST }).waitFor({ state: "visible" });
  const lines = (await page.evaluate(reviewLines)) as { paraLeft: number; paraBottom: number; itemLeft: number; itemTop: number; charLeft: number } | null;
  assert.ok(lines, "The reviewer's message has its paragraph and its list.");
  const gap = lines.itemTop - lines.paraBottom;
  assert.ok(gap > -1 && gap < 4, `The '1.' line starts ${gap} px under the 'first:' line, not right under it.`);
  assert.ok(Math.abs(lines.itemLeft - lines.paraLeft) <= 1, `The list's first line starts at ${lines.itemLeft} px, the paragraph at ${lines.paraLeft} px.`);
  assert.ok(lines.charLeft - lines.itemLeft > 4, `The item's text starts at ${lines.charLeft} px, so its '1.' marker does not sit inside the line at ${lines.itemLeft} px.`);
  await story.close();
});
