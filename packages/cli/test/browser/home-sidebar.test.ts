// The stories of Home, the sidebar and Start (PLAN.md gates 6 and 10). Each test starts
// `sous serve` in E's here project of the fixture home (helpers/fixture-home.ts), with
// the page pnpm build makes, and opens it in Chromium at 1440x900 in the light and the dark theme.
// Each screen passes axe, and each page closes with no console error, page error or CSP violation.
//
// Gate 6: the Run and Build switch goes to each mode and back to the last page of the other, the
// grouping by status survives a reload, and a folded project hides all its runs, the waiting ones
// too, and stays folded through a reload.
//
// Gate 10: Start begins a session with an agent, a team of two agents with a brief, and the
// implement-ticket workflow with its inputs. Each time the page opens /runs/<new id>, the run is in
// the store with its size, and the sidebar lists it. The fake programs of the world run its turns.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright";
import type { Home } from "@sous-run/view";
import { runOf } from "../../src/api.js";
import { homePaths } from "../../src/home.js";
import { readMembers, runPaths } from "../../src/store.js";
import { addSetup, teamOfNames, type Team } from "../../src/workflow.js";
import { axe, closeBrowser, open, type Theme } from "../helpers/browser.js";
import { fixtureHome } from "../helpers/fixture-home.js";
import { recordOf } from "../helpers/world.js";

after(closeBrowser);

const THEMES: Theme[] = ["light", "dark"];

/** GET /api/home of the server at `url`. */
async function homeAt(url: string): Promise<Home> {
  const answer = await fetch(new URL("api/home", url));
  assert.equal(answer.status, 200);
  return (await answer.json()) as Home;
}

/** The text of each group head of the sidebar, with its spaces made single. */
async function groupHeads(page: Page): Promise<string[]> {
  const heads = await page.locator("#side .side-scroll .group-h").allTextContents();
  return heads.map((text) => text.replace(/\s+/g, " ").trim());
}

/** The sidebar's link to the run `id`. */
const runLink = (page: Page, id: string) => page.locator(`#side a[href="/runs/${id}"]`);

/** Whether the sidebar shows a link to each run of `ids`, in that order. */
async function shown(page: Page, ids: string[]): Promise<boolean[]> {
  return Promise.all(ids.map((id) => runLink(page, id).isVisible()));
}

test("the sidebar switches between Run and Build, and keeps its grouping and its folds through a reload", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve([], fixture.here);
  const home = await homeAt(url);
  const billing = home.projects.find((project) => project.dir === fixture.here);
  assert.ok(billing, "billing-api is a known project");
  const needs = home.runs.filter((run) => run.needsYou);
  const running = home.runs.filter((run) => !run.needsYou && run.status === "running");
  const finished = home.runs.filter((run) => !run.needsYou && run.status !== "running");
  const billingRuns = home.runs.filter((run) => run.project.dir === fixture.here);
  const billingWaiting = billingRuns.filter((run) => run.needsYou).map((run) => run.id);
  const billingRest = billingRuns.filter((run) => !run.needsYou).map((run) => run.id);
  const billingAll = [...billingWaiting, ...billingRest];
  const otherRuns = home.runs.filter((run) => run.project.dir !== fixture.here).map((run) => run.id);
  // The fold hides a waiting run too, so the project needs one, and another project's runs show
  // that the list has loaded.
  assert.ok(billingWaiting.length > 0 && billingRest.length > 0, "billing-api has a waiting run and another run");
  assert.ok(otherRuns.length > 0, "another project has a run");

  for (const theme of THEMES) {
    await t.test(`in ${theme}`, async () => {
      const story = await open(url, "desktop", theme);
      const { page } = story;
      const side = page.locator("#side");
      await runLink(page, billingWaiting[0]!).waitFor({ state: "visible" });
      await axe(page);

      // The switch: Build opens the first workflow, as it has no page of its own, Run comes back
      // to Home, and each goes back to the last page the person saw in it.
      const run = side.getByRole("button", { name: "Run", exact: true });
      const build = side.getByRole("button", { name: "Build", exact: true });
      await build.click();
      await page.waitForURL((address) => address.pathname === "/workflows/implement-ticket");
      assert.equal(await build.getAttribute("aria-pressed"), "true");
      await side.locator('a[href^="/agents/reviewer?"]').click();
      await page.waitForURL((address) => address.pathname === "/agents/reviewer");
      await run.click();
      await page.waitForURL((address) => address.pathname === "/");
      assert.equal(await run.getAttribute("aria-pressed"), "true");
      await side.getByRole("link", { name: "Start a run" }).click();
      await page.waitForURL((address) => address.pathname === "/start");
      await build.click();
      await page.waitForURL((address) => address.pathname === "/agents/reviewer");
      await run.click();
      await page.waitForURL((address) => address.pathname === "/start");
      await side.getByRole("link", { name: "Home" }).click();
      await page.waitForURL((address) => address.pathname === "/");

      // By status: Needs you, Running and Finished with their counts, and again after a reload.
      const byStatus = [`Needs you ${needs.length}`, `Running ${running.length}`, `Finished ${finished.length}`];
      const statusToggle = side.getByRole("button", { name: "status", exact: true });
      await statusToggle.click();
      await side.locator(".group-h", { hasText: "Needs you" }).waitFor({ state: "visible" });
      assert.deepEqual(await groupHeads(page), byStatus);
      await axe(page);
      await page.reload({ waitUntil: "load" });
      await side.locator(".group-h", { hasText: "Needs you" }).waitFor({ state: "visible" });
      assert.deepEqual(await groupHeads(page), byStatus, "the grouping by status survives a reload");
      assert.equal(await statusToggle.getAttribute("aria-pressed"), "true");

      // By project: fold billing-api. All its runs go, the waiting ones too, and so after a
      // reload. Another project's runs stay.
      await side.getByRole("button", { name: "project", exact: true }).click();
      const head = side.locator(".group-h.proj", { hasText: billing.name });
      await head.waitFor({ state: "visible" });
      assert.deepEqual(await shown(page, billingAll), billingAll.map(() => true), "an open project shows each of its runs");
      await head.click();
      await runLink(page, billingWaiting[0]!).waitFor({ state: "hidden" });
      await runLink(page, billingRest.at(-1)!).waitFor({ state: "hidden" });
      assert.equal(await head.getAttribute("aria-expanded"), "false");
      assert.deepEqual(await shown(page, billingAll), billingAll.map(() => false), "a folded project hides all its runs, the waiting ones too");
      assert.deepEqual(await shown(page, otherRuns), otherRuns.map(() => true), "another project's runs stay");
      await axe(page);
      await page.reload({ waitUntil: "load" });
      await runLink(page, otherRuns[0]!).waitFor({ state: "visible" });
      assert.equal(await head.getAttribute("aria-expanded"), "false", "the fold survives a reload");
      assert.deepEqual(await shown(page, billingAll), billingAll.map(() => false), "after a reload the folded project hides all its runs");

      await story.close();
    });
  }
});

/** The team of a start with these agents in billing-api: a chain of them, after the project's setup
 *  agent, since each run there gets a worktree and billing-api has a setup agent. */
function teamWithSetup(names: string[]): Team {
  const { team } = teamOfNames(names);
  assert.ok(team, `${names.join(", ")} make a team`);
  addSetup(team);
  return team;
}

/** Picks `option` in the select named `name` on Start. */
async function pick(page: Page, name: string, option: string): Promise<void> {
  await page.locator("#main").getByRole("combobox", { name }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** Clicks Start, waits for the page of the new run, and gives its id. */
async function startRun(page: Page): Promise<string> {
  const before = page.url();
  await page.locator("#main").getByRole("button", { name: "Start", exact: true }).click();
  await page.waitForURL((address) => address.href !== before && /^\/runs\/[^/]+$/.test(address.pathname));
  return decodeURIComponent(new URL(page.url()).pathname.split("/")[2]!);
}

test("Start begins a session, a team and a workflow, and each new run's page opens and shows in the sidebar", async (t) => {
  const fixture = fixtureHome(t);
  const w = fixture.world;
  const url = await w.serve([], fixture.here);
  const home = homePaths(w.home);

  for (const theme of THEMES) {
    await t.test(`in ${theme}`, async () => {
      const story = await open(url, "desktop", theme);
      const { page } = story;
      const main = page.locator("#main");
      const toStart = async (size: string) => {
        await page.locator("#side").getByRole("link", { name: "Start a run" }).click();
        await page.waitForURL((address) => address.pathname === "/start");
        await main.getByRole("button", { name: size, exact: true }).click();
        await main.getByRole("combobox", { name: "Project" }).waitFor({ state: "visible" });
      };
      /** Checks that the run's page shows its title, and that the sidebar lists it. */
      const opened = async (id: string) => {
        const run = runOf(home, id);
        assert.ok(run, `run ${id} is in the store`);
        await main.getByRole("heading", { level: 1, name: run.title }).waitFor({ state: "visible" });
        await runLink(page, id).waitFor({ state: "visible" });
        return run;
      };

      // One session with an agent.
      await toStart("One session");
      const prompt = `Fix the failing date test in ${theme}.`;
      await main.getByRole("textbox", { name: "Prompt" }).fill(prompt);
      await pick(page, "Agent", "implementer");
      await axe(page);
      const session = await startRun(page);
      assert.equal((await opened(session)).size, "session");
      const sessionRecord = recordOf(w, session);
      assert.deepEqual(sessionRecord.team, teamWithSetup(["implementer"]));
      assert.equal(sessionRecord.brief, prompt);
      assert.equal(sessionRecord.projectDir, fixture.here);

      // A team of two agents with a brief.
      await toStart("A team of agents");
      await pick(page, "Add an agent", "implementer");
      await pick(page, "Add an agent", "reviewer");
      const brief = `Retry failed webhooks with backoff, in ${theme}.`;
      await main.getByRole("textbox", { name: "Brief" }).fill(brief);
      await axe(page);
      const team = await startRun(page);
      assert.equal((await opened(team)).size, "team");
      const teamRecord = recordOf(w, team);
      assert.deepEqual(teamRecord.team, teamWithSetup(["implementer", "reviewer"]));
      assert.equal(teamRecord.brief, brief);
      assert.equal(teamRecord.projectDir, fixture.here);

      // The implement-ticket workflow with its inputs.
      await toStart("A workflow");
      await pick(page, "Workflow", "implement-ticket");
      const ticket = main.getByRole("textbox", { name: /^ticket/ });
      await ticket.waitFor({ state: "visible" });
      await ticket.fill(`BILL-142 in ${theme}`);
      await axe(page);
      const flow = await startRun(page);
      assert.equal((await opened(flow)).size, "workflow");
      const flowRecord = recordOf(w, flow);
      assert.equal(flowRecord.workflow?.name, "implement-ticket");
      assert.deepEqual(flowRecord.inputs, { ticket: `BILL-142 in ${theme}`, test: "pnpm test" });
      assert.equal(flowRecord.projectDir, fixture.here);

      // The fake programs run the new runs' turns.
      const ranTurn = (id: string) => {
        const sessions = Object.values(readMembers(runPaths(home, id))).map((state) => state.sessionId);
        return w.turns().some((line) => typeof line.sessionId === "string" && sessions.includes(line.sessionId));
      };
      await w.until("a turn of each new run in the fake programs", () => [session, team, flow].every(ranTurn));

      await story.close();
    });
  }
});
