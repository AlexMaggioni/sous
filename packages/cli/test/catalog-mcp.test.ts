// The catalog of MCP servers that the Build pages read, as section 4 of
// docs/features/view/DESIGN.md gives it: each known project's .mcp.json, its entry in the Claude
// config and its .codex/config.toml, then the Claude config's and the Codex config.toml's own
// servers, with every secret masked.
//
// Each test makes two git projects, billing-api, where sous serve starts, and web, which a run of
// the home makes known, and points HOME, the Claude config folder and the Codex folder at folders
// of its own.

import type { McpConfig } from "@sous-run/view";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { pickAvatar } from "../src/avatar.js";
import { mcpRows, mcpView } from "../src/catalog.js";
import { ensureHome, homePaths, type HomePaths } from "../src/home.js";
import { serve } from "../src/serve.js";
import { createRun, runPaths } from "../src/store.js";
import { teamOfNames } from "../src/workflow.js";
import { git } from "./helpers/world.js";

const MASK = "••••";

interface Fixture {
  dir: string;
  home: HomePaths;
  /** HOME. The Codex folder is its .codex. */
  user: string;
  /** The Claude config folder, which holds the Claude config file .claude.json. */
  config: string;
  /** The project sous serve starts in. */
  billing: string;
  /** The other known project. */
  web: string;
}

const ENV = ["HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME"] as const;

/** Two git projects, a home whose one run makes web known, and the user's folders, all gone when the test ends. */
function fixture(t: { after(fn: () => void): void }): Fixture {
  const dir = mkdtempSync(join(tmpdir(), "sous-catalog-mcp-"));
  const user = join(dir, "user");
  const config = join(dir, "claude-config");
  const saved = ENV.map((name) => [name, process.env[name]] as const);
  process.env.HOME = user;
  process.env.CLAUDE_CONFIG_DIR = config;
  process.env.CODEX_HOME = join(user, ".codex");
  t.after(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const billing = join(dir, "billing-api");
  const web = join(dir, "web");
  for (const folder of [user, config, billing, web]) mkdirSync(folder, { recursive: true });
  git(billing, "init", "--quiet");
  git(web, "init", "--quiet");
  const home = ensureHome(homePaths(join(dir, "sous")));
  const { team } = teamOfNames(["builder"]);
  assert.ok(team);
  createRun(runPaths(home, "r-web"), {
    id: "r-web",
    status: "done",
    createdAt: "2026-11-01T10:00:00.000Z",
    endedAt: "2026-11-01T10:30:00.000Z",
    result: "Done.",
    projectDir: web,
    folder: web,
    place: "folder",
    inputs: {},
    brief: "Write the release notes.",
    team,
    agents: { builder: { program: "claude" } },
  });
  return { dir, home, user, config, billing, web };
}

/** Writes a file, with its folders. */
function put(file: string, text: string): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/** The Claude config file, as the Claude config folder holds it. */
const claudeConfig = (f: Fixture) => join(f.config, ".claude.json");
/** The Codex config.toml of the user. */
const codexConfig = (f: Fixture) => join(f.user, ".codex", "config.toml");

const billingOf = (f: Fixture) => ({ name: "billing-api", dir: f.billing });
const webOf = (f: Fixture) => ({ name: "web", dir: f.web });

/** A value as the page gets it, through JSON. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Each config's place: its program, scope, project and file. */
const placeOf = (config: McpConfig) => ({ program: config.program, scope: config.scope, project: config.project, file: config.file });

test("the five sources come in the order a program reads them: Claude's local, project and user, then Codex's project and user", (t) => {
  const f = fixture(t);
  const one = (command: string) => ({ command, args: [] });
  put(claudeConfig(f), JSON.stringify({ projects: { [f.billing]: { mcpServers: { shared: one("from-local") } } }, mcpServers: { shared: one("from-user") } }));
  put(join(f.billing, ".mcp.json"), JSON.stringify({ mcpServers: { shared: one("from-project") } }));
  put(join(f.billing, ".codex", "config.toml"), '[mcp_servers.shared]\ncommand = "from-codex-project"\n');
  put(codexConfig(f), '[mcp_servers.shared]\ncommand = "from-codex-user"\n');
  put(join(f.web, ".mcp.json"), JSON.stringify({ mcpServers: { notes: one("from-web") } }));

  const view = mcpView(f.home, f.billing, "shared");
  assert.ok(view);
  assert.deepEqual(plain(view.configs.map(placeOf)), plain([
    { program: "claude", scope: "local", project: billingOf(f), file: claudeConfig(f) },
    { program: "claude", scope: "project", project: billingOf(f), file: join(f.billing, ".mcp.json") },
    { program: "claude", scope: "user", project: undefined, file: claudeConfig(f) },
    { program: "codex", scope: "project", project: billingOf(f), file: join(f.billing, ".codex", "config.toml") },
    { program: "codex", scope: "user", project: undefined, file: codexConfig(f) },
  ]));
  assert.deepEqual(view.configs.map((config) => config.address), ["from-local", "from-project", "from-user", "from-codex-project", "from-codex-user"]);

  const notes = mcpRows(f.home, f.billing).find((row) => row.name === "notes");
  assert.ok(notes, "the other known project's .mcp.json gives rows too");
  assert.deepEqual(plain(notes.configs.map(placeOf)), plain([{ program: "claude", scope: "project", project: webOf(f), file: join(f.web, ".mcp.json") }]));
});

test("a name in two files is one row with two configs, and the rows come by name", (t) => {
  const f = fixture(t);
  put(join(f.billing, ".mcp.json"), JSON.stringify({ mcpServers: { linear: { command: "npx", args: ["linear-mcp"] }, docs: { type: "http", url: "https://example.com/mcp" } } }));
  put(codexConfig(f), '[mcp_servers.linear]\ncommand = "linear-codex"\n');

  const rows = mcpRows(f.home, f.billing);
  assert.deepEqual(rows.map((row) => row.name), ["docs", "linear"]);
  const linear = rows.find((row) => row.name === "linear")!;
  assert.deepEqual(linear.configs.map((config) => [config.program, config.address]), [
    ["claude", "npx linear-mcp"],
    ["codex", "linear-codex"],
  ]);
  const view = mcpView(f.home, f.billing, "linear");
  assert.ok(view);
  assert.deepEqual(plain(view.configs), plain(linear.configs));
});

test("kind is the type key, else http for a url, else stdio, and address is the command and its args, or the url", (t) => {
  const f = fixture(t);
  put(
    join(f.billing, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        files: { command: "node", args: ["server.js", "--port", "9000"] },
        typed: { type: "stdio", command: "uvx", args: ["typed"] },
        docs: { type: "http", url: "https://example.com/mcp" },
        events: { type: "sse", url: "https://example.com/sse" },
      },
    }),
  );
  put(codexConfig(f), '[mcp_servers.search]\nurl = "https://search.example/mcp"\n');

  const shapes = Object.fromEntries(mcpRows(f.home, f.billing).map((row) => [row.name, { kind: row.configs[0]!.kind, address: row.configs[0]!.address }]));
  assert.deepEqual(shapes, {
    docs: { kind: "http", address: "https://example.com/mcp" },
    events: { kind: "sse", address: "https://example.com/sse" },
    files: { kind: "stdio", address: "node server.js --port 9000" },
    search: { kind: "http", address: "https://search.example/mcp" },
    typed: { kind: "stdio", address: "uvx typed" },
  });
});

test("masking: a ${VAR} shows as written, a long secret shows its last 4, a short value hides, and a url's user, password and query and the value after --token hide", (t) => {
  const f = fixture(t);
  const long = "plainsecretvalue-0000-1111";
  const bearer = "Bearer ghp_abcdefghijklmnopqrstuvwxyz0123456789";
  const token = "sk-live-abcdefghijklmnopqrstuvwxyz123456";
  put(
    join(f.billing, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        linear: {
          command: "npx",
          args: ["-y", "linear-mcp", "--token", token, "--api-key=${LINEAR_KEY}", "--token", "${LINEAR_API_KEY}"],
          env: { LINEAR_API_KEY: "${LINEAR_API_KEY}", AUTH: "Bearer ${TOKEN}", API_TOKEN: long, TEAM: "core" },
        },
        docs: {
          type: "http",
          url: "https://reader:hunter2@example.com/mcp?key=supersecretquery123&team=${TEAM_ID}&empty=",
          headers: { Authorization: bearer, "X-Trace": "${TRACE_TOKEN}" },
        },
      },
    }),
  );

  const linear = mcpView(f.home, f.billing, "linear")!.configs[0]!;
  assert.equal(linear.address, ["npx", "-y", "linear-mcp", "--token", MASK, "--api-key=${LINEAR_KEY}", "--token", "${LINEAR_API_KEY}"].join(" "));
  assert.deepEqual(linear.env, { LINEAR_API_KEY: "${LINEAR_API_KEY}", AUTH: "Bearer ${TOKEN}", API_TOKEN: MASK + long.slice(-4), TEAM: MASK });
  assert.deepEqual(linear.headers, {});

  const docs = mcpView(f.home, f.billing, "docs")!.configs[0]!;
  assert.equal(docs.address, `https://${MASK}@example.com/mcp?key=${MASK}&team=\${TEAM_ID}&empty=`);
  assert.deepEqual(docs.headers, { Authorization: MASK + bearer.slice(-4), "X-Trace": "${TRACE_TOKEN}" });
  assert.deepEqual(docs.env, {});

  const shown = JSON.stringify([mcpRows(f.home, f.billing), mcpView(f.home, f.billing, "linear"), mcpView(f.home, f.billing, "docs")]);
  for (const secret of [long, token, "ghp_abcdefghijklmnopqrstuvwxyz0123456789", "hunter2", "reader", "supersecretquery123"]) assert.ok(!shown.includes(secret), `the catalog holds ${secret}`);
});

test("a value exactly 16 characters long shows its last 4, and one of 15 hides whole", (t) => {
  const f = fixture(t);
  const sixteen = "abcdefghijkl3456";
  const fifteen = "abcdefghijk2345";
  assert.equal(sixteen.length, 16);
  assert.equal(fifteen.length, 15);
  put(join(f.billing, ".mcp.json"), JSON.stringify({ mcpServers: { edge: { command: "edge", env: { SIXTEEN: sixteen, FIFTEEN: fifteen } } } }));
  assert.deepEqual(mcpView(f.home, f.billing, "edge")!.configs[0]!.env, { SIXTEEN: MASK + sixteen.slice(-4), FIFTEEN: MASK });
});

test("usedBy: the agents whose mcpServers line names the server, a Claude file's front matter and a Codex file's mcp_servers", (t) => {
  const f = fixture(t);
  put(join(f.billing, ".mcp.json"), JSON.stringify({ mcpServers: { linear: { command: "npx", args: ["linear-mcp"] }, docs: { type: "http", url: "https://example.com/mcp" } } }));
  put(join(f.billing, ".claude", "agents", "reviewer.md"), "---\ndescription: Reviews the change.\nmcpServers: [linear]\n---\nReview it.\n");
  put(join(f.web, ".claude", "agents", "writer.md"), "---\nmcpServers:\n  - docs\n---\nWrite it.\n");
  put(join(f.user, ".codex", "agents", "triager.toml"), 'developer_instructions = "Triage it."\n\n[mcp_servers.linear]\ncommand = "npx"\n');

  assert.deepEqual(plain(mcpView(f.home, f.billing, "linear")!.usedBy), plain([
    { name: "reviewer", avatar: pickAvatar("reviewer"), project: billingOf(f) },
    { name: "triager", avatar: pickAvatar("triager") },
  ]));
  assert.deepEqual(plain(mcpView(f.home, f.billing, "docs")!.usedBy), plain([{ name: "writer", avatar: pickAvatar("writer"), project: webOf(f) }]));
});

// The old engine's cases from catalog/mcp.test.ts, without rulesync, the harnesses seen, the raw
// entry and the steps.

/** A server in each file sous reads, as the old engine's test planted them. */
function planted(f: Fixture): void {
  put(
    join(f.billing, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        linear: {
          command: "npx",
          args: ["-y", "linear-mcp", "--token", "sk-live-abcdefghijklmnopqrstuvwxyz123456"],
          env: { LINEAR_API_KEY: "${LINEAR_API_KEY}", TEAM: "core", SHARED: "${OTHER_VAR}" },
        },
        docs: {
          type: "http",
          url: "https://example.com/mcp?key=supersecretquery123&team=${TEAM_ID}",
          headers: { Authorization: "Bearer ghp_abcdefghijklmnopqrstuvwxyz0123456789", "X-Trace": "${TRACE_TOKEN}" },
        },
      },
    }),
  );
  put(
    claudeConfig(f),
    JSON.stringify({
      projects: { [f.billing]: { mcpServers: { local: { command: "node", args: ["server.js"], env: { API_TOKEN: "plainsecretvalue-0000-1111" } } } } },
      mcpServers: { everywhere: { command: "uvx", args: ["everywhere"], env: { PASSWORD: "hunter2" } } },
    }),
  );
  put(join(f.billing, ".codex", "config.toml"), '[mcp_servers.search]\nurl = "https://search.example/mcp"\nhttp_headers = { "X-Api-Key" = "abcd1234efgh5678ijkl" }\n');
  put(codexConfig(f), '[mcp_servers.tickets]\ncommand = "tickets"\nargs = ["serve"]\nenv = { TICKETS_TOKEN = "tok_1234567890abcdef" }\n\n[mcp_servers.linear]\ncommand = "linear-codex"\n');
}

/** Every secret the planted files hold. No row or view may hold one whole. */
const SECRETS = [
  "sk-live-abcdefghijklmnopqrstuvwxyz123456",
  "supersecretquery123",
  "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
  "plainsecretvalue-0000-1111",
  "hunter2",
  "tok_1234567890abcdef",
  "abcd1234efgh5678ijkl",
];

const NAMES = ["docs", "everywhere", "linear", "local", "search", "tickets"];

test("the old cases: every file's servers are rows, and a file that does not parse is skipped", (t) => {
  const f = fixture(t);
  planted(f);
  assert.deepEqual(
    mcpRows(f.home, f.billing).map((row) => row.name),
    NAMES,
  );
  put(join(f.billing, ".mcp.json"), "{ not json");
  assert.deepEqual(
    mcpRows(f.home, f.billing).map((row) => row.name),
    NAMES.filter((name) => name !== "docs"),
  );
});

test("the old cases: no row or view holds a secret whole", (t) => {
  const f = fixture(t);
  planted(f);
  const views = NAMES.map((name) => mcpView(f.home, f.billing, name));
  assert.ok(views.every(Boolean));
  const shown = JSON.stringify([views, mcpRows(f.home, f.billing)]);
  for (const secret of SECRETS) assert.ok(!shown.includes(secret), `the catalog holds ${secret}`);
});

test("the old cases: a reference stays whole and a literal is masked, in env, headers, args and a url's query", (t) => {
  const f = fixture(t);
  planted(f);
  const linear = mcpView(f.home, f.billing, "linear")!;
  assert.equal(linear.configs[0]!.address, `npx -y linear-mcp --token ${MASK}`);
  assert.deepEqual(linear.configs[0]!.env, { LINEAR_API_KEY: "${LINEAR_API_KEY}", TEAM: MASK, SHARED: "${OTHER_VAR}" });
  assert.deepEqual(linear.configs[0]!.headers, {});
  assert.deepEqual(plain(linear.configs.map(placeOf)), plain([
    { program: "claude", scope: "project", project: billingOf(f), file: join(f.billing, ".mcp.json") },
    { program: "codex", scope: "user", project: undefined, file: codexConfig(f) },
  ]));

  const docs = mcpView(f.home, f.billing, "docs")!.configs[0]!;
  assert.equal(docs.address, `https://example.com/mcp?key=${MASK}&team=\${TEAM_ID}`);
  assert.deepEqual(docs.headers, { Authorization: `${MASK}6789`, "X-Trace": "${TRACE_TOKEN}" });
  assert.deepEqual(docs.env, {});

  const search = mcpView(f.home, f.billing, "search")!.configs[0]!;
  assert.deepEqual(search.headers, { "X-Api-Key": `${MASK}ijkl` });
  const tickets = mcpView(f.home, f.billing, "tickets")!.configs[0]!;
  assert.deepEqual(tickets.env, { TICKETS_TOKEN: `${MASK}cdef` });
});

test("an address keeps a host of three parts, an IP, a version and a file name, while a signed token, a long token and the secret of a command written as a list hide", (t) => {
  const f = fixture(t);
  put(
    join(f.billing, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        linear: { type: "http", url: "https://mcp.linear.app/mcp" },
        github: { type: "http", url: "https://api.githubcopilot.com/mcp/" },
        loopback: { type: "http", url: "http://127.0.0.1:8080/mcp" },
        files: { command: "node", args: ["server.index.js", "@modelcontextprotocol/server-github@1.2.3"] },
        listed: { command: ["tool", "--token", "abc123short"] },
        signed: { type: "http", url: "https://example.com/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl/mcp" },
        opaque: { command: "tool", args: ["sk9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1"] },
      },
    }),
  );
  const address = (name: string) => mcpView(f.home, f.billing, name)!.configs[0]!.address;
  assert.equal(address("linear"), "https://mcp.linear.app/mcp");
  assert.equal(address("github"), "https://api.githubcopilot.com/mcp/");
  assert.equal(address("loopback"), "http://127.0.0.1:8080/mcp");
  assert.equal(address("files"), "node server.index.js @modelcontextprotocol/server-github@1.2.3");
  assert.equal(address("listed"), `tool --token ${MASK}`);
  assert.equal(address("signed"), `https://example.com/${MASK}/mcp`);
  assert.equal(address("opaque"), `tool ${MASK}`);
});

test("the old cases: a Claude server comes from the project's entry in the Claude config and from its top level", (t) => {
  const f = fixture(t);
  planted(f);
  const local = mcpView(f.home, f.billing, "local")!;
  assert.deepEqual(local.configs[0]!.env, { API_TOKEN: `${MASK}1111` });
  assert.deepEqual(plain(local.configs.map(placeOf)), plain([{ program: "claude", scope: "local", project: billingOf(f), file: claudeConfig(f) }]));
  const everywhere = mcpView(f.home, f.billing, "everywhere")!;
  assert.deepEqual(everywhere.configs[0]!.env, { PASSWORD: MASK });
  assert.deepEqual(everywhere.configs.map((config) => config.scope), ["user"]);
});

test("the old cases: a name no file has gives no view, and each planted name gives one", (t) => {
  const f = fixture(t);
  planted(f);
  for (const name of NAMES) assert.equal(mcpView(f.home, f.billing, name)?.name, name);
  assert.equal(mcpView(f.home, f.billing, "nope"), undefined);
});

// Through sous serve --new-page.

/** What the server answered, its body read as JSON. */
interface Got {
  status: number;
  type: string | undefined;
  body: unknown;
}

function get(port: number, path: string): Promise<Got> {
  return new Promise((resolve, reject) => {
    const sent = request({ host: "127.0.0.1", port, path, headers: { host: `127.0.0.1:${port}` } }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, type: response.headers["content-type"], body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown }));
    });
    sent.on("error", reject);
    sent.end();
  });
}

test("sous serve answers GET /api/mcp and /api/mcp/<name>, and a 404 Missing for a name no file has", async (t) => {
  const f = fixture(t);
  planted(f);
  put(join(f.billing, ".claude", "agents", "reviewer.md"), "---\nmcpServers: [linear]\n---\nReview it.\n");

  const controller = new AbortController();
  let address: (port: number) => void = () => {};
  const listening = new Promise<number>((resolve) => (address = resolve));
  const lines: string[] = [];
  const io = {
    out(text: string) {
      lines.push(text);
      const port = /127\.0\.0\.1:(\d+)/.exec(text);
      if (port) address(Number(port[1]));
    },
    err(text: string) {
      lines.push(text);
    },
  };
  const done = serve(f.home, { port: 0, open: false, cwd: f.billing, newPage: true, view: join(f.dir, "view"), signal: controller.signal }, async () => ({ code: 0, out: "", err: "" }), io);
  t.after(async () => {
    controller.abort();
    const ended = await Promise.race([done, wait(5000, "still serving", { ref: false })]);
    assert.equal(ended, 0, `serve() did not end when its signal aborted.\n${lines.join("\n")}`);
  });
  const port = await listening;

  const answers: Array<[string, unknown]> = [
    ["/api/mcp", mcpRows(f.home, f.billing)],
    ["/api/mcp/linear", mcpView(f.home, f.billing, "linear")],
  ];
  for (const [path, expected] of answers) {
    const got = await get(port, path);
    assert.equal(got.status, 200, path);
    assert.match(got.type ?? "", /^application\/json/, path);
    assert.deepEqual(got.body, plain(expected), path);
  }
  assert.equal((answers[1]![1] as { usedBy: unknown[] }).usedBy.length, 1);

  const got = await get(port, "/api/mcp/nobody");
  assert.equal(got.status, 404);
  assert.match(got.type ?? "", /^application\/json/);
  assert.deepEqual(got.body, { error: "There is no MCP server nobody." });

  // mcpView reads every file, so a ?project filters nothing and the 404 names no project.
  const scoped = await get(port, `/api/mcp/nobody?project=${encodeURIComponent(f.web)}`);
  assert.equal(scoped.status, 404);
  assert.deepEqual(scoped.body, { error: "There is no MCP server nobody." });
});
