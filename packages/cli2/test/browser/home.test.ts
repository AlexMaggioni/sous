// The browser stories of Home and the sidebar, against the real server of a world on the fakes, at
// both sizes in both themes, each with axe. Home lists each run that waits under Needs you: an
// agent's question, an approval with its exits, and sous's own question, which reads "sous asks
// about <entry>:" (decision 107). The sidebar lists the runs beside the page, and at 375 pixels it
// opens as a drawer from the menu button, keeps to the width, and a run's link opens its page.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { RunRow } from "@sous-run/sdk";
import { createClient } from "@sous-run/sdk/node";
import { atEach, axe, closeBrowser, keepsWidth, open, pageOf } from "../helpers/browser.js";
import { ask, handoff, idOf, world, type World } from "../helpers/world.js";

after(closeBrowser);

const RULES = [
  { match: "Pick the database", calls: [ask("Which database should I use?")] },
  { match: "Build the store", calls: [] },
  { match: "^Continue, or call handoff", calls: [] },
  { match: "Fix the bug", calls: [handoff("Fixed the bug.")] },
];

/** A world with three runs that wait, an agent's question, an approval and sous's question, and one done run. */
async function fixture(t: { after(fn: () => void): void }): Promise<{ w: World; done: string }> {
  const w = await world(t, RULES);
  w.write(".sous/workflows/database.yaml", "steps:\n  - id: pick\n    prompt: Pick the database.\n");
  w.write(".sous/workflows/gate.yaml", "steps:\n  - id: gate\n    approval: Ship it?\n    to:\n      - { step: done, name: ship }\n      - { step: redo }\n  - id: redo\n    prompt: Do it again.\n");
  w.write(".sous/workflows/store.yaml", "steps:\n  - id: build\n    prompt: Build the store.\n");
  const start = async (...args: string[]) => {
    const ran = await w.sous("run", ...args, "--place", "folder");
    assert.equal(ran.code, 0, ran.err);
    return idOf(ran);
  };
  for (const name of ["database", "gate", "store"]) assert.equal((await w.sous("wait", await start(name))).code, 3, `${name} waits`);
  const done = await start("Fix the bug.");
  assert.equal((await w.sous("wait", done)).code, 0);
  return { w, done };
}

test("Home lists each run that waits under Needs you, sous's own question as sous's, at both sizes in both themes", async (t) => {
  const { w } = await fixture(t);
  const url = pageOf(w);
  const rows: RunRow[] = await createClient({ url, token: w.server()!.token }).runs.list();
  assert.deepEqual(rows.map((row) => row.status).sort(), ["done", "waiting", "waiting", "waiting"]);

  await atEach(t, async (size, theme) => {
    const story = await open(url, size, theme);
    const { page } = story;
    await page.getByRole("heading", { level: 1, name: "Home" }).waitFor();
    assert.equal((await page.locator("h2.needs").textContent())?.replace(/\s+/g, " ").trim(), "Needs you 3");
    const card = (title: string) => page.getByRole("article", { name: title });

    const question = card("database");
    assert.equal(await question.locator(".ihead .who").textContent(), "pick.1");
    assert.equal(await question.locator(".q").textContent(), "Which database should I use?");
    await question.getByLabel("Your answer").waitFor();

    const approval = card("gate");
    assert.equal(await approval.locator(".draft").textContent(), "Ship it?");
    assert.deepEqual(await approval.locator("button[data-exit]").allTextContents(), ["ship", "redo"]);

    const sous = card("store");
    assert.equal((await sous.locator(".ihead .asks-h").textContent())?.trim(), "sous asks about build.1:");
    assert.equal(await sous.locator(".q").textContent(), "build.1 ended three turns in a row without calling handoff. Tell it what to do, or stop the run.");
    await sous.getByLabel("Your answer").waitFor();

    assert.equal((await page.locator(".sec h2").filter({ hasText: "Finished" }).textContent())?.replace(/\s+/g, " ").trim(), "Finished 1");
    if (size === "phone") await keepsWidth(page);
    await axe(page);
    await story.close();
  });
});

test("the sidebar lists the runs, at 375 pixels it opens as a drawer, and a run's link opens its page, in both themes", async (t) => {
  const { w, done } = await fixture(t);
  const url = pageOf(w);

  await atEach(t, async (size, theme) => {
    const story = await open(url, size, theme);
    const { page } = story;
    const side = page.locator("#side");
    if (size === "phone") {
      await page.locator("#topbar").waitFor();
      assert.equal(await side.count(), 0, "the drawer is shut at first");
      await page.getByRole("button", { name: "Open the sidebar" }).click();
    }
    await side.waitFor();
    for (const title of ["database", "gate", "store", "Fix the bug."]) await side.getByRole("link", { name: title, exact: true }).waitFor();
    if (size === "phone") await keepsWidth(page);
    await axe(page);

    await side.getByRole("link", { name: "Fix the bug.", exact: true }).click();
    await page.waitForURL(`${url}/runs/${done}`);
    await page.locator("#main").getByRole("heading", { level: 1, name: "Fix the bug." }).waitFor();
    if (size === "phone") {
      await side.waitFor({ state: "detached" });
      await keepsWidth(page);
    } else assert.equal(await side.getByRole("link", { name: "Fix the bug.", exact: true }).getAttribute("class"), "nav-item on");
    await axe(page);
    await story.close();
  });
});
