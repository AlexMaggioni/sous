// A sous home and runs of one plain member, written straight to the store, for the tests that read
// them back the way the page's API does.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureHome, homePaths, type HomePaths } from "../../src/home.js";
import { createRun, runPaths, type RunRecord } from "../../src/store.js";
import { teamOfNames } from "../../src/workflow.js";

/** An empty sous home in a temp folder named after `prefix`, which goes when the test ends. */
export function tempHome(t: { after(fn: () => void): void }, prefix: string): HomePaths {
  const dir = mkdtempSync(join(tmpdir(), `${prefix}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return ensureHome(homePaths(join(dir, "home")));
}

/** Writes the record of a running run of one plain member, `member`, its fields over these defaults, and gives it. */
export function plainRun(home: HomePaths, id: string, member: string, more: Partial<RunRecord> = {}): RunRecord {
  const { team } = teamOfNames([member]);
  assert.ok(team);
  const record: RunRecord = {
    id,
    status: "running",
    createdAt: "2026-12-08T10:00:00.000Z",
    projectDir: "/work/billing-api",
    folder: "/work/billing-api",
    place: "folder",
    inputs: {},
    brief: "Move the billing tables.",
    team,
    agents: { [member]: { program: "claude" } },
    ...more,
  };
  createRun(runPaths(home, id), record);
  return record;
}
