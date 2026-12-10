// The page shots of story 3, gate 2. It opens one page that `sous serve` sends in Chromium, waits
// for what the scene names to show, checks it, and saves a screenshot under the walk-through's
// folder. The scenes:
//
//   node page-3.mjs <base url> <sous home> <out folder> helpers <lead run> <file>
//       The lead's page: one "started a helper" line per helper in the lead's record.
//   node page-3.mjs <base url> <sous home> <out folder> card <lead run> <helper run> <file>
//       The helper's card on the lead's page: its Why, What and Settings, as the record has them.
//   node page-3.mjs <base url> <sous home> <out folder> head <helper run> <file>
//       The helper's own page: "Started by <member> in run <lead>: <why>" and its brief.
//   node page-3.mjs <base url> <sous home> <out folder> asked <lead run> <helper run> <file>
//       The helper's card while its question waits, "Asked <member>: <question>", over the lead's
//       page, whose thread has "<helper> asked you, and <member> answers in your place, since this
//       run is hands-off." with the question.
//   node page-3.mjs <base url> <sous home> <out folder> told <lead run> <file>
//       The lead's page after the person's sous tell: the message headed "You to".
//   node page-3.mjs <base url> <sous home> <out folder> answered <helper run> <file>
//       The helper's own page after the answer: its starter's message headed "<member> to", not
//       "You to".
//   node page-3.mjs <base url> <sous home> <out folder> end <lead run> <file>
//       The lead's page once the run is done: the end line and the result's first line.
//
// It reads the expected values from the run records, as a person can, prints one line per case,
// "ok" or "FAIL", and exits 1 when a case fails. Playwright comes from packages/cli, which the
// repository's tests install.

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const { chromium } = createRequire(join(repo, "packages/cli/package.json"))("playwright");

const [base, home, out, scene, ...rest] = process.argv.slice(2);
const record = (id) => JSON.parse(readFileSync(join(home, "runs", id, "run.json"), "utf8"));
const thread = (id) => {
  const file = join(home, "runs", id, "messages.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
};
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

/** The first line of a text, as the page shows a long one in a line. */
const firstLine = (text) => String(text ?? "").split("\n")[0].trim();
/** A short piece of a text to look for, from its start: the page may cut a long line. */
const piece = (text, n = 60) => firstLine(text).slice(0, n);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const shot = (file) => page.screenshot({ path: join(out, file), fullPage: false });

try {
  if (scene === "helpers") {
    const [lead, file] = rest;
    const r = record(lead);
    await page.goto(`${base}/runs/${lead}`);
    const lines = page.locator(".line");
    for (const h of r.helpers ?? []) {
      const line = lines.filter({ hasText: "started a helper" }).filter({ hasText: h.name });
      ok(await has(line, h.name), `the lead's page has the line "${h.member} started a helper, ${h.name}, to ..."`);
    }
    ok((await lines.filter({ hasText: "started a helper" }).count()) === (r.helpers ?? []).length, `it has ${(r.helpers ?? []).length} such lines, one per helper in the record`);
    await shot(file);
  } else if (scene === "card") {
    const [lead, helper, file] = rest;
    const h = record(helper);
    const name = h.parent.name;
    await page.goto(`${base}/runs/${lead}/${helper}`);
    const kv = page.locator(".pop dl.kv");
    ok(await has(kv, `Why${h.parent.why}`), `${name}'s card: Why reads "${h.parent.why}"`);
    const members = Object.entries(h.team.members);
    if (h.workflow === undefined && members.length === 1) {
      const [member, m] = members[0];
      const program = h.agents[member]?.program ?? "claude";
      const model = m.model ?? h.agents[member]?.model;
      const effort = m.effort ?? h.agents[member]?.effort;
      const what = h.agents[member]?.file ? `The agent ${member}` : "A plain session";
      ok(await has(kv, `What${what}`), `${name}'s card: What reads "${what}"`);
      const settings = `${PROGRAMS[program]}, ${[model ?? "the program's default model", effort ? `${effort} effort` : undefined].filter(Boolean).join(", ")}`;
      ok(await has(kv, `Settings${settings}`), `${name}'s card: Settings reads "${settings}"`);
    }
    // The card shortens a path under the person's home, so the check reads the folder's last part.
    const last = h.folder.split("/").at(-1);
    ok(await has(kv, last), `${name}'s card: Folder ends in ${last}`);
    if (h.branch) ok(await has(kv, `Branch${h.branch}`), `${name}'s card: Branch reads ${h.branch}`);
    await shot(file);
  } else if (scene === "head") {
    const [helper, file] = rest;
    const h = record(helper);
    await page.goto(`${base}/runs/${helper}`);
    const meta = page.locator(".run-top .meta");
    const line = `Started by ${h.parent.member} in run ${h.parent.run}: ${h.parent.why}`;
    ok(await has(meta, line), `${h.parent.name}'s page: its head reads "${line}"`);
    const brief = page.locator(".msg").filter({ has: page.locator(".tag", { hasText: "brief" }) }).first();
    ok(await has(brief.locator(".mh .to-l"), `${h.parent.member} to`), `${h.parent.name}'s page: its brief is headed "${h.parent.member} to", the member that started it`);
    await shot(file);
  } else if (scene === "asked") {
    const [lead, helper, file] = rest;
    const h = record(helper);
    const asked = thread(helper).find((m) => m.from === h.parent.name && m.to === "person");
    if (ok(asked !== undefined, `${h.parent.name} asked the person, at seq ${asked?.seq}`)) {
      await page.goto(`${base}/runs/${lead}/${helper}`);
      const want = `Asked ${h.parent.member}: ${piece(asked.text)}`;
      ok(await has(page.locator(".pop .now"), want), `${h.parent.name}'s card: Now reads "${want}..."`);
      if (record(lead).handsOff) {
        const line = `${h.parent.name} asked you, and ${h.parent.member} answers in your place, since this run is hands-off.`;
        ok(await has(page.locator(".line"), line), `the lead's thread: "${line}"`);
      }
      const sent = page.locator(".msg").filter({ hasText: piece(asked.text) });
      ok(await has(sent, piece(asked.text)), `the lead's thread shows the question as a message from ${h.parent.name}`);
      await shot(file);
    }
  } else if (scene === "told") {
    const [lead, file] = rest;
    const told = thread(lead).filter((m) => m.from === "person" && !m.by && !m.brief && m.to !== undefined);
    if (ok(told.length > 0, `the lead's thread has ${told.length} message(s) from the person after the brief`)) {
      await page.goto(`${base}/runs/${lead}`);
      const mine = page.locator(".msg.me").filter({ hasText: piece(told.at(-1).text, 40) });
      ok(await has(mine.locator(".mh .to-l"), "You to"), `the lead's page: the person's message "${piece(told.at(-1).text, 40)}..." is headed "You to"`);
      await mine.first().scrollIntoViewIfNeeded().catch(() => {});
      await shot(file);
    }
  } else if (scene === "answered") {
    const [helper, file] = rest;
    const h = record(helper);
    const answers = thread(helper).filter((m) => m.to === h.parent.name && m.by?.run === h.parent.run && m.by.member === h.parent.member);
    if (ok(answers.length > 0, `${h.parent.name}'s thread has ${answers.length} message(s) by ${h.parent.member} of run ${h.parent.run}`)) {
      await page.goto(`${base}/runs/${helper}`);
      const mine = page.locator(".msg.me").filter({ hasText: piece(answers[0].text, 40) });
      ok(await has(mine.locator(".mh .to-l"), `${h.parent.member} to`), `${h.parent.name}'s page: the answer is headed "${h.parent.member} to", not "You to"`);
      await mine.first().scrollIntoViewIfNeeded().catch(() => {});
      await shot(file);
    }
  } else if (scene === "end") {
    const [lead, file] = rest;
    const r = record(lead);
    await page.goto(`${base}/runs/${lead}`);
    const end = page.locator(".line.end");
    ok(await has(end, "The run is done. The last message is its result."), `the lead's page ends with "The run is done. The last message is its result."`);
    const result = page.locator(".msg.result");
    ok(await has(result, piece(r.result, 40)), `the result shows, with its first line "${firstLine(r.result)}"`);
    await end.first().scrollIntoViewIfNeeded().catch(() => {});
    await shot(file);
  } else {
    ok(false, `no scene ${scene}`);
  }
} catch (error) {
  ok(false, `the page threw: ${error.message.split("\n")[0]}`);
  await shot(`error-${scene}.png`).catch(() => {});
} finally {
  await browser.close();
}
process.exit(failures ? 1 : 0);
