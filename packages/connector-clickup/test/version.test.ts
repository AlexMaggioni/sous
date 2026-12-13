// A release sets the version in package.json and nowhere else. So the built connector, laid out as
// npm installs it (the package's "files" beside its package.json), reads its version from that
// package.json when it runs. `pnpm test` builds the package first.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { name } from "../src/index.js";

const folder = fileURLToPath(new URL("..", import.meta.url));

test("describe gives the name, and the version of the package.json it is installed with", () => {
  const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as { version: string; files: string[]; sousConnector: string };
  const version = `${Number(manifest.version.split(".")[0]) + 1}.0.0`;
  const copy = mkdtempSync(join(tmpdir(), "connector-version-"));
  try {
    for (const entry of manifest.files) cpSync(join(folder, entry), join(copy, entry), { recursive: true });
    writeFileSync(join(copy, "package.json"), `${JSON.stringify({ ...manifest, version }, null, 2)}\n`);
    symlinkSync(join(folder, "node_modules"), join(copy, "node_modules"), "dir");
    const run = spawnSync(process.execPath, [join(copy, manifest.sousConnector), "describe"], { input: "{}", encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
    assert.equal(run.status, 0, run.stderr);
    const answer = JSON.parse(run.stdout) as { name: string; version: string };
    assert.deepEqual({ name: answer.name, version: answer.version }, { name, version });
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});
