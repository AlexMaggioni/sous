// Named results (triggers design 8.5): a workflow's top-level `results` maps a name to
// <step>/<file>, a file a step saves. `sous check` and a start refuse a step the workflow lacks and
// a file the step does not save. The plan keeps the map, and the run's view gives each name with
// the text of the latest saved file, trimmed, at most 1000 characters, and no value while the file
// is not saved yet.

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { check, resolvePlan } from "../src/resolve.js";
import { folder, noModels, write, type Cleanup } from "./helpers/files.js";
import { server } from "./helpers/server.js";
import { world } from "./helpers/world.js";

/** A workflow whose script step open-pr saves pr-url.txt, after these top-level lines. */
const OPEN_PR = (top: string) => `${top}steps:\n  - id: open-pr\n    run: 'printf u > "$SOUS_OUT/pr-url.txt"'\n    outputs:\n      pr-url.txt: The pull request's URL.\n`;

/** The problems and warnings `sous check` gives for the workflow w of this text. */
async function checked(t: Cleanup, text: string) {
  const project = folder(t, { ".sous/workflows/w.yaml": text });
  const home = homePaths(folder(t));
  return { ...(await check({ project, name: "w" }, { home, offers: noModels })), file: join(project, ".sous/workflows/w.yaml"), project, home };
}

test("results naming a step's saved file have no problem, and the plan keeps the map", async (t) => {
  const project = folder(t, { ".sous/workflows/w.yaml": OPEN_PR("results:\n  pr_url: open-pr/pr-url.txt\n") });
  const resolved = await resolvePlan({ workflow: "w", inputs: {}, project, home: homePaths(folder(t)), offers: noModels });
  assert.deepEqual(resolved.problems, []);
  assert.deepEqual(resolved.plan?.results, { pr_url: "open-pr/pr-url.txt" });
  const none = await resolvePlan({ workflow: "w", inputs: {}, project: folder(t, { ".sous/workflows/w.yaml": OPEN_PR("") }), home: homePaths(folder(t)), offers: noModels });
  assert.equal(none.plan !== undefined && "results" in none.plan, false, "a workflow with no results has none in its plan");
});

test("sous check refuses a result whose step the workflow lacks, or whose file the step does not save", async (t) => {
  const noStep = await checked(t, OPEN_PR("results:\n  pr_url: open-it/pr-url.txt\n"));
  assert.deepEqual(noStep.problems, ["`results` names open-it/pr-url.txt for pr_url, and the workflow has no step open-it."]);
  const noFile = await checked(t, OPEN_PR("results:\n  pr_url: open-pr/url.txt\n"));
  assert.deepEqual(noFile.problems, ["`results` names open-pr/url.txt for pr_url, and step open-pr declares no output url.txt. It declares pr-url.txt."]);
  const saves = await checked(t, "results:\n  summary: a/summary.md\nsteps:\n  - { id: a, prompt: Do a. }\n");
  assert.deepEqual(saves.problems, ["`results` names a/summary.md for summary, and step a declares no output summary.md. It declares none."]);
});

test("a result needs a plain name and a reference, and results must be a map", async (t) => {
  const name = await checked(t, OPEN_PR("results:\n  pr url: open-pr/pr-url.txt\n"));
  assert.deepEqual(name.problems, ["The result pr url needs a name of letters, digits, dashes and underscores."]);
  const ref = await checked(t, OPEN_PR("results:\n  pr_url: pr-url.txt\n"));
  assert.deepEqual(ref.problems, ["`results` gives pr_url the value pr-url.txt, which is not a reference such as open-pr/pr-url.txt."]);
  const list = await checked(t, OPEN_PR("results: [open-pr/pr-url.txt]\n"));
  assert.deepEqual(list.problems, ["`results` must be a map from a name to a reference such as open-pr/pr-url.txt."]);
});

test("a start refuses a result that names no saved file", async (t) => {
  const w = world(t);
  write(w.projectDir, { ".sous/workflows/w.yaml": OPEN_PR("results:\n  pr_url: open-pr/url.txt\n") });
  const { client } = await server(t, w);
  await assert.rejects(client.runs.start({ project: w.projectDir, workflow: "w" }), /`results` names open-pr\/url\.txt for pr_url, and step open-pr declares no output url\.txt\./);
});

test("the run's view gives each result trimmed, at most 1000 characters, and no value for a file not saved yet", async (t) => {
  const w = world(t);
  const long = "x".repeat(1500);
  const workflow = {
    results: { pr_url: "open-pr/pr-url.txt", long: "write-long/long.txt", later: "after/later.txt" },
    steps: [
      { id: "open-pr", run: `printf '  https://github.com/o/r/pull/7 \\n\\n' > "$SOUS_OUT/pr-url.txt"`, outputs: { "pr-url.txt": "The URL." } },
      { id: "write-long", run: `printf '\\n${long}' > "$SOUS_OUT/long.txt"`, outputs: { "long.txt": "A long text." } },
      { id: "wait", approval: "Go on?" },
      { id: "after", run: `printf 'later' > "$SOUS_OUT/later.txt"`, outputs: { "later.txt": "A later text." } },
    ],
  };
  write(w.projectDir, { ".sous/workflows/w.yaml": JSON.stringify(workflow, null, 2) });
  const { client } = await server(t, w);
  const { id } = await client.runs.start({ project: w.projectDir, workflow: "w", place: "folder" });
  await w.until("the run to wait for its approval", () => w.record(id).status === "waiting");
  const view = await client.runs.get(id);
  assert.deepEqual(view.results, [{ name: "pr_url", value: "https://github.com/o/r/pull/7" }, { name: "long", value: "x".repeat(1000) }, { name: "later" }]);
  assert.deepEqual(w.record(id).plan.results, workflow.results);
});

test("a run of a workflow with no results has no results in its view", async (t) => {
  const w = world(t);
  write(w.projectDir, { ".sous/workflows/w.yaml": OPEN_PR("") });
  const { client } = await server(t, w);
  const { id } = await client.runs.start({ project: w.projectDir, workflow: "w", place: "folder" });
  assert.equal(await w.settled(id), "done");
  assert.equal("results" in (await client.runs.get(id)), false);
});

test("a result reads only the first 64 KB of its file, so text after them stays out of the view", async (t) => {
  const w = world(t);
  // 70,000 spaces, then a word: the first 65,536 bytes hold only spaces, which trim to nothing.
  const workflow = {
    results: { big: "write-big/big.txt" },
    steps: [{ id: "write-big", run: `head -c 70000 /dev/zero | tr '\\0' ' ' > "$SOUS_OUT/big.txt" && printf late >> "$SOUS_OUT/big.txt"`, outputs: { "big.txt": "A big text." } }],
  };
  write(w.projectDir, { ".sous/workflows/w.yaml": JSON.stringify(workflow, null, 2) });
  const { client } = await server(t, w);
  const { id } = await client.runs.start({ project: w.projectDir, workflow: "w", place: "folder" });
  assert.equal(await w.settled(id), "done");
  assert.deepEqual((await client.runs.get(id)).results, [{ name: "big", value: "" }]);
});
