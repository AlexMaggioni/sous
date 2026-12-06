// The fixture home's catalog is E's (docs/features/view/mocks/shared/data.js and the avatars of
// e-graph-chat/data-extra.js): sous serve, started by the fixture's world in E's here project, lists
// E's workflows, agents, skills and MCP servers, the user's from the fixture's user folder, the
// home's from the sous home and the projects' from their folders.

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentRow, McpRow, SkillRow, WorkflowRow, WorkflowView } from "@sous-run/view";
import { SETUP } from "../src/workflow.js";
import { fixtureHome } from "./helpers/fixture-home.js";

test("sous serve --new-page in the fixture home lists E's workflows, agents, skills and MCP servers", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve(["--new-page"], fixture.here);
  const get = async <T>(path: string): Promise<T> => {
    const answer = await fetch(new URL(path, url));
    assert.equal(answer.status, 200, path);
    return (await answer.json()) as T;
  };

  await t.test("the workflows are E's: implement-ticket in billing-api, release-notes in web, and triage in the home with the warning about triager", async () => {
    const workflows = await get<WorkflowRow[]>("api/workflows");
    assert.deepEqual(
      workflows.map((workflow) => [workflow.name, workflow.project?.name ?? "home", workflow.file, workflow.problems]),
      [
        ["implement-ticket", "billing-api", join(fixture.here, ".sous", "workflows", "implement-ticket.md"), []],
        ["release-notes", "web", join(fixture.projects.web, ".sous", "workflows", "release-notes.md"), []],
        ["triage", "home", join(fixture.world.home, "workflows", "triage.md"), []],
      ],
    );
    const warnings = (name: string) => workflows.find((workflow) => workflow.name === name)?.warnings;
    assert.deepEqual(warnings("implement-ticket"), []);
    assert.deepEqual(warnings("release-notes"), []);
    assert.equal(warnings("triage")?.length, 1);
    assert.match(warnings("triage")![0]!, /\btriager\b/);
    assert.match(warnings("triage")![0]!, /no agent file/);
    assert.deepEqual(
      workflows.find((workflow) => workflow.name === "implement-ticket")?.members.map(({ member, avatar }) => [member, avatar.shape, avatar.color]),
      [
        ["implementer", "blob", "sage"],
        ["reviewer", "hex", "lavender"],
        ["verifier", "square", "teal"],
      ],
    );
  });

  await t.test("the agents are E's five, with E's avatars and programs", async () => {
    const agents = await get<AgentRow[]>("api/agents");
    const shown = (name: string) => {
      const agent = agents.find((one) => one.name === name);
      return agent && [agent.program, agent.avatar, agent.model, agent.effort];
    };
    const set = (shape: string, color: string) => ({ shape, color, picked: { shape: false, color: false } });
    assert.deepEqual(shown("implementer"), ["claude", set("blob", "sage"), "sonnet", "medium"]);
    assert.deepEqual(shown("reviewer"), ["claude", set("hex", "lavender"), "opus", "high"]);
    assert.deepEqual(shown("verifier"), ["claude", set("square", "teal"), "sonnet", "low"]);
    assert.deepEqual(shown("writer"), ["claude", set("drop", "rose"), "sonnet", "low"]);
    assert.deepEqual(shown("codex-fixer"), ["codex", set("circle", "olive"), "gpt-5.5-codex", "medium"]);
    assert.deepEqual(agents.map((agent) => agent.name).sort(), ["codex-fixer", "implementer", "reviewer", SETUP, "verifier", "writer"].sort());
  });

  await t.test("the agents are E's, the user's ones from the user folder", async () => {
    const agents = await get<AgentRow[]>("api/agents");
    const where = (name: string) => agents.find((agent) => agent.name === name)?.file;
    assert.equal(where("implementer"), join(fixture.user, ".claude", "agents", "implementer.md"));
    assert.equal(where("reviewer"), join(fixture.user, ".claude", "agents", "reviewer.md"));
    assert.equal(where("verifier"), join(fixture.user, ".claude", "agents", "verifier.md"));
    assert.equal(where("codex-fixer"), join(fixture.user, ".codex", "agents", "codex-fixer.toml"));
    assert.equal(where(SETUP), join(fixture.here, ".claude", "agents", "setup.md"));
    assert.equal(where("writer"), join(fixture.projects.web, ".claude", "agents", "writer.md"));
  });

  await t.test("the skills are E's six, release-notes in web and the rest the user's", async () => {
    const skills = await get<SkillRow[]>("api/skills");
    assert.deepEqual(
      skills.map((skill) => [skill.name, skill.project?.name ?? "user"]).sort(),
      [
        ["implementing", "user"],
        ["qa-proof", "user"],
        ["release-notes", "web"],
        ["reviewing", "user"],
        ["security-review", "user"],
        ["writing-tests", "user"],
      ],
    );
    assert.deepEqual(
      skills.find((skill) => skill.name === "implementing")?.usedBy.map((chip) => chip.name),
      ["implementer"],
    );
  });

  await t.test("the MCP servers are E's linear and github for the user, and slack in web", async () => {
    const servers = await get<McpRow[]>("api/mcp");
    const userFile = join(fixture.user, ".claude", ".claude.json");
    const webFile = join(fixture.projects.web, ".mcp.json");
    assert.deepEqual(
      servers.map((server) => [server.name, server.configs.map((config) => [config.scope, config.project?.name ?? "user", config.kind, config.file])]).sort(),
      [
        ["github", [["user", "user", "http", userFile]]],
        ["linear", [["user", "user", "http", userFile]]],
        ["slack", [["project", "web", "stdio", webFile]]],
      ],
    );
  });

  await t.test("the MCP servers' addresses are E's, and slack's env is masked", async () => {
    const servers = await get<McpRow[]>("api/mcp");
    const shown = (name: string) => servers.find((server) => server.name === name)?.configs.map(({ address, env, headers }) => ({ address, env, headers }));
    assert.deepEqual(shown("linear"), [{ address: "https://mcp.linear.app/mcp", env: {}, headers: {} }]);
    assert.deepEqual(shown("github"), [{ address: "https://api.githubcopilot.com/mcp/", env: {}, headers: {} }]);
    assert.deepEqual(shown("slack"), [{ address: "npx @slack/mcp-server", env: { SLACK_TOKEN: "••••" }, headers: {} }]);
  });

  await t.test("implement-ticket's view lists its four fixture runs, newest first", async () => {
    const view = await get<WorkflowView>(`api/workflows/implement-ticket?project=${encodeURIComponent(fixture.here)}`);
    assert.equal(view.project?.name, "billing-api");
    // E's lastRuns of implement-ticket. The view lists them newest first, by createdAt.
    assert.deepEqual(view.runs.map((run) => run.id).sort(), ["r-1c5f", "r-3f9a", "r-4a2c", "r-7k2m"]);
    const started = view.runs.map((run) => Date.parse(run.createdAt));
    assert.deepEqual(started, [...started].sort((a, b) => b - a));
    assert.equal(view.lastRun?.id, view.runs[0]?.id);
    assert.deepEqual(
      view.members.map((member) => member.member),
      [SETUP, "implementer", "reviewer", "verifier"],
    );
  });
});
