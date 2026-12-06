// The Build pages' stories (PLAN.md gates 7 and 8, with gate 12's axe and keyboard on their
// screens). Each test starts `sous serve` with the page pnpm build makes, and opens it in
// Chromium at 1440x900 in the light and the dark theme. Each screen passes axe, and each page closes
// with no console error, page error or CSP violation.
//
// Gate 7 runs on the fixture home (helpers/fixture-home.ts), served from E's here project,
// billing-api. The implement-ticket page shows its members with their sub lines, Start "in
// billing-api", its last runs and its numbered source, which shows its focus when Tab reaches it.
// A click or Enter on reviewer opens its card, whose Agent link opens the agent. The reviewer's
// page, opened by the URL a link to it has (?project=~), shows each row, its instructions and the
// workflow that uses it. The sidebar's Agents head folds its six rows and opens them again, and its
// New agent shows its hint. The skill and MCP pages show
// their rows, slack's secret masked. Tab reaches the sidebar's New agent, Edit and the swatches,
// and each shows its hint with its focus visible.
//
// Gate 8 runs in a world of its own, with a run of the team painter,sketcher: painter hands to
// sketcher, and sketcher to done. Each agent page opens by the URL its sidebar row links to, with
// ?project= the project's dir. The painter agent's avatar line has a good shape and a bad color,
// so its page, its graph node, its thread message and its sidebar row draw the same avatar: the
// line's square in the color picked from the name. The sketcher agent has no line, so its page,
// its graph node and its sidebar row show the pick from its name, and again after a reload. sous
// check names painter's bad line.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Locator, Page } from "playwright";
import { pickAvatar } from "../../src/avatar.js";
import { axe, closeBrowser, open, type Theme } from "../helpers/browser.js";
import { fixtureHome, type Fixture } from "../helpers/fixture-home.js";
import { handoff, runToEnd, world } from "../helpers/world.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];

/** Every color an avatar line may name, as sous check lists them. */
const COLORS = "sage, lavender, teal, rose, olive, sand, slate, stone";

/** The text with its spaces made single and trimmed. */
const squash = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();

/** Each dt of the dl.kv.wide lists in `scope` with its dd's text, in the page's order. */
async function rowsOf(scope: Locator): Promise<Array<[string, string]>> {
  const terms = await scope.locator("dl.kv.wide > dt").allInnerTexts();
  const values = await scope.locator("dl.kv.wide > dd").allInnerTexts();
  assert.equal(terms.length, values.length, "each dt has its dd");
  return terms.map((term, at) => [squash(term), squash(values[at]!)]);
}

/** The value of the row `term` of `rows`. */
function rowOf(rows: Array<[string, string]>, term: string): string {
  const row = rows.find(([name]) => name === term);
  assert.ok(row, `the page has a ${term} row`);
  return row[1];
}

/** An avatar as an svg.av draws it: its g's fill and the shape inside the g. */
async function drawnAvatar(svg: Locator): Promise<{ fill: string | null; shape: string }> {
  const g = svg.locator(":scope > g");
  return { fill: await g.getAttribute("fill"), shape: await g.innerHTML() };
}

/** The first shape element's tag inside an avatar's g, such as "rect" for a square. */
const tagOf = (shape: string) => /^<(\w+)/.exec(shape)?.[1];

/** Presses Tab until `target` has the focus, and fails after 60 presses. */
async function tabTo(page: Page, target: Locator, what: string): Promise<void> {
  for (let press = 0; press < 60; press += 1) {
    if ((await target.and(page.locator(":focus")).count()) > 0) return;
    await page.keyboard.press("Tab");
  }
  assert.fail(`Tab never reached ${what}.`);
}

/** Fails unless the element with the focus draws its focus ring. */
async function focusShows(page: Page, what: string): Promise<void> {
  const ring = (await page.evaluate("[document.activeElement.matches(':focus-visible'), getComputedStyle(document.activeElement).outlineStyle]")) as [boolean, string];
  assert.deepEqual(ring, [true, "solid"], `${what} shows its focus`);
}

/** Waits until the hint `text` shows. */
const hintShows = (page: Page, text: string) => page.getByText(text, { exact: true }).first().waitFor({ state: "visible" });

/** The workflow page of implement-ticket in billing-api: the graph, the card of reviewer, and the details. */
async function workflowScreen(page: Page, url: string, fixture: Fixture): Promise<void> {
  const here = encodeURIComponent(fixture.here);
  await page.goto(new URL(`/workflows/implement-ticket?project=${here}`, url).href);
  const canvas = page.locator("#canvas");

  // Each member shows its sub line, as E's graph() writes it with no run, and done shows too.
  const subs: Array<[string, string]> = [
    ["setup", "built in, readies the worktree"],
    ["implementer", "sonnet, medium effort"],
    ["reviewer", "opus, high effort"],
    ["verifier", "sonnet, low effort"],
  ];
  for (const [member, sub] of subs) {
    const line = canvas.locator(`.node[data-member="${member}"] .ns`);
    await line.waitFor({ state: "visible" });
    assert.equal(squash(await line.textContent()), sub, `${member}'s sub line`);
  }
  await canvas.locator('.node[data-end="done"]').waitFor({ state: "visible" });
  await page.getByRole("heading", { level: 1, name: "implement-ticket" }).waitFor({ state: "visible" });
  const meta = squash(await page.locator(".run-top .meta").textContent());
  assert.match(meta, /Project billing-api/);
  assert.match(meta, /sous check passed/);

  // The details: Start in billing-api with the inputs, the last runs, and the numbered source.
  const details = page.getByRole("complementary", { name: "Workflow details" });
  await details.getByRole("button", { name: "Start", exact: true }).waitFor({ state: "visible" });
  assert.equal(squash(await details.locator(".form-foot .muted").textContent()), "in billing-api");
  await details.getByRole("textbox", { name: /^ticket/ }).waitFor({ state: "visible" });
  await details.getByRole("textbox", { name: /^test/ }).waitFor({ state: "visible" });
  assert.equal(await details.getByRole("textbox", { name: /^test/ }).inputValue(), "pnpm test");
  for (const id of ["r-1c5f", "r-3f9a", "r-4a2c", "r-7k2m"]) await details.locator(`a.row[href="/runs/${id}"]`).waitFor({ state: "visible" });
  const source = readFileSync(join(fixture.here, ".sous", "workflows", "implement-ticket.md"), "utf8").replace(/\n$/, "").split("\n");
  const numbers = await details.locator("pre.code .ln").allTextContents();
  assert.deepEqual(numbers, source.map((_, at) => String(at + 1)), "the source shows each line with its number");
  assert.ok((await details.locator("pre.code").textContent())?.includes("name: implement-ticket"), "the source shows the file");
  await axe(page);

  // Tab from the last run reaches the source, which shows its focus.
  await details.locator("a.row").last().focus();
  await tabTo(page, details.locator("pre.code"), "the source");
  await focusShows(page, "the source");

  // A click on reviewer opens its card with the Agent link. Escape closes it and gives the node the
  // focus back, and Enter on the node opens it again.
  const reviewer = canvas.locator('.node[data-member="reviewer"]');
  const card = page.getByRole("dialog", { name: "reviewer" });
  await reviewer.click();
  await card.waitFor({ state: "visible" });
  const agent = card.getByRole("link", { name: "reviewer", exact: true });
  assert.equal(await agent.getAttribute("href"), `/agents/reviewer?project=${here}`);
  await axe(page);
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
  await page.locator('#canvas .node[data-member="reviewer"]:focus').waitFor({ state: "attached" });
  await page.keyboard.press("Enter");
  await card.waitFor({ state: "visible" });

  // The Agent link opens the reviewer's page.
  await card.getByRole("link", { name: "reviewer", exact: true }).click();
  await page.waitForURL((address) => address.pathname === "/agents/reviewer" && address.searchParams.get("project") === fixture.here);
  await page.getByRole("heading", { level: 1, name: "reviewer" }).waitFor({ state: "visible" });
}

/** The reviewer's page: each row of gate 7, the instructions, Used by, and the hints reached by Tab. */
async function agentScreen(page: Page, url: string, fixture: Fixture): Promise<void> {
  await page.goto(new URL("/agents/reviewer?project=~", url).href);
  const main = page.locator("#main");
  await main.getByRole("heading", { level: 1, name: "reviewer" }).waitFor({ state: "visible" });
  await main.locator("dl.kv.wide > dt").first().waitFor({ state: "visible" });

  const rows = await rowsOf(main);
  assert.deepEqual(
    rows.map(([term]) => term),
    ["Avatar", "Runs on", "Model", "Effort", "Tools", "Skills", "MCP servers", "File"],
  );
  const avatar = rowOf(rows, "Avatar");
  assert.ok(avatar.includes("hex, lavender"), `the Avatar row says the shape and color: ${avatar}`);
  assert.ok(!avatar.includes("picked from the name"), "reviewer's line sets both keys");
  assert.ok(avatar.includes("avatar: { shape: hex, color: lavender }"), "the Avatar row shows the line");
  assert.deepEqual(await drawnAvatar(main.locator(".head svg.av")), { fill: "var(--av-lavender)", shape: (await drawnAvatar(main.locator(".av-row svg.av"))).shape });
  assert.equal(tagOf((await drawnAvatar(main.locator(".head svg.av"))).shape), "path", "a hex is a path");
  assert.equal(rowOf(rows, "Runs on"), "Claude Code");
  assert.equal(rowOf(rows, "Model"), "opus");
  assert.equal(rowOf(rows, "Effort"), "high");
  assert.equal(rowOf(rows, "Tools"), "Read, Grep, Glob, Bash(git diff:*)");
  assert.equal(rowOf(rows, "Skills"), "reviewing");
  assert.equal(await main.getByRole("link", { name: "reviewing" }).getAttribute("href"), "/skills/reviewing?project=~");
  assert.equal(rowOf(rows, "MCP servers"), "none");
  const file = join(fixture.user, ".claude", "agents", "reviewer.md");
  assert.equal(rowOf(rows, "File"), `~${file.slice(fixture.user.length)}`);

  // The instructions are the file's body, rendered as a document: each of its paragraphs is a p
  // with its whole text, and the document holds nothing else. Used by lists implement-ticket in
  // billing-api.
  const body = readFileSync(file, "utf8").split("---\n").slice(2).join("---\n").trim();
  const instructions = main.locator(".sec", { has: page.getByRole("heading", { level: 2, name: "Instructions" }) }).locator(".doc");
  assert.deepEqual(await instructions.locator(":scope > *").allInnerTexts(), body.split("\n\n"));
  assert.equal(await instructions.locator(":scope > :not(p)").count(), 0, "the agent's document is its paragraphs only");
  await main.getByRole("heading", { level: 2, name: /^Used by/ }).waitFor({ state: "visible" });
  assert.equal(squash(await main.getByRole("heading", { level: 2, name: /^Used by/ }).textContent()), "Used by 1");
  const used = main.locator("a.row", { hasText: "implement-ticket" });
  assert.equal(await used.getAttribute("href"), `/workflows/implement-ticket?project=${encodeURIComponent(fixture.here)}`);
  assert.match(squash(await used.textContent()), /Implement a ticket until its tests pass/);
  assert.equal(await main.getByRole("heading", { name: "sous check" }).count(), 0, "a good agent file has no sous check section");
  await axe(page);

  // Tab reaches the sidebar's New agent, then Edit, then the swatches, and each shows its hint.
  const newAgent = page.locator("#side").getByRole("button", { name: /New agent/ });
  await tabTo(page, newAgent, "the sidebar's New agent");
  assert.equal(await newAgent.getAttribute("aria-disabled"), "true");
  await focusShows(page, "the sidebar's New agent");
  await hintShows(page, "Creating agents from the page comes later");
  const edit = main.getByRole("button", { name: "Edit", exact: true });
  await tabTo(page, edit, "Edit");
  assert.equal(await edit.getAttribute("aria-disabled"), "true");
  await focusShows(page, "Edit");
  await hintShows(page, "Editing from the page comes later");
  const swatches = main.getByRole("group", { name: "Avatar shapes and colors" });
  await tabTo(page, swatches, "the swatches");
  await focusShows(page, "the swatches");
  await hintShows(page, "Picking it here comes with editing");
  await axe(page);
}

/** The sidebar's Agents list: its rows, its head that folds them, and the New agent hint. The list has no page of its own. */
async function agentsList(page: Page, url: string): Promise<void> {
  await page.goto(new URL("/agents/reviewer?project=~", url).href);
  const side = page.locator("#side");
  const rows = side.locator('a.nav-item[href^="/agents/"]');
  await rows.first().waitFor({ state: "visible" });
  assert.equal(await rows.count(), 6, "the sidebar lists E's five agents and setup");
  const head = side.getByRole("button", { name: "Agents 6", exact: true });
  await head.click();
  await rows.first().waitFor({ state: "hidden" });
  assert.equal(await head.getAttribute("aria-expanded"), "false");
  await head.click();
  await rows.first().waitFor({ state: "visible" });
  assert.equal(await head.getAttribute("aria-expanded"), "true");
  const newAgent = side.getByRole("button", { name: /New agent/ });
  assert.equal(await newAgent.getAttribute("aria-disabled"), "true");
  await newAgent.hover();
  await hintShows(page, "Creating agents from the page comes later");
  await axe(page);
}

/** The reviewing and security-review skill pages. */
async function skillScreens(page: Page, url: string, fixture: Fixture): Promise<void> {
  const main = page.locator("#main");
  await page.goto(new URL("/skills/reviewing?project=~", url).href);
  await main.getByRole("heading", { level: 1, name: "reviewing" }).waitFor({ state: "visible" });
  await main.locator("dl.kv.wide").waitFor({ state: "visible" });
  assert.equal(squash(await main.locator(".sub").textContent()), "What counts as a blocker in a change, and how to report it");
  let rows = await rowsOf(main);
  assert.deepEqual(rows, [
    ["File", join("~", ".claude", "skills", "reviewing", "SKILL.md")],
    ["Used by", "R reviewer"],
  ]);
  assert.equal(await main.getByRole("link", { name: "reviewer" }).getAttribute("href"), "/agents/reviewer?project=~");
  // Below the rows, the Instructions section shows SKILL.md's body as a document of one paragraph.
  const skillBody = readFileSync(join(fixture.user, ".claude", "skills", "reviewing", "SKILL.md"), "utf8").split("---\n").slice(2).join("---\n").trim();
  const instructions = main.locator(".sec", { has: page.getByRole("heading", { level: 2, name: "Instructions" }) }).locator(".doc");
  assert.deepEqual(await instructions.locator(":scope > *").allInnerTexts(), [skillBody]);
  assert.equal(await instructions.locator(":scope > :not(p)").count(), 0, "the skill's document is its one paragraph");
  await axe(page);

  await page.goto(new URL("/skills/security-review?project=~", url).href);
  await main.getByRole("heading", { level: 1, name: "security-review" }).waitFor({ state: "visible" });
  await main.locator("dl.kv.wide").waitFor({ state: "visible" });
  rows = await rowsOf(main);
  assert.deepEqual(rows, [
    ["File", join("~", ".claude", "skills", "security-review", "SKILL.md")],
    ["Used by", "No agent lists it. Agents with every skill, such as Codex ones, still load it."],
  ]);
  await axe(page);
}

/** The slack and linear MCP pages, slack's secret masked. */
async function mcpScreens(page: Page, url: string, fixture: Fixture): Promise<void> {
  const main = page.locator("#main");
  await page.goto(new URL("/mcp/slack", url).href);
  await main.getByRole("heading", { level: 1, name: "slack" }).waitFor({ state: "visible" });
  await main.locator("dl.kv.wide").first().waitFor({ state: "visible" });
  assert.deepEqual(await rowsOf(main), [
    ["Kind", "stdio"],
    ["Address", "npx @slack/mcp-server"],
    ["Scope", "project web"],
    ["Secrets", "SLACK_TOKEN=••••"],
    ["Used by", "W writer"],
  ]);
  assert.ok(!(await page.content()).includes("xoxb-fixture"), "slack's token never reaches the page");
  assert.equal(await main.getByRole("link", { name: "writer" }).getAttribute("href"), `/agents/writer?project=${encodeURIComponent(fixture.projects.web)}`);
  await axe(page);

  await page.goto(new URL("/mcp/linear", url).href);
  await main.getByRole("heading", { level: 1, name: "linear" }).waitFor({ state: "visible" });
  await main.locator("dl.kv.wide").first().waitFor({ state: "visible" });
  assert.deepEqual(await rowsOf(main), [
    ["Kind", "http"],
    ["Address", "https://mcp.linear.app/mcp"],
    ["Scope", "user"],
    ["Secrets", "none"],
    ["Used by", "I implementer"],
  ]);
  assert.equal(await main.getByRole("link", { name: "implementer" }).getAttribute("href"), "/agents/implementer?project=~");
  await axe(page);
}

test("the Build pages show a workflow, an agent, the sidebar's agents, skills and MCP servers, with their hints", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve([], fixture.here);

  for (const theme of THEMES) {
    await t.test(`in ${theme}`, async () => {
      const story = await open(url, "desktop", theme);
      const { page } = story;
      await workflowScreen(page, url, fixture);
      await agentScreen(page, url, fixture);
      await agentsList(page, url);
      await skillScreens(page, url, fixture);
      await mcpScreens(page, url, fixture);
      await story.close();
    });
  }
});

/** The address an agent's sidebar row links to: its page, with ?project= its project's dir. */
const agentPage = (name: string, project: string) => `/agents/${name}?project=${encodeURIComponent(project)}`;

/** The avatar an agent's sidebar row draws, in Build mode. The row links to exactly `href`. */
async function sidebarAvatar(page: Page, href: string): Promise<{ fill: string | null; shape: string }> {
  const row = page.locator(`#side a.nav-item[href="${href}"]`);
  await row.waitFor({ state: "visible" });
  assert.equal(await row.getAttribute("href"), href, "the row links to the agent's page");
  return drawnAvatar(row.locator("svg.av"));
}

/** The avatar the run's graph node of `member` draws. */
async function nodeAvatar(page: Page, member: string): Promise<{ fill: string | null; shape: string }> {
  const svg = page.locator(`#canvas .node[data-member="${member}"] svg.av`);
  await svg.waitFor({ state: "visible" });
  return drawnAvatar(svg);
}

/**
 * painter's page, reached by its sidebar row's address: the line's square in the color picked from
 * the name, the line as written, and sous check's problem. Its sidebar row, its graph node and its
 * thread message on the run draw the same avatar.
 */
async function painterScreens(page: Page, url: string, project: string, id: string): Promise<void> {
  const painted = pickAvatar("painter");
  const main = page.locator("#main");
  const href = agentPage("painter", project);
  await page.goto(new URL(href, url).href);
  await main.getByRole("heading", { level: 1, name: "painter" }).waitFor({ state: "visible" });
  await main.locator("dl.kv.wide > dt").first().waitFor({ state: "visible" });
  const onPage = await drawnAvatar(main.locator(".head svg.av"));
  assert.equal(onPage.fill, `var(--av-${painted.color})`);
  assert.equal(tagOf(onPage.shape), "rect", "a square is a rect");
  const avatar = rowOf(await rowsOf(main), "Avatar");
  assert.ok(avatar.includes(`square, ${painted.color}, color picked from the name`), `the Avatar row: ${avatar}`);
  assert.ok(avatar.includes("avatar: { shape: square, color: pink }"), `the Avatar row shows the line as written: ${avatar}`);
  await main.getByRole("heading", { level: 2, name: "sous check" }).waitFor({ state: "visible" });
  await main.getByText(`avatar color "pink" is not one of ${COLORS}.`).waitFor({ state: "visible" });
  assert.deepEqual(await sidebarAvatar(page, href), onPage, "painter's sidebar row draws its avatar as its page does");
  await axe(page);

  // The run's graph node and painter's message to sketcher draw it too.
  await page.goto(new URL(`/runs/${id}`, url).href);
  assert.deepEqual(await nodeAvatar(page, "painter"), onPage, "painter's graph node draws its avatar as its page does");
  const message = page.locator('#pane .msg[data-route="painter>sketcher"] .av-b svg.av');
  await message.waitFor({ state: "visible" });
  assert.deepEqual(await drawnAvatar(message), onPage, "the thread draws painter's avatar as its page does");
  await axe(page);
}

/**
 * sketcher has no line: its page, reached by its sidebar row's address, its sidebar row and its
 * graph node on the run show the pick from its name, at first and after a reload.
 */
async function sketcherScreens(page: Page, url: string, project: string, id: string): Promise<void> {
  const sketched = pickAvatar("sketcher");
  const picked = { fill: `var(--av-${sketched.color})`, tag: "circle" };
  const main = page.locator("#main");
  const href = agentPage("sketcher", project);
  await page.goto(new URL(href, url).href);
  let head: { fill: string | null; shape: string } | undefined;
  for (const when of ["at first", "after a reload"]) {
    await main.getByRole("heading", { level: 1, name: "sketcher" }).waitFor({ state: "visible" });
    await main.locator("dl.kv.wide > dt").first().waitFor({ state: "visible" });
    const drawn = await drawnAvatar(main.locator(".head svg.av"));
    assert.deepEqual({ fill: drawn.fill, tag: tagOf(drawn.shape) }, picked, `sketcher's page ${when}`);
    if (head) assert.deepEqual(drawn, head, `sketcher's page draws the same avatar ${when}`);
    head = drawn;
    const avatar = rowOf(await rowsOf(main), "Avatar");
    assert.ok(avatar.includes(`circle, ${sketched.color}, picked from the name`), `sketcher's Avatar row ${when}: ${avatar}`);
    assert.ok(avatar.includes(`avatar: { shape: circle, color: ${sketched.color} }`), `sketcher's Avatar row shows the line that would set it ${when}: ${avatar}`);
    assert.deepEqual(await sidebarAvatar(page, href), drawn, `sketcher's sidebar row ${when}`);
    await axe(page);
    if (when === "at first") await page.reload({ waitUntil: "load" });
  }
  assert.ok(head);

  await page.goto(new URL(`/runs/${id}`, url).href);
  for (const when of ["at first", "after a reload"]) {
    assert.deepEqual(await nodeAvatar(page, "sketcher"), head, `sketcher's graph node draws its avatar as its page does ${when}`);
    await axe(page);
    if (when === "at first") await page.reload({ waitUntil: "load" });
  }
}

test("an avatar line sets the avatar everywhere the agent shows, a missing line picks from the name, and sous check names a bad line", async (t) => {
  // The fake's rules: painter hands its work to sketcher, and sketcher hands to done.
  const w = world(t, [
    { system: "You paint", calls: [handoff("Painted the fence.", "sketcher")], answer: "Passed it on." },
    { system: "You sketch", calls: [handoff("Sketched the plan.", "done")], answer: "Done." },
  ]);
  w.agent("painter", "---\nname: painter\ndescription: Paints the fence\navatar: { shape: square, color: pink }\n---\nYou paint.\n");
  w.agent("sketcher", "---\nname: sketcher\ndescription: Sketches the plan\n---\nYou sketch.\n");
  const painterFile = join(w.projectDir, ".claude", "agents", "painter.md");

  // The line's square differs from the pick, so a square shows the line won. sketcher's pick is a
  // circle, which its tag names.
  assert.notEqual(pickAvatar("painter").shape, "square", "painter's pick is not the line's square");
  assert.equal(pickAvatar("sketcher").shape, "circle", "sketcher's pick is a circle");

  const checked = await w.sous("check", "painter");
  assert.equal(checked.code, 1, checked.stdout + checked.stderr);
  assert.ok((checked.stdout + checked.stderr).includes(`${painterFile}: avatar color "pink" is not one of ${COLORS}.`), checked.stdout + checked.stderr);

  const run = await runToEnd(w, "--team", "painter,sketcher", "Paint the fence.");
  assert.equal(run.status, "done", JSON.stringify(run));
  const url = await w.serve();

  for (const theme of THEMES) {
    await t.test(`in ${theme}`, async () => {
      const story = await open(url, "desktop", theme);
      await painterScreens(story.page, url, w.projectDir, run.id);
      await sketcherScreens(story.page, url, w.projectDir, run.id);
      await story.close();
    });
  }
});
