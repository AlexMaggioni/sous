// sous serve's Home says whether a sous service is installed: main.ts gives serve the check of the
// service file. The test runs sous serve as a process in a world, with a user home and a config
// folder of its own, and writes or removes the file where sous service install would put it. It
// never runs launchctl or systemctl, and the world kills the server when the test ends.

import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { Home } from "@sous-run/view";
import { homePaths } from "../src/home.js";
import { serviceInstalled, serviceSetup } from "../src/service.js";
import { world } from "./helpers/world.js";

/** GET /api/home. */
async function home(url: string): Promise<Home> {
  const response = await fetch(new URL("/api/home", url));
  assert.equal(response.status, 200);
  return (await response.json()) as Home;
}

const serviceless = process.platform !== "darwin" && process.platform !== "linux";

test("Home's service is true while the service file is there, and false without it", { skip: serviceless && "sous service works on macOS and Linux only" }, async (t) => {
  const w = world(t);
  const user = join(w.dir, "user");
  const config = join(w.dir, "config");
  mkdirSync(user);
  mkdirSync(config);
  Object.assign(w.env, { HOME: user, XDG_CONFIG_HOME: config });
  const file = process.platform === "darwin" ? join(user, "Library", "LaunchAgents", "run.sous.serve.plist") : join(config, "systemd", "user", "sous-serve.service");
  const url = await w.serve();

  // The served sous's setup, as main.ts makes it there, so the file is where install would put it.
  const setup = { ...serviceSetup(homePaths(w.home), []), userHome: user, env: { XDG_CONFIG_HOME: config } };

  assert.equal((await home(url)).service, false, "no file yet");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "written by the test\n");
  assert.equal(serviceInstalled(setup), true, `${file} is where serviceSetup puts the service file`);
  assert.equal((await home(url)).service, true, `${file} is there`);
  rmSync(file);
  assert.equal((await home(url)).service, false, `${file} is gone`);
});
