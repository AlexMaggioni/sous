// `sous catalog` at its edges (dynamic workflows DESIGN.md section 5.8). A workflow file that
// cannot be read is still a row, with its problem, and the command lists the rest. A folder named
// <name>.md in the project wins over the home's file of that name, as sous run picks it, and its
// row says it cannot be read. A program that lists no models is failing, and says so. The command
// takes no word but --json.

import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { findWorkflow } from "../src/workflow.js";
import { catalogJson, catalogWorld, harness, lineAt, ok, put } from "./helpers/catalog.js";
import { workflowText } from "./helpers/world.js";

const TEAM = workflowText(["team:", "  writer:", "    to: [done]"], "Write it.");

/** What reading the file, or the folder, throws. */
function readProblem(file: string): string {
  try {
    readFileSync(file, "utf8");
  } catch (error) {
    return (error as Error).message;
  }
  assert.fail(`${file} was read`);
}

test("a workflow file that cannot be read is a row with its problem, and the other rows stay", async (t) => {
  const { w } = catalogWorld(t);
  const locked = put(join(w.projectDir, ".sous", "workflows", "locked.md"), TEAM);
  chmodSync(locked, 0o000);
  t.after(() => chmodSync(locked, 0o644));
  w.workflow("ticket", TEAM);
  const problem = `${locked} cannot be read: ${readProblem(locked)}.`;

  const text = ok(await w.sous("catalog"));
  const row = lineAt(text, /^ {2}locked\s/);
  assert.match(row.line, /^ {2}locked +project$/);
  assert.equal(row.next.trim(), `problem: ${problem}`);
  assert.match(lineAt(text, /^ {2}ticket\s/).line, /^ {2}ticket +project +members: writer$/);

  const json = await catalogJson(w);
  assert.deepEqual(
    json.workflows.find((one) => one.name === "locked"),
    { name: "locked", scope: "project", file: locked, inputs: [], members: [], problems: [problem] },
  );
});

test("a folder named <name>.md in the project wins over the home's file, as sous run picks it, and its row says it cannot be read", async (t) => {
  const { w } = catalogWorld(t);
  const folder = join(w.projectDir, ".sous", "workflows", "ticket.md");
  mkdirSync(folder, { recursive: true });
  put(join(homePaths(w.home).workflows, "ticket.md"), TEAM);
  assert.equal(findWorkflow("ticket", w.projectDir, homePaths(w.home).workflows), folder, "sous run picks the folder");
  const problem = `${folder} cannot be read: ${readProblem(folder)}.`;

  const json = await catalogJson(w);
  assert.deepEqual(json.workflows, [{ name: "ticket", scope: "project", file: folder, inputs: [], members: [], problems: [problem] }]);
  const row = lineAt(ok(await w.sous("catalog")), /^ {2}ticket\s/);
  assert.match(row.line, /^ {2}ticket +project$/);
  assert.equal(row.next.trim(), `problem: ${problem}`);
});

test("a program that lists no models is failing, and says so, for both harnesses", async (t) => {
  const { w } = catalogWorld(t);
  const env = { FAKE_NO_MODELS: "1" };
  const json = await catalogJson(w, { env });
  for (const [name, program] of [
    ["claude", "Claude Code"],
    ["codex", "Codex"],
  ] as const) {
    const { efforts: _efforts, ...row } = harness(json, name);
    assert.deepEqual(row, { name, state: "failing", version: name === "claude" ? "2.1.330" : "0.169.0", problem: `${program} listed no models.`, models: [] });
  }
  const text = ok(await w.sousWith({ env }, "catalog"));
  assert.match(lineAt(text, /^ {2}claude\s/).line, /^ {2}claude +failing +Claude Code listed no models\.$/);
  assert.match(lineAt(text, /^ {2}codex\s/).line, /^ {2}codex +failing +Codex listed no models\.$/);
});

test("sous catalog refuses a word other than --json, as a wrong call", async (t) => {
  const { w } = catalogWorld(t);
  const refused = await w.sous("catalog", "everything");
  assert.equal(refused.code, 2);
  assert.equal(refused.stdout, "");
  assert.equal(refused.stderr.trim(), "sous: sous catalog takes only --json.");
});
