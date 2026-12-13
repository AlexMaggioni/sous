// The catalog through the server (design 9.3): GET /catalog lists the programs, the workflows,
// the agents, the skills and the MCP servers of a project, and the four detail calls give one of
// each. A workflow's steps are those of a run that has not started, and a skill's text and an MCP
// server's address come with their credentials hidden.

import assert from "node:assert/strict";
import { test } from "node:test";
import { SousError } from "@sous-run/sdk";
import { write } from "./helpers/files.js";
import { server } from "./helpers/server.js";
import { world } from "./helpers/world.js";

const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

test("GET /catalog lists what a run of the project can use, and the detail calls give one workflow, agent, skill and MCP server", async (t) => {
  const w = world(t);
  write(w.projectDir, {
    ".sous/workflows/fix.yaml":
      "description: Fix a bug and review the fix.\ninputs:\n  bug: { type: string, required: true, description: The bug. }\nsteps:\n  - id: fix\n    agent: fixer\n    prompt: Fix {{bug}}.\n  - id: ship\n    approval: Ship it?\n",
    ".sous/agents/fixer.md": "---\ndescription: Fixes bugs.\nharness: claude\n---\nYou fix bugs.\n",
    ".claude/skills/deploy/SKILL.md": `---\nname: deploy\ndescription: Deploys the app.\n---\nRun the deploy with ${TOKEN}.\n`,
    ".mcp.json": JSON.stringify({ mcpServers: { tracker: { command: "tracker-mcp", args: ["--token", "s3cret-value", "--verbose"] } } }),
  });
  const { client } = await server(t, w);

  const all = await client.catalog({ project: w.projectDir });
  assert.deepEqual(
    all.harnesses.map((row) => [row.name, row.ready, row.models.length > 0, row.efforts.length > 0]),
    [
      ["claude", true, true, true],
      ["codex", true, true, true],
    ],
  );
  assert.deepEqual(
    all.workflows.map((row) => [row.name, row.description, row.inputs.map((input) => [input.name, input.required])]),
    [["fix", "Fix a bug and review the fix.", [["bug", true]]]],
  );
  assert.deepEqual(
    all.agents.map((row) => [row.name, row.harness, row.description]),
    [["fixer", "claude", "Fixes bugs."]],
  );
  assert.deepEqual(
    all.skills.map((row) => [row.name, row.harness, row.description]),
    [["deploy", "claude", "Deploys the app."]],
  );
  assert.deepEqual(
    all.mcp.map((row) => [row.name, row.harness, row.kind]),
    [["tracker", "claude", "stdio"]],
  );
  assert.ok(!JSON.stringify(all).includes(TOKEN) && !JSON.stringify(all).includes("s3cret-value"));

  const outside = await client.catalog();
  assert.deepEqual([outside.workflows, outside.agents, outside.skills, outside.mcp], [[], [], [], []], "without a project, only the home's and the user's files count");

  const fix = await client.catalog.workflow("fix", { project: w.projectDir });
  assert.deepEqual([fix.name, fix.problems, fix.inputs.map((input) => input.description)], ["fix", [], ["The bug."]]);
  assert.deepEqual(
    fix.steps.map((step) => [step.id, step.kind, step.agent, step.state, step.entries.length]),
    [
      ["fix", "agent", "fixer", "idle", 0],
      ["ship", "approval", undefined, "idle", 0],
    ],
  );
  assert.deepEqual(
    fix.steps[0]!.exits.map((exit) => exit.to),
    ["ship"],
  );

  const fixer = await client.catalog.agent("fixer", { project: w.projectDir });
  assert.deepEqual([fixer.name, fixer.harness, fixer.instructions.trim()], ["fixer", "claude", "You fix bugs."]);

  const deploy = await client.catalog.skill("deploy", { project: w.projectDir });
  assert.equal(deploy.body.trim(), "Run the deploy with [REDACTED].");

  const tracker = await client.catalog.mcp("tracker", { project: w.projectDir });
  assert.deepEqual([tracker.kind, tracker.address], ["stdio", "tracker-mcp --token •••• --verbose"]);

  const missing = async (call: Promise<unknown>, error: string) =>
    assert.rejects(call, (thrown: unknown) => thrown instanceof SousError && thrown.status === 404 && thrown.message === error);
  await missing(client.catalog.workflow("nope", { project: w.projectDir }), "There is no workflow nope.");
  await missing(client.catalog.agent("nope", { project: w.projectDir }), "There is no agent nope.");
  await missing(client.catalog.skill("nope", { project: w.projectDir }), "There is no skill nope.");
  await missing(client.catalog.mcp("nope", { project: w.projectDir }), "There is no MCP server nope.");
});
