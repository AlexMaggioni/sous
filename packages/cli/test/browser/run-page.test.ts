// The run page's story on the fixture's runs, at 1440x900 in both themes. r-7k2m shows its graph and
// its thread. A hover on a message lights its edge, a click on the edge filters the thread, and
// Show all clears it, as a click on a route's line does. The pane folds to a rail, and the strip shows the reviewer's question with
// Answer, which opens the pane on the box. The answer, an approve with a note on r-2b7e, and a send
// to two members of r-3f9a picked by keyboard each land in the run's store, and the two-member send
// shows once with two chips. The page never scrolls, and each screen passes axe.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { readMessages } from "../../src/store.js";
import { PERSON } from "../../src/workflow.js";
import { axe, closeBrowser, open, type Theme } from "../helpers/browser.js";
import { fixtureHome } from "../helpers/fixture-home.js";
import { runOf, type World } from "../helpers/world.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];

const ANSWER = "The invoices in the current filter.";
const NOTE = "Add the date of the release to the title.";
const TOLD = "Check the retry of a webhook that times out.";

/** Fails unless the page sits at the top, as no panel, fold or post may scroll it. */
async function unscrolled(page: Page, step: string): Promise<void> {
  const y = (await page.evaluate("window.scrollY")) as number;
  assert.equal(y, 0, `The page scrolled to ${y} ${step}.`);
}

// The point a quarter along reviewer>verifier's .hit path, on the screen, and whether the element
// there is that path. A string, as this package's TypeScript has no DOM types.
const ON_LINE = `(() => {
  const hit = document.querySelector('#canvas .react-flow__edge path.hit[data-route="reviewer>verifier"]');
  const matrix = hit && hit.getScreenCTM();
  if (!matrix) return null;
  const at = hit.getPointAtLength(hit.getTotalLength() / 4).matrixTransform(matrix);
  return { x: at.x, y: at.y, onHit: document.elementFromPoint(at.x, at.y) === hit };
})()`;

/** The person's messages to `member` in run `id`, as the store holds them. */
const toMember = (w: World, id: string, member: string) => readMessages(runOf(w, id)).filter((m) => m.from === PERSON && m.to === member);

for (const theme of THEMES) {
  test(`the run page filters, folds and posts in ${theme}`, async (t) => {
    const fixture = fixtureHome(t);
    const w = fixture.world;
    const url = await w.serve(["--new-page"], fixture.here);
    const story = await open(new URL("/runs/r-7k2m", url).href, "desktop", theme);
    const { page } = story;
    const pane = page.locator("#pane");

    // The graph shows each member, and the thread shows beside it.
    for (const member of ["setup", "implementer", "reviewer", "verifier"]) await page.locator(`#canvas .node[data-member="${member}"]`).waitFor({ state: "visible" });
    await page.locator('#canvas .node[data-end="done"]').waitFor({ state: "visible" });
    await pane.locator(".msg", { hasText: "Moved the CSV writer" }).waitFor({ state: "visible" });
    await unscrolled(page, "on load");
    await axe(page);

    // A hover on a message lights the edge of its route.
    const edge = page.getByRole("button", { name: /^Route implementer to reviewer\b/ });
    await pane.locator(".msg", { hasText: "Moved the CSV writer" }).hover();
    await page.locator('#canvas button.elabel.hl[data-route="implementer>reviewer"]').waitFor({ state: "visible" });
    await unscrolled(page, "on the hover");

    // A click on the edge filters the thread to its route, and Show all clears it.
    await edge.click();
    await page.waitForURL((address) => address.pathname === "/runs/r-7k2m" && address.searchParams.get("from") === "implementer" && address.searchParams.get("to") === "reviewer");
    await pane.locator(".filter", { hasText: "Only" }).waitFor({ state: "visible" });
    await pane.locator(".msg", { hasText: "Do you mean the invoices" }).waitFor({ state: "detached" });
    assert.ok((await pane.locator(".msg", { hasText: "Moved the CSV writer" }).count()) > 0, "The route's own message shows under the filter.");
    await unscrolled(page, "on the edge click");
    await axe(page);
    await pane.getByRole("button", { name: "Show all" }).click();
    await page.waitForURL((address) => address.pathname === "/runs/r-7k2m" && address.search === "");
    await pane.locator(".filter").waitFor({ state: "detached" });
    await pane.locator(".msg", { hasText: "Do you mean the invoices" }).waitFor({ state: "visible" });
    await unscrolled(page, "on Show all");

    // A click on the line of a straight route, a quarter along it and away from its label, lands on
    // its .hit path, as flow.css's pointer-events: stroke lets it, and filters the thread.
    const point = (await page.evaluate(ON_LINE)) as { x: number; y: number; onHit: boolean } | null;
    assert.ok(point, "reviewer>verifier has a .hit path.");
    assert.ok(point.onHit, "The point on reviewer>verifier's line is its .hit path.");
    await page.mouse.click(point.x, point.y);
    await page.waitForURL((address) => address.pathname === "/runs/r-7k2m" && address.searchParams.get("from") === "reviewer" && address.searchParams.get("to") === "verifier");
    await pane.locator(".filter", { hasText: "Only" }).waitFor({ state: "visible" });
    await pane.getByRole("button", { name: "Show all" }).click();
    await page.waitForURL((address) => address.pathname === "/runs/r-7k2m" && address.search === "");
    await unscrolled(page, "on the route line's click");

    // The pane folds to its rail, and the strip shows the reviewer's question with Answer.
    await pane.getByRole("button", { name: "Fold the thread" }).click();
    await page.locator("#runview.pane-closed").waitFor({ state: "attached" });
    await page.getByRole("complementary", { name: "Thread, folded" }).waitFor({ state: "visible" });
    const strip = page.locator("#canvas-wrap button.peek");
    await strip.waitFor({ state: "visible" });
    const said = (await strip.textContent()) ?? "";
    assert.match(said, /reviewer asks you/);
    assert.match(said, /export all invoices/);
    assert.match(said, /Answer/);
    await unscrolled(page, "on the fold");
    await axe(page);

    // Answer opens the pane on the box, and the answer lands in r-7k2m's store.
    await strip.click();
    await page.locator("#runview:not(.pane-closed)").waitFor({ state: "attached" });
    const box = page.getByRole("textbox", { name: "Your answer" });
    await page.locator('#composer textarea[aria-label="Your answer"]:focus').waitFor({ state: "attached" });
    await unscrolled(page, "on Answer");
    await box.fill(ANSWER);
    await page.getByRole("button", { name: "Send answer" }).click();
    await w.until("the answer in r-7k2m's store", () => toMember(w, "r-7k2m", "reviewer").some((m) => m.text === ANSWER));
    await unscrolled(page, "on the answer");

    // An approve with a note lands in r-2b7e's store.
    await page.goto(new URL("/runs/r-2b7e", url).href);
    const note = page.getByRole("textbox", { name: "Note for writer" });
    await note.waitFor({ state: "visible" });
    await axe(page);
    await note.fill(NOTE);
    await page.getByRole("button", { name: "Approve" }).click();
    await w.until("the approval in r-2b7e's store", () => toMember(w, "r-2b7e", "writer").some((m) => m.text.startsWith("Approved.") && m.text.includes(NOTE)));
    await unscrolled(page, "on the approve");

    // A send to two members picked by keyboard lands in r-3f9a's store, and shows once with two chips.
    await page.goto(new URL("/runs/r-3f9a", url).href);
    const message = page.getByRole("textbox", { name: "Message" });
    await message.waitFor({ state: "visible" });
    const chips = page.locator("#composer .rchip");
    await chips.first().waitFor({ state: "visible" });
    assert.equal(await chips.count(), 1, "r-3f9a's box starts with one chip.");
    assert.match((await chips.first().textContent()) ?? "", /implementer/);
    await message.click();
    await page.keyboard.type("@");
    await page.locator(".menu.mention").waitFor({ state: "visible" });
    await axe(page);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.locator(".menu.mention").waitFor({ state: "detached" });
    await chips.nth(1).waitFor({ state: "visible" });
    assert.equal(await chips.count(), 2, "The box has the two picked members.");
    assert.match((await chips.nth(1).textContent()) ?? "", /reviewer/);
    await axe(page);
    await page.keyboard.type(TOLD);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await w.until("the send in r-3f9a's store", () => toMember(w, "r-3f9a", "implementer").some((m) => m.text === TOLD) && toMember(w, "r-3f9a", "reviewer").some((m) => m.text === TOLD));
    const sent = pane.locator(".msg", { hasText: TOLD });
    await sent.first().waitFor({ state: "visible" });
    assert.equal(await sent.count(), 1, "The send to two members shows once.");
    assert.deepEqual((await sent.locator(".tochip").allTextContents()).map((text) => text.trim()), ["implementer", "reviewer"]);
    await unscrolled(page, "on the send");

    await story.close();
  });
}
