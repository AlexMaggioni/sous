// The user's config.json, in the home. It says where the programs are, the server's port, whether
// the server sends notifications, and the user's layer of defaults for agent steps (design 4.4). A
// value of the wrong type throws a sentence that names the key and the file.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths, readConfig, type HomePaths } from "../src/home.js";

/** A new home whose config.json holds `config`, written as JSON, or as it is when it is text. With none, the home has no config.json. */
function homeWith(t: { after(fn: () => void): void }, config?: unknown): HomePaths {
  const dir = mkdtempSync(join(tmpdir(), "sous-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = homePaths(dir);
  if (config !== undefined) writeFileSync(paths.config, typeof config === "string" ? config : JSON.stringify(config));
  return paths;
}

test("a home with no config.json has port 4318, notifications on and no defaults", (t) => {
  assert.deepEqual(readConfig(homeWith(t)), { port: 4318, notifications: true, defaults: {} });
});

test("a config.json with every key reads as written", (t) => {
  const defaults = {
    agent: "implementer",
    harness: "codex",
    model: "gpt-5.5",
    effort: "high",
    skills: ["tdd"],
    mcp_servers: {
      linear: { command: "npx", args: ["-y", "@linear/mcp"], env: { LINEAR_API_KEY: "${LINEAR_API_KEY}" } },
      docs: { url: "https://mcp.example.com/docs", headers: { authorization: "Bearer ${DOCS_TOKEN}" } },
      inherited: false,
    },
    tools: { allow: ["Bash(git *)"], deny: ["WebSearch"] },
    helpers: { mode: "ask", max: 3, depth: 1 },
  };
  const config = { claudePath: "/bin/claude", codexPath: "/bin/codex", port: 5000, notifications: false, defaults };
  assert.deepEqual(readConfig(homeWith(t, config)), config);
});

test("helpers in the defaults may be one word", (t) => {
  for (const word of ["off", "on", "ask"]) {
    assert.deepEqual(readConfig(homeWith(t, { defaults: { helpers: word } })).defaults, { helpers: word });
  }
});

test("keys of the old sous's config.json are left alone", (t) => {
  const old = { claudePath: "/bin/claude", maxAgents: 4, defaultPlace: "worktree", notify: true, retries: 2, keepDays: 30 };
  assert.deepEqual(readConfig(homeWith(t, old)), { claudePath: "/bin/claude", port: 4318, notifications: true, defaults: {} });
});

test("a config.json that is not JSON throws, naming the file", (t) => {
  const paths = homeWith(t, "{ port: ");
  assert.throws(() => readConfig(paths), (error: Error) => error.message.startsWith(`${paths.config} is not JSON: `));
});

test("a config.json that cannot be read throws, naming the file", (t) => {
  const paths = homeWith(t);
  mkdirSync(paths.config);
  assert.throws(() => readConfig(paths), (error: Error) => error.message.startsWith(`${paths.config} cannot be read: EISDIR`));
});

test("a config.json that holds no JSON object throws, naming the file", (t) => {
  for (const text of ["[]", "null", "4318"]) {
    const paths = homeWith(t, text);
    assert.throws(() => readConfig(paths), { message: `${paths.config} must hold a JSON object.` });
  }
});

test("a value of the wrong type throws a sentence that names the key and the file", (t) => {
  const text = "must be a string that is not empty.";
  const port = "must be a whole number from 1 to 65535.";
  const count = "must be a whole number of 0 or more.";
  const cases: [unknown, string][] = [
    [{ port: "4318" }, `port in FILE ${port}`],
    [{ port: 0 }, `port in FILE ${port}`],
    [{ port: 65536 }, `port in FILE ${port}`],
    [{ port: 4318.5 }, `port in FILE ${port}`],
    [{ notifications: "no" }, "notifications in FILE must be true or false."],
    [{ defaults: [] }, "defaults in FILE must be an object."],
    [{ defaults: { modle: "sonnet" } }, "defaults in FILE has the key modle, which is not one of agent, harness, model, effort, skills, mcp_servers, tools, helpers and secrets."],
    [{ defaults: { agent: "" } }, `defaults.agent in FILE ${text}`],
    [{ defaults: { model: 5 } }, `defaults.model in FILE ${text}`],
    [{ defaults: { effort: null } }, `defaults.effort in FILE ${text}`],
    [{ defaults: { harness: "gemini" } }, 'defaults.harness in FILE must be "claude" or "codex".'],
    [{ defaults: { skills: "tdd" } }, "defaults.skills in FILE must be a list of strings that are not empty."],
    [{ defaults: { skills: ["tdd", ""] } }, "defaults.skills in FILE must be a list of strings that are not empty."],
    [{ defaults: { mcp_servers: [] } }, "defaults.mcp_servers in FILE must be an object."],
    [{ defaults: { mcp_servers: { docs: true } } }, "defaults.mcp_servers.docs in FILE must be false, or an object with a command or a url."],
    [{ defaults: { mcp_servers: { docs: {} } } }, "defaults.mcp_servers.docs in FILE must be false, or an object with a command or a url."],
    [{ defaults: { mcp_servers: { linear: { command: "" } } } }, `defaults.mcp_servers.linear.command in FILE ${text}`],
    [{ defaults: { mcp_servers: { linear: { command: "npx", args: "-y" } } } }, "defaults.mcp_servers.linear.args in FILE must be a list of strings."],
    [{ defaults: { mcp_servers: { linear: { command: "npx", env: { KEY: 1 } } } } }, "defaults.mcp_servers.linear.env in FILE must be an object of strings."],
    [{ defaults: { mcp_servers: { linear: { command: "npx", url: "https://x" } } } }, "defaults.mcp_servers.linear in FILE has the key url, which is not one of command, args and env."],
    [{ defaults: { mcp_servers: { docs: { url: "" } } } }, `defaults.mcp_servers.docs.url in FILE ${text}`],
    [{ defaults: { mcp_servers: { docs: { url: "https://x", headers: [] } } } }, "defaults.mcp_servers.docs.headers in FILE must be an object of strings."],
    [{ defaults: { tools: [] } }, "defaults.tools in FILE must be an object."],
    [{ defaults: { tools: { block: ["Bash"] } } }, "defaults.tools in FILE has the key block, which is not one of allow and deny."],
    [{ defaults: { tools: { deny: "WebSearch" } } }, "defaults.tools.deny in FILE must be a list of strings that are not empty."],
    [{ defaults: { helpers: "sometimes" } }, 'defaults.helpers in FILE must be "off", "on" or "ask", or an object with mode, max and depth.'],
    [{ defaults: { helpers: { mode: "sometimes" } } }, 'defaults.helpers.mode in FILE must be "off", "on" or "ask".'],
    [{ defaults: { helpers: { every: 2 } } }, "defaults.helpers in FILE has the key every, which is not one of mode, max and depth."],
    [{ defaults: { helpers: { max: -1 } } }, `defaults.helpers.max in FILE ${count}`],
    [{ defaults: { helpers: { depth: 1.5 } } }, `defaults.helpers.depth in FILE ${count}`],
  ];
  for (const [config, message] of cases) {
    const paths = homeWith(t, config);
    assert.throws(() => readConfig(paths), { message: message.replace("FILE", paths.config) }, JSON.stringify(config));
  }
});
