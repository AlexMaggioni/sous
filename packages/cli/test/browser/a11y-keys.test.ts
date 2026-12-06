// The keyboard story of the new page (PLAN.md gate 12): every action works from the keyboard. Each
// path starts on a page the story opens, then uses only Tab, Shift+Tab, Enter, Space, the arrow keys
// and Escape, and types into a box where the action needs words. Each path checks its result: the
// page it opens, the panel it shows or closes, or what lands in the run's store.
//
// It starts `sous serve --new-page` on a fixture home of its own (helpers/fixture-home.ts), at
// 1440x900 or 375x812 in the light theme with reduced motion. The paths stop and discard r-7k2m,
// last, and start runs that the world's fake programs run, so the file keeps its world apart from
// a11y.test.ts's.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, test } from "node:test";
import type { Locator, Page } from "playwright";
import { runOf } from "../../src/api.js";
import { homePaths } from "../../src/home.js";
import { appendMessage, readMessages, readRecord, runPaths, updateRecord } from "../../src/store.js";
import { PERSON } from "../../src/workflow.js";
import { closeBrowser, open, type Size, type Story } from "../helpers/browser.js";
import { fixtureHome } from "../helpers/fixture-home.js";

after(closeBrowser);

const fixture = fixtureHome({ after });
const w = fixture.world;
const url = await w.serve(["--new-page"], fixture.here);
const home = homePaths(w.home);
const billing = encodeURIComponent(fixture.here);

const TOLD = "Check the retry of a webhook that times out.";
const NOTE = "Add the date of the release to the title.";
const DRAFT = "Draft for v2.4.1: 1 fixed. I will post it to #releases once you approve.";
const BACK = "Name the fixed bug in the first line.";

/** Opens `path` of the served page at `size`. */
const openAt = (path: string, size: Size = "desktop"): Promise<Story> => open(new URL(path, url).href, size, "light", { reducedMotion: true });

/** True when `target` has the focus, or is the option a list highlights. */
const has = async (page: Page, target: Locator) => (await target.and(page.locator(":focus, [data-highlighted]")).count()) > 0;

/** Presses `key` until `target` has the focus, and fails after `most` presses. */
async function pressTo(page: Page, key: string, target: Locator, what: string, most = 150): Promise<void> {
  await target.first().waitFor({ state: "attached" });
  for (let press = 0; press < most; press += 1) {
    if (await has(page, target)) return;
    await page.keyboard.press(key);
  }
  assert.fail(`${key} never reached ${what}.`);
}

/** Presses Tab until `target` has the focus. */
const tabTo = (page: Page, target: Locator, what: string) => pressTo(page, "Tab", target, what);

/** Presses Shift+Tab until `target` has the focus. */
const backTo = (page: Page, target: Locator, what: string) => pressTo(page, "Shift+Tab", target, what);

/** Waits until the page is at `path` with exactly the search `search`. */
const at = (page: Page, path: string, search: Record<string, string> = {}) =>
  page.waitForURL((address) => address.pathname === path && JSON.stringify(Object.fromEntries(address.searchParams)) === JSON.stringify(search));

/** The person's messages to `member` in run `id`, as the store holds them. */
const toMember = (id: string, member: string) => readMessages(runPaths(home, id)).filter((m) => m.from === PERSON && m.to === member);

/** The member node of `member` on the graph. */
const nodeOf = (page: Page, member: string) => page.locator(`#canvas .node[data-member="${member}"]`);

/** The tab whose name starts with `name`. */
const tabOf = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}\\b`) });

/** Opens a Select from the keyboard and picks `option` with the arrow keys and Enter. */
async function pickWithKeys(page: Page, select: Locator, option: string): Promise<void> {
  await tabTo(page, select, `the ${option} select`);
  await page.keyboard.press("Enter");
  const choice = page.getByRole("option", { name: option, exact: true });
  await choice.waitFor({ state: "visible" });
  await pressTo(page, "ArrowDown", choice, option, 20);
  await page.keyboard.press("Enter");
  await choice.waitFor({ state: "hidden" });
}

/** Tabs to Start and presses Enter, then waits for the new run's page and gives its id. */
async function startWithKeys(page: Page, start: Locator): Promise<string> {
  const before = page.url();
  await tabTo(page, start, "Start");
  await page.keyboard.press("Enter");
  await page.waitForURL((address) => address.href !== before && /^\/runs\/[^/]+$/.test(address.pathname));
  const id = decodeURIComponent(new URL(page.url()).pathname.split("/")[2]!);
  const run = runOf(home, id);
  assert.ok(run, `run ${id} is in the store`);
  await page.getByRole("heading", { level: 1, name: run.title }).waitFor({ state: "visible" });
  return id;
}

test("every action works from the keyboard", async (t) => {
  await t.test("the sidebar link to a run", async () => {
    const story = await openAt("/");
    const { page } = story;
    await tabTo(page, page.locator('#side a[href="/runs/r-3f9a"]'), "the sidebar's link to r-3f9a");
    await page.keyboard.press("Enter");
    await at(page, "/runs/r-3f9a");
    await page.getByRole("heading", { level: 1, name: runOf(home, "r-3f9a")!.title }).waitFor({ state: "visible" });
    await story.close();
  });

  await t.test("a member node opens its card, and Escape closes it", async () => {
    const story = await openAt("/runs/r-7k2m");
    const { page } = story;
    await tabTo(page, nodeOf(page, "reviewer"), "reviewer's node");
    await page.keyboard.press("Enter");
    const card = page.getByRole("dialog");
    await card.getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
    await at(page, "/runs/r-7k2m/reviewer");
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "hidden" });
    await at(page, "/runs/r-7k2m");
    await page.locator('#canvas .node[data-member="reviewer"]:focus').waitFor({ state: "attached" });
    await story.close();
  });

  await t.test("an edge with Enter filters, then Show all", async () => {
    const story = await openAt("/runs/r-7k2m");
    const { page } = story;
    const pane = page.locator("#pane");
    const showAll = pane.getByRole("button", { name: "Show all" });
    // A route with a label is its label's button, and a route with none is a hidden stop.
    for (const [from, to] of [
      ["implementer", "reviewer"],
      ["reviewer", "verifier"],
    ] as const) {
      await tabTo(page, page.getByRole("button", { name: new RegExp(`^Route ${from} to ${to}\\b`) }), `the route ${from} to ${to}`);
      await page.keyboard.press("Enter");
      await at(page, "/runs/r-7k2m", { from, to });
      await pane.locator(".filter", { hasText: "Only" }).waitFor({ state: "visible" });
      await tabTo(page, showAll, "Show all");
      await page.keyboard.press("Enter");
      await at(page, "/runs/r-7k2m");
      await pane.locator(".filter").waitFor({ state: "detached" });
    }
    await story.close();
  });

  await t.test("the pane folds and unfolds", async () => {
    const story = await openAt("/runs/r-7k2m");
    const { page } = story;
    await tabTo(page, page.getByRole("button", { name: "Fold the thread" }), "Fold the thread");
    await page.keyboard.press("Enter");
    await page.locator("#runview.pane-closed").waitFor({ state: "attached" });
    await tabTo(page, page.getByRole("button", { name: "Open the thread" }), "Open the thread");
    await page.keyboard.press("Enter");
    await page.locator("#runview:not(.pane-closed)").waitFor({ state: "attached" });
    await page.locator("#pane .msgs").waitFor({ state: "visible" });
    await story.close();
  });

  await t.test("the @ list picks a member, and Send sends", async () => {
    const story = await openAt("/runs/r-3f9a");
    const { page } = story;
    const chips = page.locator("#composer .rchip");
    await chips.first().waitFor({ state: "visible" });
    await tabTo(page, page.getByRole("textbox", { name: "Message" }), "the Message box");
    await page.keyboard.type("@");
    await page.locator(".menu.mention").waitFor({ state: "visible" });
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.locator(".menu.mention").waitFor({ state: "detached" });
    assert.deepEqual((await chips.allTextContents()).map((text) => text.trim().replace(/^\S\s*/, "")), ["implementer", "reviewer"]);
    await page.keyboard.type(TOLD);
    await tabTo(page, page.getByRole("button", { name: "Send", exact: true }), "Send");
    await page.keyboard.press("Enter");
    await w.until("the send in r-3f9a's store", () => ["implementer", "reviewer"].every((member) => toMember("r-3f9a", member).some((m) => m.text === TOLD)));
    await page.locator("#pane .msg", { hasText: TOLD }).first().waitFor({ state: "visible" });
    await story.close();
  });

  await t.test("approve with a note, and send back", async () => {
    const story = await openAt("/runs/r-2b7e");
    const { page } = story;
    const note = page.getByRole("textbox", { name: "Note for writer" });
    await tabTo(page, note, "the note for writer");
    await page.keyboard.type(NOTE);
    await tabTo(page, page.getByRole("button", { name: "Approve", exact: true }), "Approve");
    await page.keyboard.press("Enter");
    await w.until("the approval in r-2b7e's store", () => toMember("r-2b7e", "writer").some((m) => m.text.startsWith("Approved.") && m.text.includes(NOTE)));

    // The writer asks again, and the person sends the draft back with a note. The world has no
    // program for the writer, so the turn the approval woke ends the run; the story plays the
    // writer's next turn by putting the run back to waiting with a new draft.
    const run = runPaths(home, "r-2b7e");
    await w.until("the writer's turn after the approval ended", () => ["failed", "done"].includes(readRecord(run)?.status ?? ""));
    appendMessage(run, "writer", PERSON, DRAFT, { approval: true });
    updateRecord(run, (record) => {
      record.status = "waiting";
      delete record.reason;
      delete record.endedAt;
    });
    await page.locator("#pane .msg", { hasText: DRAFT }).waitFor({ state: "visible" });
    await backTo(page, note, "the note for writer");
    await page.keyboard.type(BACK);
    await tabTo(page, page.getByRole("button", { name: "Send back", exact: true }), "Send back");
    await page.keyboard.press("Enter");
    await w.until("the send back in r-2b7e's store", () => toMember("r-2b7e", "writer").some((m) => m.text === BACK));
    await story.close();
  });

  await t.test("Join's arrow opens the menu, and Copy command shows the toast", async () => {
    const story = await openAt("/runs/r-7k2m/reviewer");
    const { page } = story;
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(url).origin });
    const card = page.getByRole("dialog");
    await card.getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
    await tabTo(page, card.getByRole("button", { name: "Open with" }), "Join's arrow");
    await page.keyboard.press("Enter");
    const menu = page.locator("#join-menu");
    await menu.waitFor({ state: "visible" });
    await pressTo(page, "ArrowDown", menu.getByRole("menuitem", { name: /Copy command/ }), "Copy command", 20);
    await page.keyboard.press("Enter");
    await page.getByText("Command copied").waitFor({ state: "visible" });
    await menu.waitFor({ state: "hidden" });
    await story.close();
  });

  await t.test("Start begins a run of each size", async () => {
    const story = await openAt("/start");
    const { page } = story;
    const main = page.locator("#main");
    const size = async (label: string) => {
      await page.goto(new URL("/start", url).href);
      const sizes = main.getByRole("group", { name: "Size" });
      const toggle = sizes.getByRole("button", { name: label, exact: true });
      await tabTo(page, sizes.getByRole("button"), "the sizes");
      await pressTo(page, "ArrowRight", toggle, label, 6);
      // A workflow is the size a bare /start shows, so Space on it keeps it pressed.
      await page.keyboard.press("Space");
      await toggle.and(page.locator('[aria-pressed="true"]')).waitFor({ state: "attached" });
    };
    const start = main.getByRole("button", { name: "Start", exact: true });

    await size("One session");
    await tabTo(page, main.getByRole("textbox", { name: "Prompt" }), "the prompt");
    await page.keyboard.type("Fix the failing date test from the keyboard.");
    await pickWithKeys(page, main.getByRole("combobox", { name: "Agent" }), "implementer");
    assert.equal(runOf(home, await startWithKeys(page, start))?.size, "session");

    await size("A team of agents");
    await pickWithKeys(page, main.getByRole("combobox", { name: "Add an agent" }), "implementer");
    await pickWithKeys(page, main.getByRole("combobox", { name: "Add an agent" }), "reviewer");
    await tabTo(page, main.getByRole("textbox", { name: "Brief" }), "the brief");
    await page.keyboard.type("Retry failed webhooks with backoff, from the keyboard.");
    assert.equal(runOf(home, await startWithKeys(page, start))?.size, "team");

    await size("A workflow");
    await pickWithKeys(page, main.getByRole("combobox", { name: "Workflow" }), "implement-ticket");
    await tabTo(page, main.getByRole("textbox", { name: /^ticket/ }), "the ticket input");
    await page.keyboard.type("BILL-142 from the keyboard");
    const flow = await startWithKeys(page, start);
    assert.equal(runOf(home, flow)?.size, "workflow");
    assert.equal(readRecord(runPaths(home, flow))?.inputs.ticket, "BILL-142 from the keyboard");
    await story.close();
  });

  await t.test("the phone tabs move with the arrow keys", async () => {
    const story = await openAt("/runs/r-7k2m", "phone");
    const { page } = story;
    const selected = (name: string) => page.locator('[role="tab"][aria-selected="true"]', { hasText: new RegExp(`^\\s*${name}\\b`) }).waitFor({ state: "attached" });
    await tabTo(page, tabOf(page, "Team"), "the Team tab");
    await pressTo(page, "ArrowRight", tabOf(page, "Thread"), "the Thread tab", 3);
    await page.keyboard.press("Enter");
    await selected("Thread");
    await page.locator("#pane .msgs").waitFor({ state: "visible" });
    await page.locator("#canvas").waitFor({ state: "hidden" });
    await pressTo(page, "ArrowLeft", tabOf(page, "Team"), "the Team tab", 3);
    await page.keyboard.press("Enter");
    await selected("Team");
    await page.locator("#canvas").waitFor({ state: "visible" });
    await story.close();
  });

  await t.test("the phone menu button opens the sidebar, and its link opens a run", async () => {
    const story = await openAt("/runs/r-7k2m", "phone");
    const { page } = story;
    const side = page.locator("#side");
    await tabTo(page, page.getByRole("button", { name: "Open the sidebar" }), "Open the sidebar");
    await page.keyboard.press("Enter");
    await side.waitFor({ state: "visible" });
    await tabTo(page, side.locator('a[href="/runs/r-3f9a"]'), "the drawer's link to r-3f9a");
    await page.keyboard.press("Enter");
    await at(page, "/runs/r-3f9a");
    await side.waitFor({ state: "hidden" });
    await story.close();
  });

  await t.test("a catalog list opens its item", async () => {
    const story = await openAt("/workflows");
    const { page } = story;
    const lists: Array<[string, string, string]> = [
      ["/workflows", "implement-ticket", "/workflows/implement-ticket"],
      ["/agents", "reviewer", "/agents/reviewer"],
      ["/skills", "reviewing", "/skills/reviewing"],
      ["/mcp", "linear", "/mcp/linear"],
    ];
    for (const [list, name, path] of lists) {
      await page.goto(new URL(list, url).href);
      const row = page.locator("#main a.row", { has: page.locator(".t", { hasText: new RegExp(`^${name}$`) }) }).first();
      await tabTo(page, row, `${name}'s row on ${list}`);
      await page.keyboard.press("Enter");
      await page.waitForURL((address) => address.pathname === path);
      await page.getByRole("heading", { level: 1, name }).waitFor({ state: "visible" });
    }
    await story.close();
  });

  await t.test("a Build sidebar row opens its page", async () => {
    const story = await openAt("/workflows");
    const { page } = story;
    await tabTo(page, page.locator('#side a[href^="/agents/reviewer?"]'), "the sidebar's reviewer row");
    await page.keyboard.press("Enter");
    await page.waitForURL((address) => address.pathname === "/agents/reviewer");
    await page.locator("#main").getByRole("heading", { level: 1, name: "reviewer" }).waitFor({ state: "visible" });
    await story.close();
  });

  await t.test("a workflow page's member node opens its card, and Escape goes back", async () => {
    const story = await openAt(`/workflows/implement-ticket?project=${billing}`);
    const { page } = story;
    const card = page.getByRole("dialog", { name: "reviewer" });
    await tabTo(page, nodeOf(page, "reviewer"), "reviewer's node");
    await page.keyboard.press("Enter");
    await card.waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "detached" });
    await page.locator('#canvas .node[data-member="reviewer"]:focus').waitFor({ state: "attached" });
    await story.close();
  });

  await t.test("a workflow page's Start begins a run", async () => {
    const story = await openAt(`/workflows/implement-ticket?project=${billing}`);
    const { page } = story;
    const details = page.getByRole("complementary", { name: "Workflow details" });
    await tabTo(page, details.getByRole("textbox", { name: /^ticket/ }), "the ticket input");
    await page.keyboard.type("BILL-143 from the workflow page");
    const id = await startWithKeys(page, details.getByRole("button", { name: "Start", exact: true }));
    assert.equal(readRecord(runPaths(home, id))?.workflow?.name, "implement-ticket");
    assert.equal(readRecord(runPaths(home, id))?.inputs.ticket, "BILL-143 from the workflow page");
    await story.close();
  });

  await t.test("Escape closes the menu, then the card and its filter, then the route's filter", async () => {
    const story = await openAt("/runs/r-7k2m");
    const { page } = story;
    const card = page.getByRole("dialog");
    const menu = page.locator("#join-menu");
    await tabTo(page, nodeOf(page, "reviewer"), "reviewer's node");
    await page.keyboard.press("Enter");
    await card.getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
    await tabTo(page, card.getByRole("button", { name: "Open with" }), "Join's arrow");
    await page.keyboard.press("Enter");
    await menu.waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    assert.ok(await card.isVisible(), "The first Escape closed the card with the menu.");
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "hidden" });
    await at(page, "/runs/r-7k2m");

    await tabTo(page, page.getByRole("button", { name: /^Route implementer to reviewer\b/ }), "the route implementer to reviewer");
    await page.keyboard.press("Enter");
    await at(page, "/runs/r-7k2m", { from: "implementer", to: "reviewer" });
    await page.keyboard.press("Escape");
    await at(page, "/runs/r-7k2m");
    await page.locator("#pane .filter").waitFor({ state: "detached" });
    await story.close();
  });

  await t.test("Escape on a phone closes the menu, then the sheet, then the drawer", async () => {
    const story = await openAt("/runs/r-7k2m", "phone");
    const { page } = story;
    const sheet = page.getByRole("dialog");
    const menu = page.locator("#join-menu");
    const side = page.locator("#side");
    await tabTo(page, nodeOf(page, "reviewer"), "reviewer's node");
    await page.keyboard.press("Enter");
    await sheet.getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
    await tabTo(page, sheet.getByRole("button", { name: "Open with" }), "Join's arrow");
    await page.keyboard.press("Enter");
    await menu.waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    assert.ok(await sheet.isVisible(), "The first Escape closed the sheet with the menu.");
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await at(page, "/runs/r-7k2m");

    await tabTo(page, page.getByRole("button", { name: "Open the sidebar" }), "Open the sidebar");
    await page.keyboard.press("Enter");
    await side.waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await side.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).pathname, "/runs/r-7k2m", "Escape moved the page.");
    await story.close();
  });

  // Last, as it ends r-7k2m. r-7k2m waits for the person, so its stop signals no worker.
  await t.test("Stop, then Discard with its dialog", async () => {
    const story = await openAt("/runs/r-7k2m");
    const { page } = story;
    const main = page.locator("#main");
    const run = runPaths(home, "r-7k2m");
    await tabTo(page, main.getByRole("button", { name: "Stop", exact: true }), "Stop");
    await page.keyboard.press("Enter");
    await w.until("r-7k2m stopped", () => readRecord(run)?.status === "stopped");
    await tabTo(page, main.getByRole("button", { name: "Discard", exact: true }), "Discard");
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("heading", { name: "Discard this run?" }).waitFor({ state: "visible" });
    await tabTo(page, dialog.getByRole("button", { name: "Discard", exact: true }), "the dialog's Discard");
    await page.keyboard.press("Enter");
    await w.until("r-7k2m discarded", () => !existsSync(run.dir));
    await at(page, "/");
    await story.close();
  });
});
