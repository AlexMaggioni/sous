// Gate 5's cases that no existing test checks in a real browser or against this machine:
// - Copy command puts the join command on Chromium's clipboard, and the toast says so, beside the
//   node on a desktop and in the sheet on a phone.
// - The card's main Join button (paradev, the first app) opens `sous join <run> <member>` in the
//   member's folder. SOUS_JOIN_LOG records the open in place of opening paradev.
// - With no SOUS_JOIN_LOG, GET /api/join-apps lists the apps installed on this machine. The check
//   only reads that list. It never posts a join to that server, so no app opens.
//
// Run it from packages/cli through the temp-HOME wrapper:
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-05-check.ts
// Screenshots go to docs/proof/view/gate-05/.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { closeBrowser, open, type Size, type Theme } from "../../../packages/cli/test/helpers/browser.js";
import { fixtureHome } from "../../../packages/cli/test/helpers/fixture-home.js";
import { world } from "../../../packages/cli/test/helpers/world.js";

after(closeBrowser);

const SHOTS = join(dirname(fileURLToPath(import.meta.url)), "gate-05");
mkdirSync(SHOTS, { recursive: true });

interface Logged {
  app: string;
  folder: string;
  line: string;
}

const logged = (file: string): Logged[] =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((text) => JSON.parse(text) as Logged)
    : [];

const CASES: Array<[Size, Theme]> = [
  ["desktop", "light"],
  ["desktop", "dark"],
  ["phone", "light"],
  ["phone", "dark"],
];

test("Copy command puts the join command on the clipboard and a toast says so, and Join opens sous join in paradev", async (t) => {
  const fixture = fixtureHome(t);
  const w = fixture.world;
  const logFile = join(w.dir, "join.log");
  // The server writes each open to this file in place of opening an app.
  w.env.SOUS_JOIN_LOG = logFile;
  const url = await w.serve([], fixture.here);
  const run = (await (await fetch(new URL("/api/runs/r-7k2m", url))).json()) as { members: Array<{ name: string; folder: string; join: { command: string } }> };
  const reviewer = run.members.find((member) => member.name === "reviewer");
  assert.ok(reviewer, "r-7k2m has a reviewer");
  assert.equal(reviewer.join.command, "sous join r-7k2m reviewer");

  for (const [size, theme] of CASES) {
    await t.test(`${size} in ${theme}`, async () => {
      const story = await open(new URL("/runs/r-7k2m", url).href, size, theme);
      const { page } = story;
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(url).origin });
      // Something else on the clipboard first, so the check sees the copy replace it.
      await page.evaluate("navigator.clipboard.writeText('nothing yet')");

      const node = page.locator('#canvas .node[data-member="reviewer"]');
      await node.waitFor({ state: "visible" });
      await node.click();
      const card = page.getByRole("dialog");
      await card.getByRole("heading", { level: 3, name: "reviewer" }).waitFor({ state: "visible" });
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(SHOTS, `card-${size}-${theme}.png`) });

      // Copy command: the clipboard holds the command, and the toast says so.
      await card.getByRole("button", { name: "Open with" }).click();
      const menu = page.locator("#join-menu");
      await menu.waitFor({ state: "visible" });
      await page.screenshot({ path: join(SHOTS, `join-menu-${size}-${theme}.png`) });
      await menu.getByRole("menuitem", { name: /Copy command/ }).click();
      const toast = page.getByText("Command copied");
      await toast.waitFor({ state: "visible" });
      await page.screenshot({ path: join(SHOTS, `copied-${size}-${theme}.png`) });
      const copied = (await page.evaluate("navigator.clipboard.readText()")) as string;
      assert.equal(copied, reviewer.join.command, "The clipboard holds the join command.");
      console.log(`${size} ${theme}: clipboard holds "${copied}", toast "Command copied" shown`);

      // Join, the card's main button, opens sous join for reviewer in paradev, the first app.
      const count = logged(logFile).length;
      const joinButton = card.getByRole("button", { name: "Join in paradev" });
      await joinButton.waitFor({ state: "visible" });
      await joinButton.click();
      await w.until("the join in the log", () => logged(logFile).length > count);
      const last = logged(logFile).at(-1);
      assert.equal(last?.app, "paradev");
      assert.equal(last?.folder, reviewer.folder);
      assert.match(last?.line ?? "", /^SOUS_HOME=.* join r-7k2m reviewer$/);
      console.log(`${size} ${theme}: Join logged ${JSON.stringify(last)}`);

      await story.close();
    });
  }
});

test("with no SOUS_JOIN_LOG, GET /api/join-apps lists the apps installed on this machine", async (t) => {
  const w = world(t);
  assert.equal(w.env.SOUS_JOIN_LOG, undefined);
  assert.equal(process.env.SOUS_JOIN_LOG, undefined, "The check runs with no SOUS_JOIN_LOG.");
  const url = await w.serve();
  const answer = await fetch(new URL("/api/join-apps", url));
  assert.equal(answer.status, 200);
  const { apps } = (await answer.json()) as { apps: Array<{ id: string; name: string }> };

  // What is installed, read from the disk with the server's HOME and PATH.
  const home = process.env.HOME ?? "";
  const path = process.env.PATH ?? "";
  const inApps = (name: string) => existsSync(join("/Applications", name)) || existsSync(join(home, "Applications", name));
  const paradev = path.split(":").some((folder) => folder && existsSync(join(folder, "paradev"))) || existsSync(join(home, ".paradev", "bin", "paradev"));
  const installed = [
    ...(paradev ? ["paradev"] : []),
    ...(existsSync("/System/Applications/Utilities/Terminal.app") ? ["terminal"] : []),
    ...(inApps("iTerm.app") ? ["iterm"] : []),
    ...(inApps("Ghostty.app") ? ["ghostty"] : []),
  ];
  console.log(`installed: ${installed.join(", ")}; listed: ${apps.map((app) => `${app.id} (${app.name})`).join(", ")}`);
  assert.deepEqual(
    apps.map((app) => app.id),
    installed,
  );
  assert.ok(installed.length > 0, "This machine has at least one app to join in.");
});
