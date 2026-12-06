// Gate 3's own checks, for the cases the repository's tests check only in jsdom or not at all
// (docs/proof/view/gate-03.md). It serves the fixture home of mock E's runs
// (packages/cli/test/helpers/fixture-home.ts) on a port of its own, with a temporary HOME, and
// reads the thread in Chromium at 1440x900, light and dark:
//
// - each member's message has its sender's avatar, and each message its "to" chips;
// - the person's messages sit on the right of the thread, the others on the left;
// - a gate command is one line under its message;
// - a failed handoff is one gray row, with no bubble and no avatar;
// - hovering a message lights its arrow;
// - clicking a member's node, or its name in the thread, filters the thread, and Show all clears it.
//
// Run it from packages/cli:
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-03-check.ts

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";
import { closeBrowser, open, type Theme } from "../../../packages/cli/test/helpers/browser.ts";
import { fixtureHome } from "../../../packages/cli/test/helpers/fixture-home.ts";

after(closeBrowser);

const SHOTS = join(dirname(fileURLToPath(import.meta.url)), "gate-03");
mkdirSync(SHOTS, { recursive: true });
const THEMES: Theme[] = ["light", "dark"];

const fixture = fixtureHome({ after });
const url = await fixture.world.serve([], fixture.here);

/** One row of the thread as the page draws it. */
interface Row {
  cls: string;
  left: number;
  right: number;
  color: string;
  background: string;
  /** The sender's avatar: an svg in the row's .av-b. */
  senderAvatar: boolean;
  /** The receivers' chips, and whether each has its avatar. */
  chips: Array<{ name: string; avatar: boolean }>;
  /** Each gate line: its text, its height, how many lines it wraps to, and whether it sits below the message text. */
  gates: Array<{ text: string; height: number; lines: number; below: boolean }>;
  text: string;
}

const ROWS = `(() => {
  const list = document.querySelector("#pane .msgs");
  const lr = list.getBoundingClientRect();
  return { listLeft: lr.left, listRight: lr.right, rows: [...list.children].map((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const text = el.querySelector(".mt, .bubble, .lt > div");
    const textBottom = text ? text.getBoundingClientRect().bottom - 1 : r.top;
    return {
      cls: el.className,
      left: r.left,
      right: r.right,
      color: cs.color,
      background: cs.backgroundColor,
      senderAvatar: !!el.querySelector(":scope > .av-b svg"),
      chips: [...el.querySelectorAll(".tochip")].map((c) => ({ name: c.textContent.trim(), avatar: !!c.querySelector("svg") })),
      gates: [...el.querySelectorAll(".gate:not(.light)")].map((g) => {
        const gr = g.getBoundingClientRect();
        // Each part of the line (the icon, the command, the result, the chevron) is one box whose
        // middle sits on the gate's middle; a part that wrapped has two boxes, or sits lower.
        const middle = gr.top + gr.height / 2;
        const parts = [...g.children].filter((s) => s.getClientRects().length > 0);
        const wrapped = parts.filter((s) => { const b = s.getBoundingClientRect(); return s.getClientRects().length > 1 || Math.abs(b.top + b.height / 2 - middle) > 6; }).length;
        return { text: g.textContent, height: gr.height, lines: 1 + wrapped, below: gr.top >= textBottom };
      }),
      text: el.textContent,
    };
  }) };
})()`;

async function rows(page: Page): Promise<{ listLeft: number; listRight: number; rows: Row[] }> {
  return (await page.evaluate(ROWS)) as { listLeft: number; listRight: number; rows: Row[] };
}

async function runAt(id: string, theme: Theme) {
  const story = await open(new URL(`/runs/${id}`, url).href, "desktop", theme);
  await story.page.locator("#pane .msgs .msg").first().waitFor({ state: "visible" });
  await story.page.waitForTimeout(400);
  return story;
}

for (const theme of THEMES) {
  test(`each member's message has its avatar, and each message its to chips (${theme})`, async () => {
    const story = await runAt("r-7k2m", theme);
    const { rows: all } = await rows(story.page);
    const messages = all.filter((row) => /\bmsg\b/.test(row.cls));
    assert.ok(messages.length >= 5, `r-7k2m shows ${messages.length} messages`);
    for (const row of messages.filter((row) => !/\bme\b/.test(row.cls))) {
      assert.ok(row.senderAvatar, `the message "${row.text.slice(0, 50)}" has its sender's avatar`);
    }
    for (const row of messages) {
      assert.ok(row.chips.length > 0, `the message "${row.text.slice(0, 50)}" has a to chip`);
      for (const chip of row.chips) assert.ok(chip.avatar, `the chip ${chip.name} has its avatar`);
    }
    const chipsOf = (text: string) => messages.find((row) => row.text.includes(text))?.chips.map((chip) => chip.name);
    assert.deepEqual(chipsOf("Moved the CSV writer"), ["reviewer"]);
    assert.deepEqual(chipsOf("Two changes, most important first"), ["implementer"]);
    assert.deepEqual(chipsOf("export all invoices"), ["you"]);
    assert.deepEqual(chipsOf("Implement this ticket"), ["implementer"]);
    await story.page.locator("#pane").screenshot({ path: join(SHOTS, `thread-${theme}.png`) });
    await story.close();
  });

  test(`the person's messages sit on the right, the members' on the left (${theme})`, async () => {
    const story = await runAt("r-7k2m", theme);
    const { listLeft, listRight, rows: all } = await rows(story.page);
    const mine = all.filter((row) => /\bmsg me\b/.test(row.cls));
    const theirs = all.filter((row) => /\bmsg\b/.test(row.cls) && !/\bme\b/.test(row.cls));
    assert.ok(mine.length >= 1 && theirs.length >= 1, "r-7k2m has a message of the person's and one of a member's");
    const bubble = await story.page.locator("#pane .msg.me .bubble").first().boundingBox();
    assert.ok(bubble, "the person's message has a bubble");
    for (const row of mine) {
      assert.ok(row.left >= listLeft + 24, `the person's message starts at ${row.left}, not indented from the list's left ${listLeft}`);
      assert.ok(Math.abs(row.right - Math.max(...theirs.map((one) => one.right))) <= 2, `the person's message ends at ${row.right}, not at the right edge of the members' messages`);
    }
    for (const row of theirs) assert.ok(row.left <= listLeft + 12, `a member's message starts at ${row.left}, not at the list's left ${listLeft}`);
    assert.ok(bubble.x > Math.min(...theirs.map((row) => row.left)) + 24, "the bubble sits right of the members' messages");
    // The members' messages and the person's end at the same right edge, inside the list's padding.
    const edge = Math.max(...theirs.map((row) => row.right));
    assert.ok(bubble.x + bubble.width >= edge - 16, `the bubble ends at ${bubble.x + bubble.width}, not at the thread's right edge ${edge}`);
    await story.close();
  });

  test(`a gate command is one line under its message (${theme})`, async () => {
    const story = await runAt("r-7k2m", theme);
    const { rows: all } = await rows(story.page);
    const gated = all.filter((row) => row.gates.length > 0);
    assert.ok(gated.length >= 3, `r-7k2m shows ${gated.length} rows with a gate line`);
    for (const row of gated) {
      assert.equal(row.gates.length, 1, `"${row.text.slice(0, 50)}" has one gate line`);
      const [gate] = row.gates as [Row["gates"][number]];
      assert.match(gate.text, /pnpm test/);
      assert.match(gate.text, /passed in \d+s|failed/);
      assert.equal(gate.lines, 1, `the gate line "${gate.text}" wraps to ${gate.lines} lines`);
      assert.ok(gate.height <= 32, `the gate line "${gate.text}" is ${gate.height} px tall`);
      assert.ok(gate.below, `the gate line "${gate.text}" sits under its message`);
    }
    const line = story.page.locator("#pane .msg", { hasText: "Moved the CSV writer" }).locator(".gate").first();
    await line.screenshot({ path: join(SHOTS, `gate-line-${theme}.png`) });
    await story.close();
  });

  test(`a failed handoff is one gray row (${theme})`, async () => {
    for (const [id, route] of [
      ["r-7k2m", "implementer to reviewer"],
      ["r-1c5f", "verifier to done"],
    ] as const) {
      const story = await runAt(id, theme);
      const { rows: all } = await rows(story.page);
      const failed = all.filter((row) => row.text.includes("did not go through"));
      assert.equal(failed.length, 1, `${id} shows its failed handoff as one row`);
      const [row] = failed as [Row];
      assert.match(row.cls, /\bline failed\b/, `${id}'s failed handoff is a line, not a message`);
      assert.ok(row.text.includes(`${route} did not go through, so the work stayed with`), row.text);
      assert.equal(row.senderAvatar, false, "the failed row has no sender's avatar");
      assert.deepEqual(row.chips, [], "the failed row has no to chips");
      assert.equal(row.gates.length, 1, "the failed row has its one gate line");
      assert.match(row.gates[0]!.text, /failed/);
      const message = all.find((one) => /\bmsg\b/.test(one.cls))!;
      const setup = all.find((one) => one.text.startsWith("setup readied") || one.text.includes("readied the"))!;
      assert.notEqual(row.color, message.color, "the failed row's text is not a message's text color");
      assert.equal(row.color, setup.color, "the failed row's text is the gray of the thread's lines");
      assert.equal(row.background, "rgba(0, 0, 0, 0)", "the failed row has no bubble");
      await story.page.locator("#pane .line.failed").screenshot({ path: join(SHOTS, `failed-${id}-${theme}.png`) });
      await story.close();
    }
  });

  test(`hovering a message lights its arrow, and leaving lights nothing (${theme})`, async () => {
    const story = await runAt("r-7k2m", theme);
    const { page } = story;
    await page.locator("#pane .msg", { hasText: "Two changes, most important first" }).hover();
    const lit = page.locator('#canvas button.elabel.hl[data-route="reviewer>implementer"], #canvas .react-flow__edge.hl[data-route="reviewer>implementer"], #canvas [data-route="reviewer>implementer"].hl');
    await lit.first().waitFor({ state: "attached" });
    await page.screenshot({ path: join(SHOTS, `hover-${theme}.png`) });
    await page.mouse.move(300, 850);
    await page.locator("#canvas .hl[data-route]").first().waitFor({ state: "detached" });
    await story.close();
  });

  test(`clicking a member's node or its name filters the thread, and Show all clears it (${theme})`, async () => {
    const story = await runAt("r-7k2m", theme);
    const { page } = story;
    const pane = page.locator("#pane");
    const count = async () => pane.locator(".msgs > *").count();
    const all = await count();

    // The reviewer's node.
    await page.locator('#canvas .node[data-member="reviewer"]').click();
    await pane.locator(".filter", { hasText: "Only what reviewer sent or got" }).waitFor({ state: "visible" });
    await pane.locator(".msg", { hasText: "Implement this ticket" }).waitFor({ state: "detached" });
    const kept = (await pane.locator(".msgs > *").allTextContents()).filter((text) => text.trim() !== "");
    assert.ok(kept.length > 0 && kept.length < all, `the filter keeps ${kept.length} of ${all} rows`);
    for (const text of kept) assert.match(text, /reviewer/, `a kept row names reviewer: ${text.slice(0, 60)}`);
    await page.screenshot({ path: join(SHOTS, `member-filter-${theme}.png`) });
    await pane.getByRole("button", { name: "Show all" }).click();
    await pane.locator(".filter").waitFor({ state: "detached" });
    await pane.locator(".msg", { hasText: "Implement this ticket" }).waitFor({ state: "visible" });
    assert.equal(await count(), all, "Show all brings back the whole thread");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);

    // The implementer's name in the thread, then Show all.
    await pane.locator(".msg", { hasText: "Moved the CSV writer" }).getByRole("button", { name: "implementer", exact: true }).first().click();
    await pane.locator(".filter", { hasText: "Only what implementer sent or got" }).waitFor({ state: "visible" });
    await pane.locator(".msg", { hasText: "export all invoices" }).waitFor({ state: "detached" });
    await pane.getByRole("button", { name: "Show all" }).click();
    await pane.locator(".filter").waitFor({ state: "detached" });
    await pane.locator(".msg", { hasText: "export all invoices" }).waitFor({ state: "visible" });
    assert.equal(await count(), all, "Show all brings back the whole thread");
    await story.close();
  });

  test(`Show all clears a member filter given in the address (${theme})`, async () => {
    const story = await open(new URL("/runs/r-7k2m?member=reviewer", url).href, "desktop", theme);
    const { page } = story;
    const pane = page.locator("#pane");
    await pane.locator(".filter", { hasText: "Only what reviewer sent or got" }).waitFor({ state: "visible" });
    await pane.getByRole("button", { name: "Show all" }).click();
    await page.waitForURL((address) => address.pathname === "/runs/r-7k2m" && address.search === "");
    await pane.locator(".filter").waitFor({ state: "detached" });
    await pane.locator(".msg", { hasText: "Implement this ticket" }).waitFor({ state: "visible" });
    await story.close();
  });
}
