// Agent files (design 4.1 and 4.2): where sous finds an agent by its name, in order, and what it
// takes from a sous agent file, a Claude Code agent file and a Codex agent file.

import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findAgent, readAgentFile } from "../src/agents.js";
import { pickAvatar } from "../src/avatar.js";
import { homePaths } from "../src/home.js";
import type { AgentStep } from "../src/plan.js";
import { resolvePlan } from "../src/resolve.js";
import { folder, noModels } from "./helpers/files.js";

const CLAUDE_AGENT = `---
name: helper
description: Helps: with a colon, which strict YAML refuses and Claude Code takes
tools: Read, Bash
disallowedTools: WebSearch
model: inherit
effort: high
skills: [tdd, review]
color: blue
---
You help.
`;

const CLAUDE_SERVERS = `---
description: "Has servers."
tools: [Read]
skills: [tdd]
mcpServers:
  - github
  - linear:
      type: stdio
      command: npx
      args: [-y, "@linear/mcp"]
      env: { LINEAR_API_KEY: "\${LINEAR_API_KEY}" }
  - docs:
      type: http
      url: https://mcp.example.com/docs
      headers: { Authorization: "Bearer \${DOCS_TOKEN}" }
---
You use servers.
`;

const CODEX_AGENT = `model = "gpt-5.5"
model_reasoning_effort = "high"
developer_instructions = """
You review on Codex.
"""
avatar = { shape = "drop", color = "stone" }
`;

test("an agent name resolves in the order of design 4.2", (t) => {
  const project = folder(t);
  const home = homePaths(folder(t));
  const config = folder(t);
  const user = homedir();
  assert.match(user, /sous-test-home-/, "the test runs on the temporary HOME of with-temp-home.mjs");
  const saved = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  const name = `order-${process.pid}`;
  const places = [
    join(project, ".sous/agents", `${name}.md`),
    join(home.agents, `${name}.md`),
    join(project, ".claude/agents", `${name}.md`),
    join(config, "agents", `${name}.md`),
    join(user, ".claude/agents", `${name}.md`),
    join(project, ".codex/agents", `${name}.toml`),
    join(user, ".codex/agents", `${name}.toml`),
  ];
  t.after(() => {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
    for (const file of places) rmSync(file, { force: true });
  });
  for (const file of places) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, file.endsWith(".toml") ? 'developer_instructions = "Hi."\n' : "---\ndescription: Hi.\n---\nHi.\n");
  }
  for (const file of places) {
    assert.equal(findAgent(name, project, home)?.file, file);
    rmSync(file);
  }
  assert.equal(findAgent(name, project, home), undefined);
});

test("the format of an agent file comes from where it is", (t) => {
  const project = folder(t, {
    ".sous/agents/a.md": "---\ndescription: A.\n---\nA.\n",
    ".claude/agents/b.md": "---\ndescription: B.\n---\nB.\n",
    ".codex/agents/c.toml": 'developer_instructions = "C."\n',
  });
  const home = homePaths(folder(t));
  assert.deepEqual(["a", "b", "c"].map((name) => findAgent(name, project, home)?.format), ["sous", "claude", "codex"]);
});

test("sous takes the body, model, effort, tools, skills and avatar of a Claude Code agent file, with a loose frontmatter", (t) => {
  const project = folder(t, { ".claude/agents/helper.md": CLAUDE_AGENT });
  const file = join(project, ".claude/agents/helper.md");
  assert.deepEqual(readAgentFile(file), {
    name: "helper",
    file,
    format: "claude",
    harness: "claude",
    description: "Helps: with a colon, which strict YAML refuses and Claude Code takes",
    instructions: "You help.",
    defaults: { effort: "high", skills: ["tdd", "review"], tools: { allow: ["Read", "Bash"], deny: ["WebSearch"] } },
    avatar: pickAvatar("helper"),
    picked: { shape: true, color: true },
    problems: [],
  });
});

test("a Claude Code agent with skills and inline mcpServers gives a step its servers, and its tools allow each server", async (t) => {
  const project = folder(t, {
    ".claude/agents/servers.md": CLAUDE_SERVERS,
    ".sous/workflows/w.yaml": "steps:\n  - id: a\n    agent: servers\n    prompt: Do a.\n",
  });
  const { plan, problems } = await resolvePlan({ workflow: "w", inputs: {}, project, home: homePaths(folder(t)), offers: noModels });
  assert.deepEqual(problems, []);
  assert.deepEqual((plan!.steps[0] as AgentStep).settings, {
    agent: "servers",
    agentFile: join(project, ".claude/agents/servers.md"),
    harness: "claude",
    instructions: "You use servers.",
    skills: ["tdd"],
    // The comment of agents.ts says why: the run engine fills ${NAME} in when a turn starts.
    mcpServers: [
      { name: "linear", type: "stdio", command: "npx", args: ["-y", "@linear/mcp"], env: { LINEAR_API_KEY: "${LINEAR_API_KEY}" } },
      { name: "docs", type: "http", url: "https://mcp.example.com/docs", headers: { Authorization: "Bearer ${DOCS_TOKEN}" } },
    ],
    tools: { allow: ["Read", "mcp__github", "mcp__linear", "mcp__docs"] },
    avatar: pickAvatar("servers"),
  });
});

test("a Claude Code agent's server of a type sous does not run is a problem", (t) => {
  const project = folder(t, { ".claude/agents/sse.md": "---\nmcpServers:\n  - old: { type: sse, url: https://x.example.com }\n---\nBody.\n" });
  const file = join(project, ".claude/agents/sse.md");
  assert.deepEqual(readAgentFile(file).problems, [`${file}: the MCP server old has the type sse. sous runs stdio and http servers.`]);
});

test("a Codex agent file gives its instructions, model, effort and avatar, on Codex", async (t) => {
  const project = folder(t, {
    ".codex/agents/rev.toml": CODEX_AGENT,
    ".sous/workflows/w.yaml": "steps:\n  - id: a\n    agent: rev\n    prompt: Do a.\n",
  });
  const { plan, problems } = await resolvePlan({ workflow: "w", inputs: {}, project, home: homePaths(folder(t)), offers: noModels });
  assert.deepEqual(problems, []);
  assert.deepEqual((plan!.steps[0] as AgentStep).settings, {
    agent: "rev",
    agentFile: join(project, ".codex/agents/rev.toml"),
    harness: "codex",
    model: "gpt-5.5",
    effort: "high",
    instructions: "You review on Codex.",
    avatar: { shape: "drop", color: "stone" },
  });
});

test("a sous agent file is read as strict YAML with the keys of design 4.1", (t) => {
  const project = folder(t, {
    ".sous/agents/s.md": "---\ndescription: S.\nharness: codex\nmodel: gpt-5.5\nmcp_servers:\n  api: { url: https://api.example.com, headers: { Authorization: \"Bearer ${API_TOKEN}\" } }\n---\nYou are s.\n",
    ".sous/agents/loose.md": "---\ndescription: Helps: with a colon\n---\nBody.\n",
    ".sous/agents/wrong.md": "---\nmodel: [opus]\n---\nBody.\n",
  });
  const file = join(project, ".sous/agents/s.md");
  assert.deepEqual(readAgentFile(file), {
    name: "s",
    file,
    format: "sous",
    harness: "codex",
    description: "S.",
    instructions: "You are s.",
    defaults: { model: "gpt-5.5", mcp_servers: { api: { url: "https://api.example.com", headers: { Authorization: "Bearer ${API_TOKEN}" } } } },
    avatar: pickAvatar("s"),
    picked: { shape: true, color: true },
    problems: [],
  });
  const loose = join(project, ".sous/agents/loose.md");
  assert.equal(readAgentFile(loose).problems.length, 1);
  assert.match(readAgentFile(loose).problems[0]!, new RegExp(`^${loose} does not parse: [^\\n]+ at line \\d+, column \\d+\\.$`));
  const wrong = join(project, ".sous/agents/wrong.md");
  assert.deepEqual(readAgentFile(wrong).problems, [`model in ${wrong} must be a string that is not empty.`]);
});
