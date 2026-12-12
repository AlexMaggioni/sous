// The browser stories of Start and of a workflow's page, against the real server of a world on the
// fakes, at both sizes in both themes, each with axe. Start picks a workflow, takes its input and
// the place, and begins a run whose page opens. A workflow's page shows its head, its steps and
// exits on the graph, a step's card, and its details, which a phone shows on the Details tab.

import assert from "node:assert/strict";
import { basename } from "node:path";
import { after, test } from "node:test";
import { createClient } from "@sous-run/sdk/node";
import { atEach, axe, closeBrowser, keepsWidth, open, pageOf } from "../helpers/browser.js";
import { GREET, handoff, idOf, world, type World } from "../helpers/world.js";

after(closeBrowser);

const REVIEW = `description: Write a draft, then review it.
steps:
  - id: write
    prompt: Write it.
    max_entries: 2
    to: review
  - id: review
    prompt: Review it.
    to:
      - { step: write, name: again, when: the draft needs work }
      - { step: done, name: ship }
`;

/** A world with the workflows greet and review, and one done run, so the server knows the project. */
async function fixture(t: { after(fn: () => void): void }): Promise<World> {
  const w = await world(t, [
    { match: "Greet ", calls: [handoff("Hello.")] },
    { match: "Fix the bug", calls: [handoff("Fixed the bug.")] },
  ]);
  w.write(".sous/workflows/greet.yaml", GREET);
  w.write(".sous/workflows/review.yaml", REVIEW);
  const ran = await w.sous("run", "Fix the bug.", "--place", "folder");
  assert.equal(ran.code, 0, ran.err);
  assert.equal((await w.sous("wait", idOf(ran))).code, 0);
  return w;
}

test("Start begins a workflow run with its input in the folder picked, and the run's page opens, at both sizes in both themes", async (t) => {
  const w = await fixture(t);
  const url = pageOf(w);
  const sous = createClient({ url, token: w.server()!.token });
  const names = ["Ada", "Bo", "Cy", "Di"];

  await atEach(t, async (size, theme) => {
    const who = names.shift()!;
    const story = await open(`${url}/start`, size, theme);
    const { page } = story;
    const main = page.locator("#main");
    await main.getByRole("heading", { level: 1, name: "Start a run" }).waitFor();
    assert.equal(await main.getByRole("combobox", { name: "Project" }).textContent(), basename(w.projectDir));
    await main.getByRole("combobox", { name: "Workflow" }).click();
    await page.getByRole("option", { name: "greet", exact: true }).click();
    await main.getByLabel("who").fill(who);
    await main.getByRole("button", { name: "This folder" }).click();
    if (size === "phone") await keepsWidth(page);
    await axe(page);

    await main.getByRole("button", { name: "Start", exact: true }).click();
    await page.waitForURL(/\/runs\/[\w-]+$/);
    const id = new URL(page.url()).pathname.split("/").at(-1)!;
    await main.getByRole("heading", { level: 1, name: "greet" }).waitFor();
    const record = w.record(id);
    assert.deepEqual([record.inputs, record.place], [{ who }, "folder"]);
    assert.deepEqual(Object.values(await w.sous("wait", id)), [0, "Hello.\n", ""]);
    assert.ok(w.turns().some((line) => line.prompt?.includes(`Greet ${who}.`)), `a turn was asked to greet ${who}`);
    assert.equal((await sous.runs.get(id)).status, "done");
    await page.locator('.run-status[data-status="done"]').waitFor({ state: "attached" });
    await axe(page);
    await story.close();
  });
});

test("a workflow's page shows its steps and exits, a step's card, and its details, at both sizes in both themes", async (t) => {
  const w = await fixture(t);
  const url = pageOf(w);

  await atEach(t, async (size, theme) => {
    const story = await open(`${url}/workflows/review?project=${encodeURIComponent(w.projectDir)}`, size, theme);
    const { page } = story;
    const main = page.locator("#main");
    await main.getByRole("heading", { level: 1, name: "review" }).waitFor();
    assert.equal(await main.locator(".run-top .sub").textContent(), "Write a draft, then review it.");
    await page.locator('button.node.step[data-step="write"]').waitFor();
    await page.locator('button.node.step[data-step="review"]').waitFor();
    assert.equal(await page.locator('.elabel[title^="Exit again "]').getAttribute("title"), "Exit again from review to write, when the draft needs work.");
    assert.equal(await page.locator('.elabel[title^="Exit ship "]').getAttribute("title"), "Exit ship from review to done.");
    if (size === "phone") await keepsWidth(page);
    await axe(page);

    await page.locator('button.node.step[data-step="write"]').click();
    const card = page.locator(".step-pop");
    await card.waitFor();
    const facts = await card.locator("dl.kv > *").allTextContents();
    assert.deepEqual(facts, ["Kind", "agent", "Agent", "none, a plain session", "Model", "Claude Code, the program's default model", "Cap", "2 entries", "Exits", "review to review"]);
    await axe(page);
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "detached" });

    if (size === "phone") await main.getByRole("tab", { name: "Details" }).click();
    const details = page.getByRole("complementary", { name: "Workflow details" });
    await details.getByRole("heading", { level: 2, name: "Source file" }).waitFor();
    // The text of the file, less the numbers of its lines, which sit in spans of their own.
    const source = await details
      .locator("pre.code")
      .evaluate((pre: { childNodes: ArrayLike<{ nodeType: number; textContent: string | null }> }) => Array.from(pre.childNodes, (node) => (node.nodeType === 3 ? node.textContent : "")).join(""));
    assert.equal(source, REVIEW.trimEnd());
    if (size === "phone") await keepsWidth(page);
    await axe(page);
    await story.close();
  });
});
