// The program node runs: src/main.ts answers describe with the connector's verbs and its secrets.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { connector } from "../src/index.js";

const folder = fileURLToPath(new URL("..", import.meta.url));

test("the connector's version is the package's", () => {
  const manifest = JSON.parse(readFileSync(`${folder}/package.json`, "utf8")) as { version: string };
  assert.equal(connector.version, manifest.version);
});

test("describe names the verbs and each verb's secrets", () => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "src/main.ts", "describe"], {
    cwd: folder,
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "" },
  });
  assert.equal(result.status, 0, result.stderr);
  const answer = JSON.parse(result.stdout) as { name: string; verbs: string[]; secrets: string[] };
  assert.equal(answer.name, "linear");
  assert.deepEqual(answer.verbs, ["poll", "receive", "report"]);
  assert.deepEqual(answer.secrets, ["LINEAR_API_KEY", "LINEAR_WEBHOOK_SECRET"]);
});
