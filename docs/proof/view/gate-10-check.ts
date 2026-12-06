// Gate 10's own check: Start begins each of the three sizes of run, and the new run's page opens.
//
// packages/cli/test/browser/home-sidebar.test.ts proves the cases. This check walks them once more
// in light at 1440x900 to keep the evidence: a screenshot of each filled Start form and of each new
// run's page, and each run's id, size, address and status after its first turn, in
// docs/proof/view/gate-10/starts.json.
//
// Run it from packages/cli, through the temp-HOME wrapper:
//
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-10-check.ts

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { after, test } from "node:test";
import { runOf } from "../../../packages/cli/src/api.js";
import { homePaths } from "../../../packages/cli/src/home.js";
import { readMembers, runPaths } from "../../../packages/cli/src/store.js";
import { closeBrowser, open } from "../../../packages/cli/test/helpers/browser.js";
import { fixtureHome } from "../../../packages/cli/test/helpers/fixture-home.js";

after(closeBrowser);

const EVIDENCE = resolve(process.cwd(), "../../docs/proof/view/gate-10");

interface Started {
  size: string;
  id?: string;
  address?: string;
  recordSize?: string;
  title?: string;
  heading?: boolean;
  inSidebar?: boolean;
  turnRan?: boolean;
  statusAfterTurn?: string;
  error?: string;
}

test("gate 10: Start begins a session, a team and a workflow, and opens each new run's page", async (t) => {
  mkdirSync(EVIDENCE, { recursive: true });
  const fixture = fixtureHome(t);
  const w = fixture.world;
  const url = await w.serve([], fixture.here);
  const home = homePaths(w.home);
  const story = await open(url, "desktop", "light");
  const { page } = story;
  const main = page.locator("#main");
  const side = page.locator("#side");

  const pick = async (name: string, option: string) => {
    await main.getByRole("combobox", { name }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  const toStart = async (size: string) => {
    await side.getByRole("link", { name: "Start a run" }).click();
    await page.waitForURL((address) => address.pathname === "/start");
    await main.getByRole("button", { name: size, exact: true }).click();
    await main.getByRole("combobox", { name: "Project" }).waitFor({ state: "visible" });
  };
  const turnRan = (id: string) => {
    const sessions = Object.values(readMembers(runPaths(home, id))).map((state) => state.sessionId);
    return w.turns().some((line) => typeof line.sessionId === "string" && sessions.includes(line.sessionId));
  };

  /** Fills Start for one size, clicks Start, and records what opened. */
  const begin = async (label: string, size: string, fill: () => Promise<void>): Promise<Started> => {
    const started: Started = { size };
    try {
      await toStart(label);
      await fill();
      await page.screenshot({ path: resolve(EVIDENCE, `${size}-start.png`) });
      const before = page.url();
      await main.getByRole("button", { name: "Start", exact: true }).click();
      await page.waitForURL((address) => address.href !== before && /^\/runs\/[^/]+$/.test(address.pathname));
      const id = decodeURIComponent(new URL(page.url()).pathname.split("/")[2]!);
      started.id = id;
      started.address = new URL(page.url()).pathname;
      const run = runOf(home, id);
      started.recordSize = run?.size;
      started.title = run?.title;
      if (run) {
        await main.getByRole("heading", { level: 1, name: run.title }).waitFor({ state: "visible" });
        started.heading = true;
        await side.locator(`a[href="/runs/${id}"]`).waitFor({ state: "visible" });
        started.inSidebar = true;
      }
      await w.until(`a turn of run ${id} in the fake programs`, () => turnRan(id));
      started.turnRan = true;
      started.statusAfterTurn = runOf(home, id)?.status;
      await page.screenshot({ path: resolve(EVIDENCE, `${size}-run-page.png`) });
    } catch (error) {
      started.error = (error as Error).message.split("\n")[0];
    }
    return started;
  };

  const starts: Started[] = [];
  starts.push(
    await begin("One session", "session", async () => {
      await main.getByRole("textbox", { name: "Prompt" }).fill("Gate 10: fix the failing date test.");
      await pick("Agent", "implementer");
    }),
  );
  starts.push(
    await begin("A team of agents", "team", async () => {
      await pick("Add an agent", "implementer");
      await pick("Add an agent", "reviewer");
      await main.getByRole("textbox", { name: "Brief" }).fill("Gate 10: retry failed webhooks with backoff.");
    }),
  );
  starts.push(
    await begin("A workflow", "workflow", async () => {
      await pick("Workflow", "implement-ticket");
      const ticket = main.getByRole("textbox", { name: /^ticket/ });
      await ticket.waitFor({ state: "visible" });
      await ticket.fill("BILL-142");
    }),
  );

  writeFileSync(resolve(EVIDENCE, "starts.json"), `${JSON.stringify(starts, null, 2)}\n`);
  console.log(JSON.stringify(starts, null, 2));

  // One named check per size. node:test runs these once the body above has finished.
  for (const started of starts) {
    t.test(`Start begins a ${started.size} run and opens its page`, () => {
      assert.equal(started.error, undefined, started.error);
      assert.match(started.address ?? "", /^\/runs\/[^/]+$/, "the page opened the new run's address");
      assert.equal(started.recordSize, started.size, "the store has the run with its size");
      assert.ok(started.heading, "the run's page shows the run's title as its heading");
      assert.ok(started.inSidebar, "the sidebar lists the new run");
      assert.ok(started.turnRan, "the run's first turn ran");
      assert.ok(!["failed", "interrupted"].includes(started.statusAfterTurn ?? ""), `the run went on, its status is ${started.statusAfterTurn}`);
    });
  }
  t.test("the three runs are three new runs", () => {
    assert.equal(new Set(starts.map((s) => s.id)).size, 3);
  });

  // Fails when the page had a console error, a page error or a CSP violation.
  await story.close();
});
