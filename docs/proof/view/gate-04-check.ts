// Gate 4's own checks, end to end from the page (docs/proof/view/gate-04.md). Each test starts
// runs on the repository's fake claude (packages/cli/test/helpers/world.ts), serves them with
// `sous serve` on a port of its own, with a temporary HOME, and works the box in Chromium at
// 1440x900. What it checks is what the members get: each member's next prompt, as the fake's log
// records it.
//
// - The box answers a question, and the asker's next prompt is the answer.
// - The box sends back with a note, and approves with a note; the writer's next prompts are the
//   note, then "Approved.", a blank line and the note.
// - In the @ list, one member, several, and everyone are picked by mouse, and by keyboard.
// - A message to several members reaches each one's next prompt, and the thread shows it once.
//
// Run it from packages/cli:
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-04-check.ts

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";
import { closeBrowser, open, type Story } from "../../../packages/cli/test/helpers/browser.ts";
import { handoff, start, world, type FakeLine, type World } from "../../../packages/cli/test/helpers/world.ts";

// Each case is a top-level test, run in order on one world and one page. Under this runner an
// awaited t.test() does not wait for its subtest, so the cases do not nest. The world's cleanup
// runs once, after the last case.
const cleanups: Array<() => unknown> = [];
const scope = { after: (fn: () => unknown) => void cleanups.push(fn) };
after(async () => {
  for (const fn of cleanups.reverse()) await fn();
  await closeBrowser();
});

const SHOTS = join(dirname(fileURLToPath(import.meta.url)), "gate-04");
mkdirSync(SHOTS, { recursive: true });

/** The last text of a turn's prompt: what the step gave the member. */
const said = (turn: FakeLine) => turn.texts?.at(-1) ?? turn.prompt ?? "";

/** The turns of the member whose system text matches `system`, whose prompt ends with `text`. */
const got = (w: World, system: RegExp, text: string) => w.turns().filter((turn) => system.test(turn.system ?? "") && said(turn).trimEnd().endsWith(text));

/** Waits until `sous wait` says the run waits for the person again. */
async function waits(w: World, id: string): Promise<void> {
  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 3, `the run waits for the person: ${waited.stdout}${waited.stderr}`);
}

/** The names on the chips of the box's To row: each chip's name span, after its avatar. */
const chips = (page: Page) =>
  page.locator("#composer .rchip").evaluateAll((all) => all.map((chip) => [...chip.children].filter((child) => child.tagName === "SPAN" && child.className === "").at(-1)?.textContent?.trim() ?? ""));

/** The thread's rows that hold `text`, with their to chips. */
async function shown(page: Page, text: string): Promise<string[][]> {
  const rows = page.locator("#pane .msg", { hasText: text });
  await rows.first().waitFor({ state: "visible" });
  const out: string[][] = [];
  for (const row of await rows.all()) out.push((await row.locator(".tochip").allTextContents()).map((chip) => chip.trim()));
  return out;
}

const WRITER = /You write/;
const EDITOR = /You edit/;
const CHECKER = /You check/;

let w: World;
let id: string;
let story: Story;
let page: Page;

before(async () => {
  w = world(scope, [
    { system: "You write", match: "^Write the notes\\.$", calls: [handoff("Which format?", "person")], answer: "Asked." },
    { system: "You write", match: "Use Markdown\\.$", calls: [handoff("Which tone?", "person")], answer: "Asked." },
    { system: "You write", match: "(^|\\n)(Mouse two|Mouse everyone|Keys two)\\.$", calls: [handoff("Writer asks.", "person")], answer: "Asked." },
    { system: "You edit", match: "(^|\\n)(Mouse two|Mouse everyone|Keys two)\\.$", calls: [handoff("Editor asks.", "person")], answer: "Asked." },
    { system: "You check", match: "(^|\\n)(Mouse everyone)\\.$", calls: [handoff("Checker asks.", "person")], answer: "Asked." },
  ]);
  w.agent("writer", "You write the notes.\n");
  w.agent("editor", "You edit the notes.\n");
  w.agent("checker", "You check the notes.\n");
  id = await start(w, "--team", "writer,editor,checker", "Write the notes.");
  await waits(w, id);
  const url = await w.serve();
  story = await open(new URL(`/runs/${id}`, url).href, "desktop", "light");
  page = story.page;
});

test("the box answers the writer's question, and the writer's next prompt is the answer", async () => {
  const answer = page.getByRole("textbox", { name: "Your answer" });
  await answer.waitFor({ state: "visible" });
  assert.deepEqual(await chips(page), ["writer"]);
  await answer.fill("Use Markdown.");
  await page.getByRole("button", { name: "Send answer" }).click();
  await w.until("the writer's turn with the answer", () => got(w, WRITER, "Use Markdown.").length === 1);
  await waits(w, id);
  assert.deepEqual(await shown(page, "Use Markdown."), [["writer"]], "the answer shows once, to the writer");
});

/**
 * Readies the box for a message with no chip. In question mode, "Write to someone else" leaves it.
 * After a send, the box keeps its chips, and each chip's x removes it.
 */
const messageMode = async () => {
  const box = page.getByRole("textbox", { name: "Message" });
  const other = page.getByRole("button", { name: "Write to someone else" });
  await box.or(other).first().waitFor({ state: "visible" });
  if (await other.isVisible()) await other.click();
  await box.waitFor({ state: "visible" });
  const remove = page.locator("#composer .rchip button.x");
  while ((await remove.count()) > 0) await remove.first().click();
  assert.deepEqual(await chips(page), [], "the box has no chip before the picks");
  return box;
};

/** Clicks "Add a member", then the option `name`. */
const clickPick = async (name: string) => {
  await page.getByRole("button", { name: "Add a member" }).click();
  const list = page.getByRole("listbox");
  await list.waitFor({ state: "visible" });
  await list.getByRole("option", { name: new RegExp(`^@${name}\\b`) }).click();
  await list.waitFor({ state: "detached" });
};

test("by mouse, one member and then a second; the send reaches each, and shows once", async () => {
  const box = await messageMode();
  await clickPick("writer");
  assert.deepEqual(await chips(page), ["writer"], "one member picked by mouse");
  await clickPick("editor");
  assert.deepEqual(await chips(page), ["writer", "editor"], "several members picked by mouse");
  await page.screenshot({ path: join(SHOTS, "two-by-mouse.png") });
  await box.fill("Mouse two.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await w.until("the writer's and the editor's turns with Mouse two.", () => got(w, WRITER, "Mouse two.").length === 1 && got(w, EDITOR, "Mouse two.").length === 1);
  assert.equal(got(w, CHECKER, "Mouse two.").length, 0, "the checker, not picked, does not get it");
  await waits(w, id);
  assert.deepEqual(await shown(page, "Mouse two."), [["writer", "editor"]], "the send to two shows once, with both chips");
});

test("by mouse, everyone; the send reaches each, shows once, and says so in a toast", async () => {
  const box = await messageMode();
  await clickPick("everyone");
  assert.deepEqual(await chips(page), ["everyone"], "everyone picked by mouse");
  await box.fill("Mouse everyone.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText("Sent to everyone").waitFor({ state: "visible" });
  await w.until("the writer's, the editor's and the checker's turns with Mouse everyone.", () => [WRITER, EDITOR, CHECKER].every((who) => got(w, who, "Mouse everyone.").length === 1));
  await waits(w, id);
  assert.deepEqual(await shown(page, "Mouse everyone."), [["everyone"]], "the send to everyone shows once, with an everyone chip");
  await page.screenshot({ path: join(SHOTS, "everyone-by-mouse.png") });
});

test("by keyboard, everyone, then one member in its place, then a second; the send reaches each, and shows once", async () => {
  const box = await messageMode();
  await box.click();
  await page.keyboard.type("@");
  await page.getByRole("listbox").waitFor({ state: "visible" });
  await page.keyboard.press("Enter");
  await page.getByRole("listbox").waitFor({ state: "detached" });
  assert.deepEqual(await chips(page), ["everyone"], "everyone picked by keyboard");
  await page.keyboard.type("@wr");
  await page.getByRole("listbox").waitFor({ state: "visible" });
  await page.keyboard.press("Enter");
  await page.getByRole("listbox").waitFor({ state: "detached" });
  assert.deepEqual(await chips(page), ["writer"], "one member picked by keyboard replaces everyone");
  await page.keyboard.type("@");
  await page.getByRole("listbox").waitFor({ state: "visible" });
  // The list offers @everyone, then @editor, as the writer is a chip already.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.getByRole("listbox").waitFor({ state: "detached" });
  assert.deepEqual(await chips(page), ["writer", "editor"], "a second member picked by keyboard");
  assert.equal(await box.evaluate((el) => el === el.ownerDocument.activeElement), true, "the box keeps the focus through the picks");
  await page.keyboard.type("Keys two.");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  await w.until("the writer's and the editor's turns with Keys two.", () => got(w, WRITER, "Keys two.").length === 1 && got(w, EDITOR, "Keys two.").length === 1);
  assert.equal(got(w, CHECKER, "Keys two.").length, 0, "the checker, not picked, does not get it");
  await waits(w, id);
  assert.deepEqual(await shown(page, "Keys two."), [["writer", "editor"]], "the send to two shows once, with both chips");
  await page.screenshot({ path: join(SHOTS, "two-by-keys.png") });
});

test("the page logged no console error, page error or CSP violation through the sends", async () => {
  await story.close();
});

test("the box sends back with a note, then approves with a note, and the writer's next prompts are those texts", async () => {
  const SEND = "cat > sent.txt; echo sent";
  const w = world(scope, [
    { match: "^Write this week's newsletter\\.$", calls: [handoff("Draft: Ten tips.", "person")], answer: "Asked." },
    { match: "Make it shorter\\.$", calls: [handoff("Draft: Five tips.", "person")], answer: "Asked." },
    { match: "Approved\\.", calls: [handoff("Sent: Five tips.", "done")], answer: "Sent." },
  ]);
  w.workflow("newsletter", ["---", "team:", "  writer:", "    to:", "      person: { approval: true }", `      done: { run: ${JSON.stringify(SEND)} }`, "---", "Write this week's newsletter.", ""].join("\n"));
  const id = await start(w, "newsletter");
  await waits(w, id);
  const url = await w.serve();
  const story = await open(new URL(`/runs/${id}`, url).href, "desktop", "light");
  const { page } = story;

  const note = page.getByRole("textbox", { name: "Note for writer" });
  await note.waitFor({ state: "visible" });
  await page.screenshot({ path: join(SHOTS, "approval-box.png") });
  await note.fill("Make it shorter.");
  await page.getByRole("button", { name: "Send back" }).click();
  await w.until("the writer's turn with the note", () => w.turns().some((turn) => said(turn).trimEnd().endsWith("Make it shorter.")));
  await waits(w, id);

  await page.locator("#pane .msg", { hasText: "Draft: Five tips." }).first().waitFor({ state: "visible" });
  await note.waitFor({ state: "visible" });
  await note.fill("Post it after noon.");
  await page.getByRole("button", { name: "Approve" }).click();
  await w.until("the writer's turn with the approval", () => w.turns().some((turn) => said(turn).includes("Approved.")));
  const approved = w.turns().find((turn) => said(turn).includes("Approved."))!;
  assert.equal(said(approved), "Approved.\n\nPost it after noon.", "the writer's next prompt is Approved., a blank line and the note");
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.match(ended.stdout, /Sent: Five tips\./);
  await page.locator("#pane").getByText("Sent: Five tips.").first().waitFor({ state: "visible" });
  const line = page.locator("#pane .msgs > *", { hasText: "Post it after noon." });
  assert.equal(await line.count(), 1, "the approval shows once in the thread");
  assert.match((await line.innerText()).replace(/\s+/g, " "), /You approved the draft of writer\. Post it after noon\./);
  await page.screenshot({ path: join(SHOTS, "approved.png") });
  await story.close();
});
