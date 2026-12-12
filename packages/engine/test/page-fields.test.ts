// What the API carries for the page (decision 95): a run's row has the avatar and the now line of
// its entry at work and the first line of its result or reason, what waits has the time it began
// and the avatar of the agent that asks, the catalog's rows count each workflow's problems and
// warnings and give each agent's model, an agent's view names the workflows that use it, a
// workflow's view has its file's text, and GET /health names the person's home folder.

import assert from "node:assert/strict";
import { homedir } from "node:os";
import { test } from "node:test";
import { readEntry } from "../src/entries.js";
import { startRun } from "../src/runs.js";
import { runRows, runView } from "../src/views.js";
import { write } from "./helpers/files.js";
import { agent, approval, exit, plan } from "./helpers/plan.js";
import { server } from "./helpers/server.js";
import { ask, handoff, release, waitFor, world } from "./helpers/world.js";

const TEAL = { shape: "hex", color: "teal" } as const;
const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

test("a running run's row has the avatar of its entry at work and what it does now, and a done run's row the first line of its result", async (t) => {
  const w = world(t);
  const command = waitFor(w, "go");
  w.rules([{ match: "Build the store", calls: [{ tool: "Bash", args: { command } }, handoff("Built the **store**.\n\nIt uses SQLite.")] }]);
  const { id } = startRun(w.home, plan("store", [agent("build", "Build the store.", { settings: { avatar: TEAL } })]), { project: w.projectDir });

  await w.until("the row to say what build.1 does", () => runRows(w.home)[0]?.now?.startsWith("running ") === true);
  const running = runRows(w.home)[0]!;
  assert.deepEqual([running.status, running.at, running.avatar], ["running", ["build.1"], TEAL]);
  assert.ok(running.now!.startsWith("running while [ ! -f "), running.now);
  assert.deepEqual([running.result, running.reason], [undefined, undefined]);

  release(w, "go");
  assert.equal(await w.settled(id), "done");
  const done = runRows(w.home)[0]!;
  assert.deepEqual([done.at, done.avatar, done.now, done.result, done.reason], [[], undefined, undefined, "Built the store.", undefined]);
  assert.equal(runView(w.home, id).result, "Built the **store**.\n\nIt uses SQLite.", "the run's view keeps the whole message");
});

test("a blocked run's row has the first line of its reason", async (t) => {
  const w = world(t, [
    { match: "Write it", calls: [handoff("A draft.")] },
    { match: "Review it", calls: [handoff("Shorter, please.", "again")] },
  ]);
  const loop = plan("loop", [
    agent("write", "Write it.", { exits: [exit("review")], maxEntries: 1 }),
    agent("review", "Review it.", { exits: [exit("again", "write"), exit("ship", "done")] }),
  ]);
  const { id } = startRun(w.home, loop, { project: w.projectDir });
  assert.equal(await w.settled(id), "blocked");
  const row = runRows(w.home)[0]!;
  assert.deepEqual([row.reason, row.result, row.avatar, row.now], ["The step write was entered once, its cap.", undefined, undefined, undefined]);
});

test("a question that waits has the time it was asked and the avatar of the agent that asks, and the waiting row has no entry at work", async (t) => {
  const w = world(t, [{ match: "Plan it", calls: [ask("Which database?")] }]);
  const { id } = startRun(w.home, plan("store", [agent("plan", "Plan it.", { settings: { avatar: TEAL } })]), { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");

  const view = runView(w.home, id);
  const asked = view.events.find((event) => event.kind === "question")!;
  assert.deepEqual(view.waits, [{ kind: "question", entry: "plan.1", text: "Which database?", since: asked.at, avatar: TEAL }]);
  const row = runRows(w.home)[0]!;
  assert.deepEqual(row.waits, view.waits);
  assert.deepEqual([row.at, row.avatar, row.now], [[], undefined, undefined]);
});

test("an approval that waits has the time the run entered its step, and no avatar", async (t) => {
  const w = world(t, [{ match: "Write it", calls: [handoff("A draft.")] }]);
  const p = plan("ship", [agent("write", "Write it.", { exits: [exit("ship")] }), approval("ship", "Ship the draft?", [exit("yes", "done"), exit("no", "write")])]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");

  const [wait] = runView(w.home, id).waits;
  assert.deepEqual([wait!.kind, wait!.entry, wait!.since, "avatar" in wait!], ["approval", "ship.1", readEntry(w.run(id), "ship.1")!.startedAt, false]);
  assert.deepEqual(runRows(w.home)[0]!.waits, [wait]);
});

test("the catalog's rows count each workflow's problems and warnings and give each agent's model, an agent names the workflows that use it, and a workflow has its text", async (t) => {
  const w = world(t);
  const fix = `# Fix a bug with ${TOKEN}.\ndescription: Fix a bug.\nsteps:\n  - id: fix\n    agent: fixer\n    prompt: Fix it.\n`;
  write(w.projectDir, {
    ".sous/workflows/fix.yaml": fix,
    ".sous/workflows/split.yaml": "description: Split the work.\nsteps:\n  - id: r\n    parallel:\n      - id: x\n        agent: fixer\n        prompt: Do x.\n      - id: y\n        prompt: Do y.\n",
    ".sous/workflows/codex.yaml": "steps:\n  - id: a\n    prompt: Do a.\n    harness: codex\n    skills: [tdd]\n",
    ".sous/workflows/broken.yaml": "steps:\n  - id: a\n    prompt: Do a.\n    harness: codex\n    effort: max\n",
    ".sous/workflows/other.yaml": "steps:\n  - id: a\n    agent: reviewer\n    prompt: Review.\n",
    ".sous/agents/fixer.md": "---\ndescription: Fixes bugs.\nmodel: opus\n---\nYou fix bugs.\n",
    ".sous/agents/reviewer.md": "---\ndescription: Reviews.\n---\nYou review.\n",
    ".sous/agents/idle.md": "---\ndescription: Nobody uses it.\n---\nYou wait.\n",
  });
  const { client } = await server(t, w);

  const all = await client.catalog({ project: w.projectDir });
  assert.deepEqual(
    all.workflows.map((row) => [row.name, row.problems, row.warnings]),
    [
      ["broken", 1, 0],
      ["codex", 0, 1],
      ["fix", 0, 0],
      ["other", 0, 0],
      ["split", 0, 0],
    ],
  );
  assert.deepEqual(
    all.agents.map((row) => [row.name, row.model]),
    [
      ["fixer", "opus"],
      ["idle", undefined],
      ["reviewer", undefined],
    ],
  );

  const fixer = await client.catalog.agent("fixer", { project: w.projectDir });
  assert.deepEqual([fixer.model, fixer.usedBy], [
    "opus",
    [
      { name: "fix", description: "Fix a bug." },
      { name: "split", description: "Split the work." },
    ],
  ]);
  assert.deepEqual((await client.catalog.agent("reviewer", { project: w.projectDir })).usedBy, [{ name: "other" }]);
  assert.deepEqual((await client.catalog.agent("idle", { project: w.projectDir })).usedBy, []);

  const view = await client.catalog.workflow("fix", { project: w.projectDir });
  assert.equal(view.source, fix.replace(TOKEN, "[REDACTED]"));
  assert.deepEqual([view.problems, view.warnings], [[], []]);
});

test("GET /health names the person's home folder", async (t) => {
  const w = world(t);
  const { client } = await server(t, w);
  const health = await client.health();
  assert.deepEqual([health.home, health.userHome], [w.home.home, homedir()]);
});
