// The browser stories of a run's page, against the real server of a world on the fakes, at both
// sizes in both themes, each with axe: approving from the box moves the run on, a run's graph shows
// a loop taken and a blocked step, a step's panel, the transcript of an entry, an artifact as
// Markdown and as JSON, sous's own question (decision 107), answered with the tell box, and a
// discard whose teardown fails, whose note stays until the person dismisses it (decision 104). On
// a phone the box is on the Thread tab, which the strip under the graph opens.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createClient } from "@sous-run/sdk/node";
import { atEach, axe, closeBrowser, keepsWidth, open, pageOf } from "../helpers/browser.js";
import { handoff, idOf, save, world, type World } from "../helpers/world.js";

after(closeBrowser);

const GATE = `steps:
  - id: gate
    approval: Ship it?
    to:
      - { step: done, name: ship }
      - { step: redo }
  - id: redo
    prompt: Do it again.
`;

const SHIP = `steps:
  - id: plan
    prompt: Write the plan.
    outputs:
      plan.md: The plan.
      numbers.json: The numbers.
    to: write
  - id: write
    prompt: Write it.
    max_entries: 2
    to: review
  - id: review
    prompt: Review it.
    to:
      - { step: write, name: again }
      - { step: done, name: ship }
`;

const PLAN = "## Steps\n\n1. Add the test.\n2. Make it pass.\n";
const NUMBERS = '{"tests":3,"passing":2}\n';
/** NUMBERS as the page shows a JSON file: indented by two spaces. */
const PRETTY = '{\n  "tests": 3,\n  "passing": 2\n}';

/** Starts `count` runs of the workflow `name` in the project's folder, and waits until each waits for the person. */
async function waiting(w: World, name: string, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let n = 0; n < count; n += 1) {
    const ran = await w.sous("run", name, "--place", "folder");
    assert.equal(ran.code, 0, ran.err);
    ids.push(idOf(ran));
  }
  for (const id of ids) assert.equal((await w.sous("wait", id)).code, 3, `run ${id} waits for the person`);
  return ids;
}

test("approving from the box moves the run on, at both sizes in both themes", async (t) => {
  const w = await world(t, [{ match: "Do it again", calls: [handoff("Did it again.")] }]);
  w.write(".sous/workflows/gate.yaml", GATE);
  const ids = await waiting(w, "gate", 4);
  const url = pageOf(w);
  const sous = createClient({ url, token: w.server()!.token });

  await atEach(t, async (size, theme) => {
    const id = ids.shift()!;
    const story = await open(`${url}/runs/${id}`, size, theme);
    const { page } = story;
    if (size === "phone") {
      // The strip under the graph opens the Thread tab, where the box is.
      const strip = page.locator(".peek.needs");
      assert.equal((await strip.locator(".ph1").textContent())?.trim(), "gate.1 waits for your approval");
      await keepsWidth(page);
      await strip.click();
    }
    const box = page.locator("#composer");
    await box.getByText("waits for your approval").waitFor();
    assert.deepEqual(await box.locator("button[data-exit]").allTextContents(), ["ship", "redo"]);
    await axe(page);

    await box.getByLabel("Note for gate.1").fill("Ship it today.");
    await box.locator('button[data-exit="ship"]').click();
    await page.locator('.run-status[data-status="done"]').waitFor({ state: "attached" });
    await box.locator("button[data-exit]").waitFor({ state: "detached" });
    const run = await sous.runs.get(id);
    assert.equal(run.status, "done");
    const chosen = run.events.flatMap((event) => (event.kind === "approved" ? [[event.entry, event.exit, event.note]] : []));
    assert.deepEqual(chosen, [["gate.1", "ship", "Ship it today."]]);
    await axe(page);
    await story.close();
  });
});

test("a run's graph shows a loop taken and a blocked step, its step panel, an entry's transcript and its artifacts as Markdown and JSON", async (t) => {
  const w = await world(t, [
    { match: "Write the plan", calls: [save("plan.1", "plan.md", PLAN), save("plan.1", "numbers.json", NUMBERS), handoff("The plan is saved.")] },
    { match: "Write it", calls: [handoff("A draft.")] },
    { match: "Review it", calls: [handoff("Shorter, please.", "again")] },
  ]);
  w.write(".sous/workflows/ship.yaml", SHIP);
  const ran = await w.sous("run", "ship", "--place", "folder");
  assert.equal(ran.code, 0, ran.err);
  const id = idOf(ran);
  const blocked = await w.sous("wait", id);
  assert.deepEqual([blocked.code, blocked.err], [6, `Run ${id} blocked: The step write was entered 2 times, its cap.\n`]);
  const url = pageOf(w);

  await t.test("the graph", (t) =>
    atEach(t, async (size, theme) => {
      const story = await open(`${url}/runs/${id}`, size, theme);
      const { page } = story;
      await page.locator('.run-status[data-status="blocked"]').waitFor();
      assert.equal(await page.locator(".run-status .reason").textContent(), "The step write was entered 2 times, its cap.");
      // review.2 took again, which write's cap refused, so review is the step that is blocked.
      await page.locator('button.node.step.blocked[data-step="review"]').waitFor();
      assert.equal(await page.locator("button.node.step.blocked").count(), 1, "only review is blocked");
      const again = page.locator('.elabel[title^="Exit again from review to write."]');
      assert.equal(await again.getAttribute("title"), "Exit again from review to write. Taken 1 time.");
      assert.equal(await again.locator(".cnt").textContent(), "1");
      assert.equal(await page.locator('.elabel[title^="Exit review from write to review."] .cnt').textContent(), "2");
      if (size === "phone") await keepsWidth(page);
      await axe(page);
      await story.close();
    }),
  );

  await t.test("the step panel, the transcript and the artifacts", (t) =>
    atEach(t, async (size, theme) => {
      const story = await open(`${url}/runs/${id}`, size, theme);
      const { page } = story;
      await page.locator('button.node.step[data-step="plan"]').click();
      const entry = page.getByRole("region", { name: "Entry plan.1" });
      await entry.waitFor();
      await entry.getByText("The plan is saved.").waitFor();
      // The files come in the order they were saved, which one turn leaves to the clock.
      assert.deepEqual((await entry.locator(".file-link").allTextContents()).sort(), ["numbers.json", "plan.md"]);
      await axe(page);

      await entry.getByRole("link", { name: "Read its transcript" }).click();
      await page.getByRole("heading", { level: 1, name: "Transcript of plan.1" }).waitFor();
      await page.locator(".t-lines").getByText("Write the plan.").first().waitFor();
      if (size === "phone") await keepsWidth(page);
      await axe(page);

      await page.getByRole("link", { name: "Back to the run" }).click();
      const back = page.getByRole("region", { name: "Entry plan.1" });
      await back.getByRole("link", { name: "plan.md" }).click();
      await page.getByRole("heading", { level: 1, name: "plan.md" }).waitFor();
      assert.deepEqual(await page.locator(".page.artifact ol li").allTextContents(), ["Add the test.", "Make it pass."]);
      // The page keeps one h1, so the file's own heading moves a level down.
      await page.locator(".page.artifact").getByRole("heading", { level: 3, name: "Steps" }).waitFor();
      if (size === "phone") await keepsWidth(page);
      await axe(page);

      await page.getByRole("link", { name: "All artifacts of the run" }).click();
      await page.getByRole("heading", { level: 1, name: "Artifacts" }).waitFor();
      await page.getByRole("link", { name: "numbers.json" }).click();
      const json = page.locator('pre.art-text[data-kind="json"]');
      await json.waitFor();
      assert.equal(await json.textContent(), PRETTY);
      if (size === "phone") await keepsWidth(page);
      await axe(page);
      await story.close();
    }),
  );
});

test("sous's own question reads sous asks about the entry, and the tell box answers it, at both sizes in both themes", async (t) => {
  const w = await world(t, [
    { match: "^Use SQLite\\.$", calls: [handoff("Built on SQLite.")] },
    { match: "Build the store", calls: [] },
    { match: "^Continue, or call handoff", calls: [] },
  ]);
  w.write(".sous/workflows/store.yaml", "steps:\n  - id: build\n    prompt: Build the store.\n");
  const ids = await waiting(w, "store", 4);
  const text = "build.1 ended three turns in a row without calling handoff. Tell it what to do, or stop the run.";
  const url = pageOf(w);

  await atEach(t, async (size, theme) => {
    const id = ids.shift()!;
    const story = await open(`${url}/runs/${id}`, size, theme);
    const { page } = story;
    if (size === "phone") {
      const strip = page.locator(".peek.needs");
      assert.equal((await strip.locator(".ph1").textContent())?.trim(), "sous asks about build.1:");
      assert.equal(await strip.locator(".pt").textContent(), text);
      await keepsWidth(page);
      await strip.click();
    }
    const row = page.locator('[data-kind="question"]');
    await row.waitFor();
    assert.equal((await row.locator(".asks-h").textContent())?.trim(), "sous asks about build.1:");
    assert.equal((await row.locator(".mt").textContent())?.trim(), text);
    await axe(page);

    const box = page.locator("#composer");
    await box.getByLabel("Your answer").fill("Use SQLite.");
    await box.getByRole("button", { name: "Send answer" }).click();
    await page.locator('.run-status[data-status="done"]').waitFor({ state: "attached" });
    assert.deepEqual(Object.values(await w.sous("wait", id)), [0, "Built on SQLite.\n", ""]);
    await axe(page);
    await story.close();
  });
});

test("a discard whose teardown fails goes home and shows sous's note until Dismiss, at both sizes in both themes", async (t) => {
  const w = await world(t, [{ match: "Fix the bug", calls: [handoff("Fixed the bug.")] }]);
  w.write(".sous/workflows/fix.yaml", "steps:\n  - id: fix\n    prompt: Fix the bug.\n");
  w.write(".sous/teardown.sh", 'echo "docker is not running" >&2\nexit 2\n');
  w.write(".sous/config.json", JSON.stringify({ teardown: ".sous/teardown.sh" }));
  // Each run works in a worktree of its own, where the teardown runs when it is discarded.
  const ids: string[] = [];
  for (let n = 0; n < 4; n += 1) {
    const ran = await w.sous("run", "fix");
    assert.equal(ran.code, 0, ran.err);
    ids.push(idOf(ran));
  }
  for (const id of ids) assert.equal((await w.sous("wait", id)).code, 0, `run ${id} is done`);
  const url = pageOf(w);
  const sous = createClient({ url, token: w.server()!.token });
  const note = "The teardown script .sous/teardown.sh failed with exit code 2. Its output:\n\ndocker is not running";

  await atEach(t, async (size, theme) => {
    const id = ids.shift()!;
    const story = await open(`${url}/runs/${id}`, size, theme, { clock: true });
    const { page } = story;
    await page.locator(".run-top .actions").getByRole("button", { name: "Discard" }).click();
    await page.getByRole("alertdialog", { name: "Discard this run?" }).getByRole("button", { name: "Discard" }).click();
    await page.waitForURL(new URL("/", url).href);
    const toast = page.getByRole("dialog", { name: `Run ${id} is gone.` });
    await toast.waitFor();
    assert.deepEqual(await toast.locator(".toast-notes p").allTextContents(), [note]);
    assert.ok(!(await sous.runs.list()).some((run) => run.id === id), `run ${id} is gone`);
    if (size === "phone") await keepsWidth(page);
    await axe(page);

    // The other toasts go after 4 seconds. This one is still there after 10. A toast that times out
    // fades for 140 ms in real time, which the fake clock does not skip, so the story waits that out
    // and checks the toast is not ending. Base UI pauses a toast's timer while the pointer is over
    // it, so the pointer moves to the corner first.
    await page.mouse.move(0, 0);
    await page.clock.fastForward(10_000);
    await page.waitForTimeout(500);
    assert.equal(await page.locator(".toast[data-ending-style]").count(), 0, "the toast is not ending");
    assert.equal(await toast.isVisible(), true);
    await toast.getByRole("button", { name: "Dismiss" }).click();
    await toast.waitFor({ state: "detached" });
    await story.close();
  });
});
