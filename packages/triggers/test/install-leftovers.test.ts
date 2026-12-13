// A server killed during an install leaves its temporary folder beside the connectors. The next
// install removes each such folder older than twice the install's limit, and keeps a recent one,
// which another install may still be filling.

import assert from "node:assert/strict";
import { mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { installConnector } from "../src/install.js";
import { tempFolder } from "./helpers/stand-in.js";

test("an install removes the temporary folders older than its limit, and keeps a recent one", async () => {
  const home = tempFolder();
  const connectors = join(home, "connectors");
  const old = join(connectors, ".other-connector@2.0.0.install-AbC123");
  const recent = join(connectors, ".sous-test-connector@1.2.3.install-XyZ789");
  for (const folder of [old, recent]) {
    mkdirSync(join(folder, "node_modules"), { recursive: true });
    writeFileSync(join(folder, "package.json"), "{}");
  }
  const tenMinutesAgo = new Date(Date.now() - 10 * 60_000);
  utimesSync(old, tenMinutesAgo, tenMinutesAgo);
  await assert.rejects(installConnector({ home, setting: "sous-test-connector@1.2.3", npm: "sous-no-such-npm" }), /sous needs npm/);
  assert.deepEqual(readdirSync(connectors), [".sous-test-connector@1.2.3.install-XyZ789"]);
});
