// A file in the runs folder, such as the .DS_Store that Finder leaves there, is no run. sous status
// <name> and sous wait <name> say there is no run of that name, as for any name with no run, and
// sous status and the page's list of runs leave the file out.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homeOf } from "../src/api.js";
import { homePaths } from "../src/home.js";
import { plainRun } from "./helpers/plain-run.js";
import { world } from "./helpers/world.js";

test("a file in the runs folder reads as no run", async (t) => {
  const w = world(t);
  const home = homePaths(w.home);
  const id = "20261208-100000-aaaa";
  plainRun(home, id, "agent", { status: "done", result: "Ported." });
  writeFileSync(join(home.runs, ".DS_Store"), "");

  for (const command of [["status", ".DS_Store"], ["status", ".DS_Store", "--json"], ["status", "--tree", ".DS_Store"], ["wait", ".DS_Store"]]) {
    const ran = await w.sous(...command);
    assert.deepEqual([ran.code, ran.stdout, ran.stderr], [2, "", "sous: There is no run .DS_Store. sous status lists the runs.\n"], `sous ${command.join(" ")}`);
  }

  const listed = await w.sous("status");
  assert.equal(listed.code, 0, listed.stdout + listed.stderr);
  assert.deepEqual(
    listed.stdout.trimEnd().split("\n").map((line) => line.split(" ")[0]),
    [id],
    listed.stdout,
  );
  const json = await w.sous("status", "--json");
  assert.equal(json.code, 0, json.stdout + json.stderr);
  assert.deepEqual(
    (JSON.parse(json.stdout) as Array<{ id: string }>).map((one) => one.id),
    [id],
  );
  assert.deepEqual(
    homeOf(home, w.projectDir).runs.map((row) => row.id),
    [id],
    "the page's list of runs",
  );
});
