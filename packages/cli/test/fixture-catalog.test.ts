// The fixture home's catalog is E's (docs/features/view/mocks/shared/data.js): sous serve, started
// by the fixture's world in E's here project, lists E's agents, skills and MCP servers, the user's
// from the fixture's user folder and the projects' from their folders.

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentRow, McpRow, SkillRow } from "@sous-run/view";
import { SETUP } from "../src/workflow.js";
import { fixtureHome } from "./helpers/fixture-home.js";

test("sous serve --new-page in the fixture home lists E's agents, skills and MCP servers", async (t) => {
  const fixture = fixtureHome(t);
  const url = await fixture.world.serve(["--new-page"], fixture.here);
  const get = async <T>(path: string): Promise<T> => {
    const answer = await fetch(new URL(path, url));
    assert.equal(answer.status, 200, path);
    return (await answer.json()) as T;
  };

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
});
