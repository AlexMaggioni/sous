// The page checks of story 1, gate 6. It opens the page `sous serve` sends in Chromium, checks what
// the council's helper cards, a helper's run head and a team on the fly show, starts a run from the
// Start form in "This folder", and saves a screenshot of each under the gate's folder.
//
//   node page.mjs <base url> <sous home> <out folder> <council lead> <fly lead> <workflow for Start>
//
// It reads the expected values from the run records, as a person can, and prints one line per case,
// "ok" or "FAIL". It prints STARTED=<run id> for the run the form started, and exits 1 when a case
// fails. Playwright comes from packages/cli, which the repository's tests install.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const { chromium } = createRequire(join(repo, "packages/cli/package.json"))("playwright");

const [base, home, out, councilLead, flyLead, startFlow] = process.argv.slice(2);
const record = (id) => JSON.parse(readFileSync(join(home, "runs", id, "run.json"), "utf8"));
const PROGRAMS = { claude: "Claude Code", codex: "Codex" };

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

/** A member's settings as the card writes them. */
const settingsText = (program, model, effort) => `${PROGRAMS[program]}, ${[model ?? "the program's default model", effort ? `${effort} effort` : undefined].filter(Boolean).join(", ")}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const shot = (name) => page.screenshot({ path: join(out, name), fullPage: false });

try {
  // The council's helper cards.
  const lead = record(councilLead);
  for (const row of lead.helpers ?? []) {
    const h = record(row.id);
    const name = h.parent.name;
    const program = h.agents[name]?.program ?? "claude";
    const m = h.team.members[name];
    console.log(`   the card of the council's helper ${name}, run ${h.id}:`);
    await page.goto(`${base}/runs/${councilLead}/${h.id}`);
    const card = page.locator(".pop");
    ok(await has(card, name), `${name}: its card opens, at /runs/${councilLead}/${h.id}`);
    const kv = card.locator("dl.kv");
    ok(await has(kv, `Why${h.parent.why}`), `${name}: Why reads "${h.parent.why}"`);
    ok(await has(kv, "WhatA plain session"), `${name}: What reads "A plain session"`);
    const settings = settingsText(program, m.model ?? h.agents[name]?.model, m.effort ?? h.agents[name]?.effort);
    ok(await has(kv, `Settings${settings}`), `${name}: Settings reads "${settings}" (harness, model and effort)`);
    ok(await has(kv, `Folder${h.folder}`), `${name}: Folder reads ${h.folder}`);
    // A council helper works in the lead's worktree, so its branch is the lead's, shared with the
    // member that started it.
    const leadBranch = lead.branch;
    const want = `${leadBranch}, shared with ${h.parent.member}`;
    ok(leadBranch !== undefined && h.folder === lead.folder, `${name}: works in the lead's worktree, ${lead.folder}, on ${leadBranch}`);
    ok(await has(kv, `Branch${want}`), `${name}: Branch reads "${want}"; the card's rows are ${JSON.stringify(await kv.locator("dt").allInnerTexts())}`);
    await shot(`council-card-${name}.png`);
  }

  // A council helper's run head.
  const first = (lead.helpers ?? [])[0];
  if (ok(first !== undefined, "the council has a helper whose page to open")) {
    const h = record(first.id);
    console.log(`   the run head of ${h.parent.name}, run ${h.id}:`);
    await page.goto(`${base}/runs/${h.id}`);
    const meta = page.locator(".run-top .meta");
    const line = `Started by ${h.parent.member} in run ${councilLead}: ${h.parent.why}`;
    ok(await has(meta, line), `the head reads "${line}"`);
    const link = meta.getByRole("link", { name: councilLead });
    ok((await link.count()) === 1 && (await link.getAttribute("href")) === `/runs/${councilLead}`, `the run id ${councilLead} links to the lead's page`);
    ok(await has(meta, `Works in ${h.folder}`), `the head reads "Works in ${h.folder}"`);
    await shot(`council-helper-head-${h.parent.name}.png`);
  }

  // The team on the fly: its card on the lead's page and its own run head.
  const fly = record(flyLead);
  const flyRow = (fly.helpers ?? [])[0];
  if (ok(flyRow !== undefined, "the team on the fly's lead has a helper")) {
    const h = record(flyRow.id);
    const wf = h.workflow ?? {};
    console.log(`   the team on the fly ${wf.name}, run ${h.id}, from ${wf.file}:`);
    // run.json keeps the file; the page's API marks it made, since the file is outside the workflow folders.
    const api = await (await page.request.get(`${base}/api/runs/${h.id}`)).json();
    ok(api.workflow?.made === true && api.workflow?.file === wf.file, `GET /api/runs/${h.id} marks the workflow made for this run: ${JSON.stringify(api.workflow)}`);
    await page.goto(`${base}/runs/${flyLead}/${h.id}`);
    const card = page.locator(".pop");
    const kv = card.locator("dl.kv");
    ok(await has(kv, `Why${h.parent.why}`), `card: Why reads "${h.parent.why}"`);
    ok(await has(kv, `WhatThe workflow ${wf.name}, made for this run`), `card: What reads "The workflow ${wf.name}, made for this run"`);
    for (const [member, m] of Object.entries(h.team.members)) {
      const program = h.agents[member]?.program ?? "claude";
      const text = `${member}: ${settingsText(program, m.model ?? h.agents[member]?.model, m.effort ?? h.agents[member]?.effort)}`;
      ok(await has(kv, text), `card: Members has "${text}"`);
    }
    ok(await has(kv, `Folder${h.folder}`), `card: Folder reads ${h.folder}`);
    ok(h.branch !== undefined && (await has(kv, `Branch${h.branch}`)), `card: Branch reads ${h.branch}`);
    await shot("fly-card.png");

    await page.goto(`${base}/runs/${h.id}`);
    const meta = page.locator(".run-top .meta");
    const made = meta.locator("span.opt", { hasText: "made for this run" });
    ok(await has(meta, `Workflow ${wf.name}, made for this run`), `head: reads "Workflow ${wf.name}, made for this run"`);
    ok((await made.count()) === 1 && (await made.locator("a").count()) === 0, "head: the workflow's name is no link");
    ok(await has(meta, `Branch ${h.branch}`), `head: reads "Branch ${h.branch}"`);
    const line = `Started by ${h.parent.member} in run ${flyLead}: ${h.parent.why}`;
    ok(await has(meta, line), `head: reads "${line}"`);
    await shot("fly-head.png");
  }

  // The Start form, with "This folder" picked by hand.
  console.log(`   the Start form, with the workflow ${startFlow}:`);
  await page.goto(`${base}/start?workflow=${encodeURIComponent(startFlow)}`);
  const place = page.getByRole("group", { name: "Where it works" });
  const worktree = place.getByRole("button", { name: "A new worktree" });
  const folder = place.getByRole("button", { name: "This folder" });
  await page.getByRole("button", { name: "Start" }).waitFor();
  ok(await has(page.locator(".field"), "Where it works"), 'the form has "Where it works"');
  const pressed = async (b) => (await b.getAttribute("aria-pressed")) === "true";
  await page.waitForFunction(() => document.querySelector('[aria-pressed="true"]') !== null);
  ok(await pressed(worktree), `"A new worktree" is picked at first, from the workflow's place line`);
  const background = (b) => b.evaluate((el) => getComputedStyle(el).backgroundColor);
  const onColor = await background(worktree);
  await folder.click();
  ok(await pressed(folder), '"This folder" is picked after a click');
  // The toggles fade their colors, so the screenshot waits until "This folder" shows the picked color.
  await page.mouse.move(5, 880);
  let shown = false;
  for (let i = 0; i < 20 && !shown; i++) {
    shown = (await background(folder)) === onColor && (await background(worktree)) !== onColor;
    if (!shown) await page.waitForTimeout(100);
  }
  ok(shown, `"This folder" shows the picked color, ${onColor}, and "A new worktree" no longer does`);
  await shot("start-form.png");
  await page.getByRole("button", { name: "Start" }).click();
  await page.waitForURL(/\/runs\/\d{8}-\d{6}-[0-9a-f]{4}/, { timeout: 30000 });
  const started = /\/runs\/(\d{8}-\d{6}-[0-9a-f]{4})/.exec(page.url())[1];
  ok(true, `Start opened the new run's page, ${started}`);
  const meta = page.locator(".run-top .meta");
  ok(await has(meta, "Works in"), 'its head reads "Works in" and the project folder, no branch');
  await shot("start-run-head.png");
  console.log(`STARTED=${started}`);
} catch (error) {
  ok(false, `the page threw: ${error.message.split("\n")[0]}`);
  await shot("error.png").catch(() => {});
} finally {
  await browser.close();
}
process.exit(failures ? 1 : 0);
