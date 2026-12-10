// The page checks of story 2, gate 5. It opens the page `sous serve` sends in Chromium, checks the
// card of a helper whose question waits for its starter ("Asked lead:" with the question), looks
// for a stop button on the card of a helper that works, stops that helper from the page, and saves
// a screenshot of each step under the gate's folder.
//
//   node page-2.mjs <base url> <sous home> <out folder> <lead run> <asking helper run> <helper to stop>
//
// It prints one line per case, "ok" or "FAIL", and exits 1 when a case fails. When the helper's card
// has no stop button, it says so as a FAIL and stops the helper with the Stop on the helper's own
// run page instead, so the checks of the starter's message can still run. It prints
// STOPPED_FROM=card or STOPPED_FROM=run-head. Playwright comes from packages/cli, which the
// repository's tests install.

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const { chromium } = createRequire(join(repo, "packages/cli/package.json"))("playwright");

const [base, home, out, lead, asking, toStop] = process.argv.slice(2);
const record = (id) => JSON.parse(readFileSync(join(home, "runs", id, "run.json"), "utf8"));
const thread = (id) => {
  const file = join(home, "runs", id, "messages.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
};

let failures = 0;
const ok = (cond, text) => {
  console.log(`     ${cond ? "ok  " : "FAIL"} ${text}`);
  if (!cond) failures++;
  return cond;
};

/** Whether `locator` holds `text` within the wait, which the page's one-second refetch can need. */
async function has(locator, text, timeout = 15000) {
  try {
    await locator.filter({ hasText: text }).first().waitFor({ timeout });
    return true;
  } catch {
    return false;
  }
}

/** Waits until the run's record has the status, for 30 seconds at most. */
async function until(id, status) {
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    if (record(id).status === status) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const shot = (name) => page.screenshot({ path: join(out, name), fullPage: false });

try {
  // The card of the helper whose question waits for its starter.
  const q = record(asking);
  const question = thread(asking).filter((m) => m.to === "person" && m.from === q.parent.name).at(-1)?.text ?? "";
  console.log(`   the card of ${q.parent.name}, run ${asking}, whose question waits for ${q.parent.member}:`);
  await page.goto(`${base}/runs/${lead}/${asking}`);
  const card = page.locator(".pop");
  ok(await has(card, q.parent.name), `its card opens, at /runs/${lead}/${asking}`);
  const asked = `Asked ${q.parent.member}: ${question}`;
  ok(q.parent.member === "lead" && (await has(card.locator(".now"), asked)), `its Now reads "${asked}"`);
  await shot("card-asked-lead.png");

  // The card of the helper that works, and its stop button.
  const s = record(toStop);
  console.log(`   the card of ${s.parent.name}, run ${toStop}, which works:`);
  await page.goto(`${base}/runs/${lead}/${toStop}`);
  ok(await has(card, s.parent.name), `its card opens, at /runs/${lead}/${toStop}`);
  ok(await has(card.locator(".now"), "Working on its task."), `its Now reads "Working on its task."`);
  const cardStop = card.getByRole("button", { name: /stop/i });
  const buttons = await card.getByRole("button").allInnerTexts();
  const onCard = (await cardStop.count()) > 0;
  ok(onCard, `its card has a stop button; the card's buttons are ${JSON.stringify(buttons)}`);
  await shot("card-working.png");

  let from;
  if (onCard) {
    await cardStop.first().click();
    from = "card";
  } else {
    // The page's Stop of the helper's run, on the run head of the helper's own page.
    await page.goto(`${base}/runs/${toStop}`);
    const headStop = page.locator(".run-top").getByRole("button", { name: "Stop" });
    ok(await headStop.isVisible({ timeout: 15000 }).catch(() => false), `the helper's own page, /runs/${toStop}, has Stop on its run head`);
    await shot("helper-page-before-stop.png");
    await headStop.click();
    from = "run-head";
  }
  console.log(`STOPPED_FROM=${from}`);
  ok(await until(toStop, "stopped"), `the helper's run is stopped after the click: ${record(toStop).status}`);
  await page.waitForTimeout(1500);
  await shot("helper-page-after-stop.png");

  // The starter's page, with the stop message in its thread.
  const text = `The helper ${s.parent.name} was stopped before it sent a result.`;
  await page.goto(`${base}/runs/${lead}`);
  ok(await has(page.locator("body"), text), `the lead's page shows "${text}"`);
  await shot("lead-page-stop-message.png");
  await page.goto(`${base}/runs/${lead}/${toStop}`);
  ok(await has(card.locator(".now"), "Stopped before it sent a result."), `the stopped helper's card reads "Stopped before it sent a result."`);
  await shot("card-stopped.png");
} finally {
  await browser.close();
}
process.exit(failures ? 1 : 0);
