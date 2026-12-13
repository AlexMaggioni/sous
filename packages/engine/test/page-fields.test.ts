// What the API carries for the page (decision 95): a run's row has the avatar and the now line of
// its entry at work and the first line of its result or reason, what waits has the time it began
// and the avatar of the agent that asks, the catalog's rows count each workflow's problems and
// warnings and give each agent's model, an agent's view names the workflows that use it, a
// workflow's view has its file's text, and GET /health names the person's home folder. Then
// decisions 101 to 103: an agent's avatar says which keys sous picked and carries the line as
// written, a question carries the name of its agent, and the catalog of a missing folder is a 404.
// Decision 112: a project whose folder is gone is marked so in GET /projects.

import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SousError } from "@sous-run/sdk";
import { pickAvatar } from "../src/avatar.js";
import { readEntry } from "../src/entries.js";
import { startRun } from "../src/dispatch.js";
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
  assert.deepEqual([wait!.kind, wait!.entry, wait!.since, "avatar" in wait!, "agent" in wait!], ["approval", "ship.1", readEntry(w.run(id), "ship.1")!.startedAt, false, false]);
  assert.deepEqual(runRows(w.home)[0]!.waits, [wait]);
});

test("a question of a step that names an agent carries the agent's name, so a needs card draws its letter from it (decision 102)", async (t) => {
  const w = world(t, [{ match: "Review it", calls: [ask("Which branch?")] }]);
  const { id } = startRun(w.home, plan("review", [agent("check", "Review it.", { settings: { agent: "critic", avatar: TEAL } })]), { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");

  const view = runView(w.home, id);
  const asked = view.events.find((event) => event.kind === "question")!;
  assert.deepEqual(view.waits, [{ kind: "question", entry: "check.1", text: "Which branch?", since: asked.at, avatar: TEAL, agent: "critic" }]);
  assert.deepEqual(runRows(w.home)[0]!.waits, view.waits);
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

test("a workflow's defaults.agent names the agent for each agent step that names none, so the agent's view counts it", async (t) => {
  const w = world(t);
  write(w.projectDir, {
    ".sous/workflows/fix.yaml": "description: Fix with the default.\ndefaults:\n  agent: fixer\nsteps:\n  - id: a\n    prompt: Fix it.\n  - id: b\n    agent: reviewer\n    prompt: Review.\n",
    ".sous/workflows/plain.yaml": "steps:\n  - id: a\n    prompt: Do a.\n",
    ".sous/agents/fixer.md": "---\ndescription: Fixes bugs.\n---\nYou fix bugs.\n",
    ".sous/agents/reviewer.md": "---\ndescription: Reviews.\n---\nYou review.\n",
  });
  const { client } = await server(t, w);
  assert.deepEqual((await client.catalog.agent("fixer", { project: w.projectDir })).usedBy, [{ name: "fix", description: "Fix with the default." }]);
  assert.deepEqual((await client.catalog.agent("reviewer", { project: w.projectDir })).usedBy, [{ name: "fix", description: "Fix with the default." }]);
});

test("an agent's avatar says which keys sous picked from the name, and carries the avatar line as its file writes it (decision 101)", async (t) => {
  const w = world(t);
  write(w.projectDir, {
    ".claude/agents/set.md": "---\ndescription: Set.\navatar: { shape: hex, color: teal }   \n---\nYou are set.\n",
    ".claude/agents/half.md": "---\navatar: { shape: square, color: pink }\n---\nYou are half.\n",
    ".claude/agents/bare.md": "---\ndescription: Bare.\n---\nYou are bare.\n",
    ".codex/agents/tom.toml": 'developer_instructions = "You are tom."\navatar = { color = "rose" }\n\n[mcp_servers.docs]\nurl = "https://example.com"\n',
    ".sous/agents/own.md": "---\ndescription: Own.\navatar: { shape: drop }\n---\nYou are own.\n",
  });
  const { client } = await server(t, w);
  const avatar = async (name: string) => (await client.catalog.agent(name, { project: w.projectDir })).avatar;

  assert.deepEqual(await avatar("set"), { shape: "hex", color: "teal", picked: { shape: false, color: false }, line: "avatar: { shape: hex, color: teal }" });
  assert.deepEqual(await avatar("half"), { shape: "square", color: pickAvatar("half").color, picked: { shape: false, color: true }, line: "avatar: { shape: square, color: pink }" });
  assert.deepEqual(await avatar("bare"), { ...pickAvatar("bare"), picked: { shape: true, color: true } });
  assert.deepEqual(await avatar("tom"), { shape: pickAvatar("tom").shape, color: "rose", picked: { shape: true, color: false }, line: 'avatar = { color = "rose" }' });
  assert.deepEqual(await avatar("own"), { shape: "drop", color: pickAvatar("own").color, picked: { shape: false, color: true }, line: "avatar: { shape: drop }" });

  // The catalog's rows keep the avatar alone.
  const rows = (await client.catalog({ project: w.projectDir })).agents;
  assert.deepEqual(rows.find((row) => row.name === "set")?.avatar, { shape: "hex", color: "teal" });
});

test("an avatar written as a block carries all its lines as written, and no line after it (decision 101)", async (t) => {
  const w = world(t);
  write(w.projectDir, {
    ".claude/agents/block.md": "---\navatar:\n  shape: hex   \n  # the team's color\n  color: teal\n\ndescription: Block.\n---\nYou are block.\n",
    ".claude/agents/last.md": "---\ndescription: Last.\navatar:\n    shape: drop\n\n---\nYou are last.\n",
    ".claude/agents/flow.md": "---\navatar: { shape: square,\n    color: rose }\nmodel: haiku\n---\nYou are flow.\n",
    ".codex/agents/table.toml": 'developer_instructions = "You are table."\n\n[avatar]\nshape = "blob"\ncolor = "olive"\n\n[mcp_servers.docs]\nurl = "https://example.com"\n',
    ".codex/agents/dotted.toml": 'developer_instructions = "You are dotted."\navatar.shape = "circle"\navatar.color = "sand"\n',
  });
  const { client } = await server(t, w);
  const avatar = async (name: string) => (await client.catalog.agent(name, { project: w.projectDir })).avatar;

  assert.deepEqual(await avatar("block"), { shape: "hex", color: "teal", picked: { shape: false, color: false }, line: "avatar:\n  shape: hex\n  # the team's color\n  color: teal" });
  assert.deepEqual(await avatar("last"), { shape: "drop", color: pickAvatar("last").color, picked: { shape: false, color: true }, line: "avatar:\n    shape: drop" });
  assert.deepEqual(await avatar("flow"), { shape: "square", color: "rose", picked: { shape: false, color: false }, line: "avatar: { shape: square,\n    color: rose }" });
  assert.deepEqual(await avatar("table"), { shape: "blob", color: "olive", picked: { shape: false, color: false }, line: '[avatar]\nshape = "blob"\ncolor = "olive"' });
  assert.deepEqual(await avatar("dotted"), { shape: "circle", color: "sand", picked: { shape: false, color: false }, line: 'avatar.shape = "circle"\navatar.color = "sand"' });
});

test("GET /catalog of a folder that is not there answers 404 and says so (decision 103)", async (t) => {
  const w = world(t);
  const { client } = await server(t, w);
  const gone = join(w.dir, "gone");
  write(w.dir, { "a-file": "Not a folder.\n" });
  for (const project of [gone, join(w.dir, "a-file")]) {
    await assert.rejects(client.catalog({ project }), (thrown: unknown) => {
      assert.ok(thrown instanceof SousError, String(thrown));
      assert.deepEqual([thrown.status, thrown.message], [404, `There is no folder at ${project}.`]);
      return true;
    });
  }
  assert.ok((await client.catalog({ project: w.projectDir })).harnesses.length, "a folder that is there still has its catalog");
});

test("GET /projects marks a project whose folder is gone with gone: true, and a project that is there has no such field (decision 112)", async (t) => {
  const w = world(t, [{ match: "Note it", calls: [handoff("Noted.")] }]);
  const other = join(w.dir, "other");
  mkdirSync(other);
  const there = startRun(w.home, plan("there", [agent("note", "Note it.")]), { project: w.projectDir });
  const gone = startRun(w.home, plan("gone", [agent("note", "Note it.")]), { project: other });
  assert.deepEqual([await w.settled(there.id), await w.settled(gone.id)], ["done", "done"]);
  rmSync(other, { recursive: true });
  const { client } = await server(t, w);
  const rows = await client.projects();
  assert.deepEqual(
    [...rows].sort((a, b) => a.dir.localeCompare(b.dir)),
    [
      { name: "other", dir: other, gone: true },
      { name: "project", dir: w.projectDir },
    ],
  );
});

test("GET /health names the person's home folder", async (t) => {
  const w = world(t);
  const { client } = await server(t, w);
  const health = await client.health();
  assert.deepEqual([health.home, health.userHome], [w.home.home, homedir()]);
});
