// Gate 13's own check: a browser story started the way `pnpm test` starts it runs on a temporary
// HOME, with no Claude token and empty login folders, and the sous serve it talks to has that HOME
// too. Run it from packages/cli through the temp-HOME wrapper, with GATE13_REAL_HOME set to the
// real home:
//
//   cd packages/cli && GATE13_REAL_HOME="$HOME" node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test ../../docs/proof/view/gate-13-check.ts

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";
import { after, test } from "node:test";
import { closeBrowser, open } from "../../../packages/cli/test/helpers/browser.js";
import { world } from "../../../packages/cli/test/helpers/world.js";

after(closeBrowser);

const realHome = process.env.GATE13_REAL_HOME;
const home = realpathSync(homedir());
const under = (path: string, folder: string) => realpathSync(path).startsWith(realpathSync(folder) + sep);

test("HOME is a new temp folder, not the real home", () => {
  assert.ok(realHome, "GATE13_REAL_HOME names the real home");
  assert.notEqual(home, realpathSync(realHome!), "HOME is the real home");
  assert.ok(home.startsWith(realpathSync(tmpdir()) + sep), `HOME ${home} is not in ${tmpdir()}`);
  assert.match(home, /sous-test-home-/);
});

test("no Claude token, and the login folders sit in the temp HOME with no credentials", () => {
  assert.equal(process.env.CLAUDE_CODE_OAUTH_TOKEN, undefined, "CLAUDE_CODE_OAUTH_TOKEN is set");
  assert.equal(process.env.SOUS_LIVE, undefined, "SOUS_LIVE is set");
  for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_CONFIG_HOME"]) {
    const dir = process.env[name];
    assert.ok(dir && dir.startsWith(process.env.HOME! + sep), `${name} is ${dir}, not in the temp HOME`);
  }
  const files = (dir: string) => (existsSync(dir) ? readdirSync(dir) : []);
  assert.deepEqual(files(process.env.CLAUDE_CONFIG_DIR!).filter((f) => /credential/i.test(f)), [], "the Claude login folder holds credentials");
  assert.deepEqual(files(process.env.CODEX_HOME!).filter((f) => /auth/i.test(f)), [], "the Codex login folder holds an auth file");
});

test("a browser story runs on the temp HOME, and its sous serve has that HOME", async (t) => {
  const w = world(t);
  assert.ok(under(w.dir, home), `the world ${w.dir} is not in the temp HOME`);
  const url = await w.serve();

  // The server's own environment, read from the process that listens on the page's port.
  const port = new URL(url).port;
  const pid = execFileSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" }).trim().split("\n")[0]!;
  const command = execFileSync("ps", ["eww", "-o", "command=", "-p", pid], { encoding: "utf8" });
  const serverHome = / HOME=(\S+)/.exec(command)?.[1];
  assert.equal(serverHome && realpathSync(serverHome), home, `sous serve (pid ${pid}) runs with HOME=${serverHome}`);
  assert.doesNotMatch(command, / CLAUDE_CODE_OAUTH_TOKEN=/, "sous serve has a Claude token");
  t.diagnostic(`sous serve pid ${pid} on port ${port}, HOME=${serverHome}`);

  const story = await open(url, "desktop", "light");
  await story.page.locator("#side").getByRole("button", { name: "Run" }).waitFor({ state: "visible" });
  await story.close();
});
