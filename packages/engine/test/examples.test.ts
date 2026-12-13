// Every workflow and agent file under examples/ passes `sous check` with no problem and no warning
// (design 11.3). Each example is copied to a folder of its own and committed, as
// examples/setup-textkit.sh does, so its scripts are in the last commit.

import assert from "node:assert/strict";
import { cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { check } from "../src/resolve.js";
import { commitAll, fixedOffers, folder } from "./helpers/files.js";

const EXAMPLES = fileURLToPath(new URL("../../../examples/", import.meta.url));

/** The example folders: each folder of examples/ that holds .sous/workflows. */
const examples = readdirSync(EXAMPLES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(EXAMPLES, entry.name, ".sous", "workflows")))
  .map((entry) => entry.name);

/** The files of an example's .sous folder `sub`, by their path from the example. */
const filesOf = (example: string, sub: string): string[] => {
  const dir = join(EXAMPLES, example, ".sous", sub);
  return existsSync(dir) ? readdirSync(dir).map((name) => `.sous/${sub}/${name}`) : [];
};

test("examples/ holds the textkit, implement-ticket and build examples, and only YAML workflows", () => {
  assert.deepEqual(examples.sort(), ["build", "implement-ticket", "textkit"]);
  for (const example of examples) {
    for (const file of filesOf(example, "workflows")) assert.match(file, /\.yaml$/, `${example}/${file}`);
  }
});

test("textkit holds the workflows, the agents and the script sous init writes, as it writes them", () => {
  const templates = fileURLToPath(new URL("../templates/", import.meta.url));
  for (const [sub, names] of [["workflows", ["ticket.yaml", "wrap-up.yaml"]], ["agents", ["planner.md", "implementer.md", "reviewer.md"]], ["scripts", ["tests.sh"]]] as const) {
    for (const name of names) {
      const ours = join(EXAMPLES, "textkit", ".sous", sub, name);
      assert.ok(existsSync(ours), `textkit/.sous/${sub}/${name}`);
      assert.equal(readFileSync(ours, "utf8"), readFileSync(join(templates, sub, name), "utf8"), `textkit/.sous/${sub}/${name}`);
    }
  }
});

for (const example of examples) {
  test(`every workflow and agent of examples/${example} passes check in a git repository`, async (t) => {
    const project = folder(t);
    cpSync(join(EXAMPLES, example), project, { recursive: true });
    commitAll(project);
    const home = homePaths(folder(t));
    const files = [...filesOf(example, "workflows"), ...filesOf(example, "agents")];
    assert.ok(files.length > 0);
    for (const path of files) {
      const { problems, warnings } = await check({ project, path }, { home, offers: fixedOffers() });
      assert.deepEqual({ problems, warnings }, { problems: [], warnings: [] }, `${example}/${path}`);
    }
  });
}
