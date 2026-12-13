// The page checks of story 2, gate 5. It opens the page `sous serve` sends in Chromium, checks the
// card of a helper whose question waits for its starter ("Asked lead:" with the question), checks
// the own page of a helper on Codex (its solo card reads "a plain Codex session", or names its agent
// file, and its brief is headed with the member that started it, not with "You"), stops that helper
// with the Stop on its own page, and saves a screenshot of each step under the gate's folder.
//
//   node page-2.mjs <base url> <sous home> <out folder> <lead run> <asking helper run> <helper to stop>
//
// It prints one line per case, "ok" or "FAIL", and exits 1 when a case fails. Playwright comes from
// packages/cli, which the repository's tests install.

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

/** The text of the first match of `locator` once it shows, or undefined after the wait. */
async function textOf(locator, timeout = 15000) {
  try {
    await locator.first().waitFor({ timeout });
    return (await locator.first().innerText()).trim();
  } catch {
    return undefined;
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

  // The card of the helper that works, as it stands before the stop.
  const s = record(toStop);
  const sMember = Object.keys(s.team.members)[0];
  const sProgram = s.team.members[sMember].harness ?? s.agents[sMember]?.program ?? "claude";
  const sAgentFile = s.agents[sMember]?.file;
  console.log(`   the card of ${s.parent.name}, run ${toStop}, which works on ${sProgram}:`);
  await page.goto(`${base}/runs/${lead}/${toStop}`);
  ok(await has(card, s.parent.name), `its card opens, at /runs/${lead}/${toStop}`);
  ok(await has(card.locator(".now"), "Working on its task."), `its Now reads "Working on its task."`);
  await shot("card-working.png");

  // The helper's own page: its solo card names its program, and the thread heads its brief with its starter.
  console.log(`   the own page of ${s.parent.name}, /runs/${toStop}:`);
  await page.goto(`${base}/runs/${toStop}`);
  ok(sProgram === "codex", `the helper runs on Codex: ${sProgram}`);
  const soloText = await textOf(page.locator(".solo-n .muted"));
  const wantSolo = sAgentFile ? `the ${sMember} agent` : "a plain Codex session";
  ok(soloText === wantSolo, `its solo card reads "${soloText}"; the gate wants "a plain Codex session", or the agent file's name (${sAgentFile ? `this helper has ${sAgentFile}` : "this helper has none"})`);
  const brief = thread(toStop).find((m) => m.brief === true);
  const pane = page.getByRole("complementary", { name: "Thread" });
  const briefRow = pane.locator(".msg").filter({ has: page.locator(".tag", { hasText: "brief" }) }).first();
  const head = await textOf(briefRow.locator(".mh .to-l"));
  ok(brief !== undefined && (await has(briefRow, brief.text.split("\n")[0].slice(0, 40))), `its thread shows the brief, #${brief?.seq}, stored from ${brief?.from} to ${brief?.to}`);
  ok(head === `${s.parent.member} to`, `the brief is headed "${head}", with the member that started it, ${s.parent.member}, and not "You to"`);
  await page.locator(".solo").first().screenshot({ path: join(out, "helper-solo-card.png") }).catch(() => {});
  await briefRow.screenshot({ path: join(out, "helper-brief.png") }).catch(() => {});

  // The page's stop: the Stop on the run head of the helper's own page.
  const headStop = page.locator(".run-top").getByRole("button", { name: "Stop" });
  ok(await headStop.isVisible({ timeout: 15000 }).catch(() => false), `the helper's own page has Stop on its run head`);
  await shot("helper-page-before-stop.png");
  await headStop.click();
  ok(await until(toStop, "stopped"), `the helper's run is stopped after the click: ${record(toStop).status}`);
  await page.waitForTimeout(1500);
  ok((await textOf(page.locator(".solo-n .muted"))) === wantSolo, `after the stop its solo card still reads "${wantSolo}"`);
  await shot("helper-page-after-stop.png");

  // The starter's page, with the stop message in its thread.
  const text = `The helper ${s.parent.name} was stopped before it sent a result.`;
  await page.goto(`${base}/runs/${lead}`);
  ok(await has(page.locator("body"), text), `the lead's page shows "${text}"`);
  await page.locator(".msg").filter({ hasText: text }).first().scrollIntoViewIfNeeded().catch(() => {});
  await shot("lead-page-stop-message.png");
  await page.goto(`${base}/runs/${lead}/${toStop}`);
  ok(await has(card.locator(".now"), "Stopped before it sent a result."), `the stopped helper's card reads "Stopped before it sent a result."`);
  await shot("card-stopped.png");
} finally {
  await browser.close();
}
process.exit(failures ? 1 : 0);
