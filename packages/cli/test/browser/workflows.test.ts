// The browser stories of Start and of a workflow's page, against the real server of a world on the
// fakes, at both sizes in both themes, each with axe. Start picks a workflow, takes its input and
// the place, and begins a run whose page opens. A workflow's page shows its head, its steps and
// exits on the graph, a step's card, and its details, which a phone shows on the Details tab. A
// project whose folder is gone stays in the list. Start opened on it says so under Project, and the
// page asks no catalog of it, so it loads with no 404 and no console error (decision 112).

import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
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
    assert.deepEqual(facts, ["Kind", "agent", "Agent", "none, a plain session", "Model", "Claude Code, the program's default model", "Cap", "2 entries", "Exits", "review"]);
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

/** The path of GET /catalog of `dir`. */
const catalogOf = (dir: string) => `/api/v1/catalog?project=${encodeURIComponent(dir)}`;

/** Run in the page: whether it loaded a resource whose address ends with `path`, a 404 among them. */
const loaded = (path: string) => performance.getEntriesByType("resource").some((entry) => entry.name.endsWith(path));

test("a project whose folder is gone stays in the list, and Start opened on it says so and asks no catalog of it, at both sizes in both themes (decision 112)", async (t) => {
  const w = await fixture(t);
  const old = join(w.dir, "old");
  mkdirSync(old);
  const ran = await w.sousWith({ cwd: old }, "run", "Fix the bug.", "--place", "folder");
  assert.equal(ran.code, 0, ran.err);
  assert.equal((await w.sous("wait", idOf(ran))).code, 0);
  rmSync(old, { recursive: true });
  const url = pageOf(w);
  const listed = await createClient({ url, token: w.server()!.token }).projects();
  const [gone, there] = ["old", basename(w.projectDir)].map((name) => listed.find((project) => project.name === name)!);
  assert.ok(gone && there, JSON.stringify(listed));

  await atEach(t, async (size, theme) => {
    const story = await open(`${url}/start?project=${encodeURIComponent(gone.dir)}`, size, theme);
    const { page } = story;
    const main = page.locator("#main");
    await main.getByRole("heading", { level: 1, name: "Start a run" }).waitFor();
    assert.equal(await main.getByRole("combobox", { name: "Project" }).textContent(), "old");
    await main.getByText(`There is no folder at ${gone.dir}.`).waitFor();
    // Search reads each project's catalog at once when the page is idle. Once the one that is there
    // has answered, the gone one's would have been asked too.
    await page.waitForFunction(loaded, catalogOf(there.dir));
    assert.equal(await page.evaluate(loaded, catalogOf(gone.dir)), false, "the page asked the catalog of the gone project");
    if (size === "phone") await keepsWidth(page);
    await axe(page);
    await story.close();
  });
});
