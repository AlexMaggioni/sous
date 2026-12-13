// An install may still be filling its temporary folder near the end of its 4-minute limit, and
// renames it into place after that. So the next install removes a leftover folder only when it is
// older than twice the limit, 8 minutes, and keeps one just past the limit.

import assert from "node:assert/strict";
import { mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { installConnector } from "../src/install.js";
import { tempFolder } from "./helpers/stand-in.js";

const MINUTE = 60_000;
const LIMIT = 4 * MINUTE;

test("an install keeps a temporary folder just past its limit, and removes one past twice the limit", async () => {
  const home = tempFolder();
  const connectors = join(home, "connectors");
  const ages = {
    ".past-limit@1.0.0.install-AbC123": LIMIT + MINUTE,
    ".near-margin@1.0.0.install-DeF456": 2 * LIMIT - MINUTE,
    ".past-margin@1.0.0.install-GhI789": 2 * LIMIT + MINUTE,
  };
  for (const [name, age] of Object.entries(ages)) {
    const folder = join(connectors, name);
    mkdirSync(join(folder, "node_modules"), { recursive: true });
    writeFileSync(join(folder, "package.json"), "{}");
    const then = new Date(Date.now() - age);
    utimesSync(folder, then, then);
  }
  await assert.rejects(installConnector({ home, setting: "sous-test-connector@1.2.3", npm: "sous-no-such-npm" }), /sous needs npm/);
  assert.deepEqual(readdirSync(connectors).sort(), [".near-margin@1.0.0.install-DeF456", ".past-limit@1.0.0.install-AbC123"]);
});
