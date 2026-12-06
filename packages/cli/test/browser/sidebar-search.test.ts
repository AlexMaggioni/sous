// The stories of the sidebar that hides and the search palette. Each test starts `sous serve` in
// E's here project of the fixture home (helpers/fixture-home.ts), with the page pnpm build makes,
// and opens it in Chromium at 1440x900 in the light and the dark theme, and at 375x812 where the
// phone has its own way. Each page closes with no console error, page error or CSP violation.
//
// Above 760 wide the sidebar hides by its Hide button, shows by the main area's Show button, and
// toggles by Cmd+B on a Mac (Ctrl+B elsewhere), and the choice survives a reload. The Show button
// covers no heading, button, link or field on Home, a run page, a workflow page and an agent page,
// at 1440x900, 1180x820 and 1100x760, and no screen scrolls sideways.
//
// Cmd+K (Ctrl+K) opens the palette. Typing part of a name and Enter opens the page of a workflow,
// a run, an agent and an MCP server. axe finds no serious or critical issue with it open.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Locator, Page } from "playwright";
import type { AgentRow, Home, WorkflowRow } from "@sous-run/view";
import { homeOf } from "../../src/api.js";
import { homePaths } from "../../src/home.js";
import { axe, closeBrowser, open, settled, type Theme } from "../helpers/browser.js";
import { fixtureHome } from "../helpers/fixture-home.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];
const LABEL = "Search runs, workflows, agents, skills and MCP servers";

const fixture = fixtureHome({ after });
const url = await fixture.world.serve([], fixture.here);

/** GET `path` of the server, as JSON. */
async function get<T>(path: string): Promise<T> {
  const answer = await fetch(new URL(path, url));
  assert.equal(answer.status, 200, `GET ${path}`);
  return (await answer.json()) as T;
}

const home: Home = homeOf(homePaths(fixture.world.home), fixture.here);
const workflows = await get<WorkflowRow[]>("api/workflows");
const agents = await get<AgentRow[]>("api/agents");
const run = home.runs.find((row) => row.id === "r-7k2m");
assert.ok(run, "the fixture has the run r-7k2m");
const ticket = workflows.find((row) => row.name === "implement-ticket");
const triage = workflows.find((row) => row.name === "triage");
const writer = agents.find((row) => row.name === "writer");
assert.ok(ticket && triage && writer, "the fixture has the implement-ticket and triage workflows and the writer agent");
// The run's title ends in its ticket, such as TK-142, which the palette finds it by.
const runTicket = /TK-\d+/.exec(run.title)?.[0];
assert.ok(runTicket, "the run's title names its ticket");
const place = (row: { project?: { dir: string } }) => row.project?.dir ?? "~";

/** The four pages the Show button must leave clear, with the heading each shows. */
const PAGES = [
  { name: "Home", path: "/", heading: "Home" },
  { name: "a run page", path: `/runs/${run.id}`, heading: run.title },
  { name: "a workflow page", path: `/workflows/implement-ticket?project=${encodeURIComponent(place(ticket))}`, heading: "implement-ticket" },
  { name: "an agent page", path: `/agents/writer?project=${encodeURIComponent(place(writer))}`, heading: "writer" },
];

/** The elements a scroll box of the page scrolls sideways, as width.test.ts measures them. */
const SIDEWAYS = `[document.documentElement, document.body, document.querySelector("main"), ...document.querySelectorAll(".scroll")]
  .filter((el) => el && !el.matches("#canvas, pre, .out") && el.scrollWidth > el.clientWidth)
  .map((el) => \`\${el.tagName.toLowerCase()}\${el.id ? "#" + el.id : ""}\${[...el.classList].map((name) => "." + name).join("")} \${el.scrollWidth}/\${el.clientWidth}\`)`;

/**
 * Each heading, button, link or field of the main area that the Show button overlaps, named by its
 * tag and its text. Only what shows counts: a box with no size or hidden by CSS covers nothing.
 */
const COVERED = `(() => {
  const show = document.querySelector('[aria-label="Show the sidebar"]');
  const mine = show.getBoundingClientRect();
  const parts = document.querySelectorAll('main :is(h1, h2, h3, button, a, input, textarea, select, [role="button"], [role="tab"], [tabindex="0"])');
  return [...parts]
    .filter((el) => el !== show && !show.contains(el))
    .filter((el) => {
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(el).visibility === "hidden") return false;
      return box.left < mine.right && box.right > mine.left && box.top < mine.bottom && box.bottom > mine.top;
    })
    .map((el) => el.tagName.toLowerCase() + " " + (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 40));
})()`;

const hideButton = (page: Page) => page.getByRole("button", { name: "Hide the sidebar" });
const showButton = (page: Page) => page.getByRole("button", { name: "Show the sidebar" });
/** Whether the element `locator` finds has the page's focus. */
const focused = (locator: Locator) => locator.evaluate((element) => element.matches(":focus"));
/** The script that says whether the highlighted option's name is `name`. */
const highlights = (name: string) => `document.querySelector('[role="option"][aria-selected="true"] .t')?.textContent === ${JSON.stringify(name)}`;
const sideState = (page: Page) => page.locator("#app").getAttribute("data-side");
const palette = (page: Page) => page.getByRole("dialog", { name: "Search" });

/** Waits until the main area shows the heading `name`. */
const headingOf = (page: Page, name: string) => page.locator("main").getByRole("heading", { level: 1, name, exact: true }).waitFor({ state: "visible" });

test("the sidebar hides and shows by its buttons and by the shortcut, and keeps the choice through a reload", async (t) => {
  for (const theme of THEMES) {
    await t.test(`in ${theme}`, async () => {
      const story = await open(url, "desktop", theme);
      const { page } = story;
      await headingOf(page, "Home");
      assert.equal(await sideState(page), "shown");
      assert.match((await hideButton(page).getAttribute("title")) ?? "", /^Hide the sidebar \((⌘B|Ctrl\+B)\)$/);

      // The Hide button hides it, and the focus goes to Show.
      await hideButton(page).click();
      assert.equal(await sideState(page), "hidden");
      // The sidebar slides out, and shows until its slide ends.
      await settled(page);
      assert.equal(await page.locator("#side").isVisible(), false);
      assert.ok(await focused(showButton(page)), "Show has the focus");
      const main = await page.locator("main").boundingBox();
      assert.equal(main?.x, 0, "the main area starts at the left edge");
      assert.equal(main?.width, 1440, "the main area takes the full width");

      // Through a reload it stays hidden, and the shortcut shows it.
      await page.reload({ waitUntil: "load" });
      await headingOf(page, "Home");
      assert.equal(await sideState(page), "hidden");
      await page.locator("body").click({ position: { x: 700, y: 600 } });
      await page.keyboard.press("ControlOrMeta+B");
      assert.equal(await sideState(page), "shown");
      assert.equal(await page.locator("#side").isVisible(), true);

      // Through a reload it stays shown. The shortcut hides it from a field too, and Show brings it
      // back with the focus on Hide.
      await page.reload({ waitUntil: "load" });
      await headingOf(page, "Home");
      assert.equal(await sideState(page), "shown");
      await page.goto(new URL("/start?size=session", url).href, { waitUntil: "load" });
      await headingOf(page, "Start a run");
      const field = page.locator("main textarea").first();
      await field.focus();
      await page.keyboard.press("ControlOrMeta+B");
      assert.equal(await sideState(page), "hidden");
      assert.equal(await focused(field), true, "the field keeps the focus");
      await showButton(page).click();
      assert.equal(await sideState(page), "shown");
      assert.ok(await focused(hideButton(page)), "Hide has the focus");
      await story.close();
    });
  }
});

test("the Show button covers nothing on Home, a run page, a workflow page and an agent page, and no screen scrolls sideways", async (t) => {
  for (const theme of THEMES) {
    for (const size of [
      { width: 1440, height: 900 },
      { width: 1180, height: 820 },
      { width: 1100, height: 760 },
    ]) {
      await t.test(`at ${size.width}x${size.height} in ${theme}`, async () => {
        const story = await open(url, "desktop", theme);
        const { page } = story;
        await page.setViewportSize(size);
        await headingOf(page, "Home");
        await hideButton(page).click();
        for (const shown of PAGES) {
          await page.goto(new URL(shown.path, url).href, { waitUntil: "load" });
          await headingOf(page, shown.heading);
          await showButton(page).waitFor({ state: "visible" });
          assert.deepEqual(await page.evaluate(COVERED), [], `The Show button covers a part of ${shown.name}.`);
          assert.deepEqual(await page.evaluate(SIDEWAYS), [], `${shown.name} scrolls sideways with the sidebar hidden.`);
        }
        await story.close();
      });
    }
  }
});

/** Opens the palette by the shortcut, types `query`, checks the first option is `name`, and presses Enter. */
async function pick(page: Page, query: string, name: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+K");
  const field = page.getByRole("combobox", { name: LABEL });
  await field.waitFor({ state: "visible" });
  assert.ok(await focused(field), "the field has the focus");
  await page.keyboard.type(query);
  const first = palette(page).locator('[role="option"][aria-selected="true"] .t');
  const found = await page
    .waitForFunction(highlights(name))
    .then(() => true)
    .catch(() => false);
  const options = await palette(page).getByRole("option").evaluateAll((all) => all.map((one) => `${one.getAttribute("aria-selected")} ${one.querySelector(".t")?.textContent}`));
  assert.ok(found, `"${query}" did not highlight ${name} first:\n${options.join("\n")}`);
  assert.equal(await first.textContent(), name);
  await page.keyboard.press("Enter");
  await palette(page).waitFor({ state: "detached" });
}

test("Cmd+K finds a workflow, a run, an agent and an MCP server, and Enter opens its page", async (t) => {
  for (const theme of THEMES) {
    await t.test(`in ${theme}`, async () => {
      const story = await open(url, "desktop", theme);
      const { page } = story;
      await headingOf(page, "Home");

      await page.keyboard.press("ControlOrMeta+K");
      await palette(page).waitFor({ state: "visible" });
      // The Build lists load as it opens, so each group shows once its list came.
      for (const heading of ["Runs", "Workflows", "Agents", "Skills", "MCP servers"]) {
        await palette(page).getByRole("group", { name: heading }).waitFor({ state: "visible" });
      }
      await axe(page);
      assert.deepEqual(await page.evaluate(SIDEWAYS), [], "the page scrolls sideways with the palette open");
      await page.keyboard.press("Escape");
      await palette(page).waitFor({ state: "detached" });

      // The runs of implement-ticket carry its name in their titles, so the workflow the story
      // finds by part of its name is triage, the user's, which no run carries.
      await pick(page, "triag", "triage");
      await page.waitForURL((address) => address.pathname === "/workflows/triage" && address.searchParams.get("project") === place(triage));
      await headingOf(page, "triage");

      await pick(page, runTicket, run.title);
      await page.waitForURL((address) => address.pathname === `/runs/${run.id}`);
      await headingOf(page, run.title);

      await pick(page, "writ", "writer");
      await page.waitForURL((address) => address.pathname === "/agents/writer" && address.searchParams.get("project") === place(writer));
      await headingOf(page, "writer");

      await pick(page, "githu", "github");
      await page.waitForURL((address) => address.pathname === "/mcp/github");
      await headingOf(page, "github");

      // With no match the palette says so.
      await page.keyboard.press("ControlOrMeta+K");
      await page.keyboard.type("zzqqxx");
      await palette(page).getByText('Nothing matches "zzqqxx".').waitFor({ state: "visible" });
      await axe(page);
      await page.keyboard.press("ControlOrMeta+K");
      await palette(page).waitFor({ state: "detached" });
      await story.close();
    });
  }
});

test("at 375 the shortcut leaves the drawer alone, and the topbar's Search opens the palette", async (t) => {
  for (const theme of THEMES) {
    await t.test(`in ${theme}`, async () => {
      const story = await open(url, "phone", theme);
      const { page } = story;
      await headingOf(page, "Home");
      assert.equal(await sideState(page), null);
      await page.keyboard.press("ControlOrMeta+B");
      assert.equal(await sideState(page), null);
      assert.equal(await showButton(page).count(), 0);

      await page.locator("#topbar").getByRole("button", { name: "Search" }).click();
      await palette(page).waitFor({ state: "visible" });
      await axe(page);
      assert.deepEqual(await page.evaluate(SIDEWAYS), [], "the phone scrolls sideways with the palette open");
      await page.keyboard.type("writ");
      await page.waitForFunction(highlights("writer"));
      await page.keyboard.press("Enter");
      await page.waitForURL((address) => address.pathname === "/agents/writer");
      await headingOf(page, "writer");

      // The drawer's Search row opens it too.
      await page.getByRole("button", { name: "Open the sidebar" }).click();
      await page.locator("#side").getByRole("button", { name: "Search" }).click();
      await palette(page).waitFor({ state: "visible" });
      // The drawer closes, and leaves the page once its slide ends.
      await page.locator("#side").waitFor({ state: "detached" });
      await page.keyboard.press("Escape");
      await palette(page).waitFor({ state: "detached" });
      await story.close();
    });
  }
});
