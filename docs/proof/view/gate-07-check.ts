// Gate 7's extra checks, beyond the repository's tests. Run from packages/cli:
//
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-07-check.ts
//
// build-pages.test.ts walks the workflow, reviewer, the agents list, two skills and two MCP
// servers in a real browser. Reviewer has no MCP server and runs on Claude Code. This check adds,
// on the same fixture home in Chromium at 1440x900:
//
// 1. writer's page lists its MCP server slack as a link to /mcp/slack, and its skill.
// 2. codex-fixer's page runs on Codex, and its Used by says no workflow uses it.
// 3. The workflow page's Edit is aria-disabled, a click on it goes nowhere, and keyboard focus
//    shows its hint "Editing from the page comes later". The agent page's Edit and the agents
//    list's New agent go nowhere on a click too.
// 4. A screenshot of each Build page, in docs/proof/view/gate-07/.
//
// It starts its own sous serve on port 0 on a temporary HOME and stops it at its end.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright";
import { closeBrowser, open, type Story } from "../../../packages/cli/test/helpers/browser.js";
import { fixtureHome, type Fixture } from "../../../packages/cli/test/helpers/fixture-home.js";

const SHOTS = resolve(import.meta.dirname, "gate-07");
mkdirSync(SHOTS, { recursive: true });

const squash = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();

/** The value of the row `term` in the page's dl.kv.wide lists. */
async function rowOf(main: Locator, term: string): Promise<string> {
  const terms = (await main.locator("dl.kv.wide > dt").allInnerTexts()).map(squash);
  const at = terms.indexOf(term);
  assert.ok(at >= 0, `the page has a ${term} row: ${terms.join(", ")}`);
  return squash(await main.locator("dl.kv.wide > dd").nth(at).innerText());
}

/** A click on a disabled control leaves the page at the same address. */
async function clickGoesNowhere(page: Page, control: Locator, what: string): Promise<void> {
  const before = page.url();
  assert.equal(await control.getAttribute("aria-disabled"), "true", `${what} is aria-disabled`);
  await control.click({ force: true });
  await page.waitForTimeout(300);
  assert.equal(page.url(), before, `a click on ${what} goes nowhere`);
}

// One fixture home, one sous serve and one page for the four cases, which run in order.
let fixture: Fixture;
let url: string;
let story: Story;
let page: Page;
let main: Locator;
let web: string;
let here: string;
/** What the fixture's world stops at the end: its sous serve and its folders. */
const cleanups: Array<() => void> = [];

before(async () => {
  fixture = fixtureHome({ after: (fn) => void cleanups.push(fn) });
  url = await fixture.world.serve([], fixture.here);
  story = await open(url, "desktop", "light");
  page = story.page;
  main = page.locator("#main");
  web = encodeURIComponent(fixture.projects.web);
  here = encodeURIComponent(fixture.here);
});

after(async () => {
  // The page closes first, and fails the run when it had a console error, page error or CSP violation.
  try {
    await story?.close();
  } finally {
    await closeBrowser();
    for (const fn of cleanups.reverse()) fn();
  }
});

test("writer lists its MCP server slack as a link, and its skill", async () => {
  await page.goto(new URL(`/agents/writer?project=${web}`, url).href);
  await main.getByRole("heading", { level: 1, name: "writer" }).waitFor({ state: "visible" });
  await main.locator("dl.kv.wide > dt").first().waitFor({ state: "visible" });
  for (const term of ["Avatar", "Runs on", "Model", "Effort", "Tools", "Skills", "MCP servers", "File"]) console.log(`writer ${term}: ${await rowOf(main, term)}`);
  assert.equal(await rowOf(main, "MCP servers"), "slack");
  assert.equal(await main.getByRole("link", { name: "slack" }).getAttribute("href"), "/mcp/slack");
  assert.equal(await rowOf(main, "Skills"), "release-notes");
  assert.equal(await rowOf(main, "Model"), "sonnet");
  assert.equal(await rowOf(main, "Effort"), "low");
  // The file's tools line, in its order, and nothing else. agents.ts adds mcp__slack to the allow
  // list so the agent's MCP servers still run, and the page leaves it out (decision 168).
  assert.equal(await rowOf(main, "Tools"), "Read, Grep, Bash(git log:*)");
  assert.match(await rowOf(main, "File"), /web\/\.claude\/agents\/writer\.md$/);
  assert.equal(squash(await main.getByRole("heading", { level: 2, name: /^Used by/ }).textContent()), "Used by 1");
  assert.equal(await main.locator("a.row", { hasText: "release-notes" }).count(), 1, "Used by links release-notes");
  await page.screenshot({ path: join(SHOTS, "agent-writer.png"), fullPage: true });
  await main.getByRole("link", { name: "slack" }).click();
  await page.waitForURL((address) => address.pathname === "/mcp/slack");
  await main.getByRole("heading", { level: 1, name: "slack" }).waitFor({ state: "visible" });
  await page.screenshot({ path: join(SHOTS, "mcp-slack.png"), fullPage: true });
  });

test("codex-fixer runs on Codex, and no workflow uses it", async () => {
  await page.goto(new URL("/agents/codex-fixer?project=~", url).href);
  await main.getByRole("heading", { level: 1, name: "codex-fixer" }).waitFor({ state: "visible" });
  await main.locator("dl.kv.wide > dt").first().waitFor({ state: "visible" });
  assert.equal(await rowOf(main, "Runs on"), "Codex");
  assert.match(await rowOf(main, "File"), /\.codex\/agents\/codex-fixer\.toml$/);
  assert.equal(squash(await main.getByRole("heading", { level: 2, name: /^Used by/ }).textContent()), "Used by 0");
  await main.getByText("No workflow uses it yet.", { exact: false }).waitFor({ state: "visible" });
  await page.screenshot({ path: join(SHOTS, "agent-codex-fixer.png"), fullPage: true });
  });

test("the workflow page's Edit is a disabled hint, by mouse and by keyboard", async () => {
  await page.goto(new URL(`/workflows/implement-ticket?project=${here}`, url).href);
  await page.locator('#canvas .node[data-member="reviewer"]').waitFor({ state: "visible" });
  await page.getByRole("complementary", { name: "Workflow details" }).waitFor({ state: "visible" });
  await page.screenshot({ path: join(SHOTS, "workflow-implement-ticket.png") });
  const edit = page.locator(".run-top").getByRole("button", { name: "Edit", exact: true });
  await clickGoesNowhere(page, edit, "the workflow's Edit");
  await page.mouse.move(0, 0);
  // Tab from the page's heading reaches Edit, whose keyboard focus shows the hint.
  await page.getByRole("heading", { level: 1, name: "implement-ticket" }).click();
  for (let press = 0; press < 60 && (await edit.and(page.locator(":focus")).count()) === 0; press += 1) await page.keyboard.press("Tab");
  assert.equal(await edit.and(page.locator(":focus")).count(), 1, "Tab reaches the workflow's Edit");
  await page.getByText("Editing from the page comes later", { exact: true }).first().waitFor({ state: "visible" });
  await page.screenshot({ path: join(SHOTS, "workflow-edit-hint.png") });
  });

test("the agent page's Edit and the agents list's New agent go nowhere on a click", async () => {
  await page.goto(new URL("/agents/reviewer?project=~", url).href);
  await main.getByRole("heading", { level: 1, name: "reviewer" }).waitFor({ state: "visible" });
  await page.screenshot({ path: join(SHOTS, "agent-reviewer.png"), fullPage: true });
  await clickGoesNowhere(page, main.getByRole("button", { name: "Edit", exact: true }), "the agent's Edit");
  await page.goto(new URL("/agents", url).href);
  await main.getByRole("heading", { level: 1, name: "Agents" }).waitFor({ state: "visible" });
  const newAgent = main.getByRole("button", { name: /New agent/ });
  await clickGoesNowhere(page, newAgent, "the agents list's New agent");
  await page.mouse.move(0, 0);
  await newAgent.hover();
  await page.getByText("Creating agents from the page comes later", { exact: true }).first().waitFor({ state: "visible" });
  await page.screenshot({ path: join(SHOTS, "agents-new-agent-hint.png") });
  await page.goto(new URL("/skills/reviewing?project=~", url).href);
  await main.getByRole("heading", { level: 1, name: "reviewing" }).waitFor({ state: "visible" });
  await page.screenshot({ path: join(SHOTS, "skill-reviewing.png"), fullPage: true });
});
