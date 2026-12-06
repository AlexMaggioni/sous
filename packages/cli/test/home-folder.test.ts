// GET /api/home names the person's home folder, home.ts userHome, so the page shows a path under
// it as "~/...". Every path field keeps the whole path.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { homeOf } from "../src/api.js";
import { ensureHome, homePaths } from "../src/home.js";

test("Home's userHome is the HOME sous serve runs with, and here keeps its whole dir", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sous-user-home-"));
  // test/with-temp-home.mjs sets HOME for every test.
  const saved = process.env.HOME;
  assert.ok(saved);
  t.after(() => {
    process.env.HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });
  const person = join(dir, "person");
  const project = join(person, "code", "web");
  mkdirSync(project, { recursive: true });
  process.env.HOME = person;

  const answer = homeOf(ensureHome(homePaths(join(dir, "sous"))), project);
  assert.equal(answer.userHome, person);
  assert.equal(answer.here.dir, project);
});
