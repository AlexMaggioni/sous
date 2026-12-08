// `sous catalog`: the harnesses ready on this machine with their models and efforts, and the
// workflows and agents `sous run` would use here, each name once with the file that wins. It reads
// the run's project in a member's shell, and the current folder's otherwise. `--json` prints the
// same lists as { harnesses, workflows, agents }.
//
// Each world points HOME, the Claude config folder and the Codex folder at folders of its own, so
// the home agents of one test stay out of the others.

import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { EFFORTS } from "../src/settings.js";
import { catalogJson, catalogWorld, harness, lineAt, ok, put } from "./helpers/catalog.js";
import { git, recordOf, runToEnd, workflowText, type World } from "./helpers/world.js";

/** What the fakes in test/fakes list as their models. */
const CLAUDE_MODELS = ["default", "sonnet", "opus", "haiku"];
const CODEX_MODELS = ["gpt-fake"];
/** The efforts each adapter takes. */
const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const CODEX_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh"];

/** Points the home's config at these program paths. */
function programs(w: World, paths: { claude: string; codex: string }): void {
  writeFileSync(join(w.home, "config.json"), JSON.stringify({ claudePath: paths.claude, codexPath: paths.codex }));
}

/** The fakes' own paths, as the world's config has them. */
const FAKES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fakes");

/** A program that prints the fake's version, and otherwise prints "no login" on stderr and exits 1, as a logged-out program can. */
function failing(w: World, program: "claude" | "codex"): string {
  const file = put(join(w.dir, "failing", program), `#!/bin/sh\ncase "$1" in --version) exec '${join(FAKES, program)}' --version;; esac\necho "no login" >&2\nexit 1\n`);
  chmodSync(file, 0o755);
  return file;
}

test("sous help lists sous catalog, and sous catalog --help prints the whole help", async (t) => {
  const { w } = catalogWorld(t);
  const help = ok(await w.sous("help"));
  assert.match(help, /^ {2}sous catalog \[--json\] +\S/m);
  assert.equal(ok(await w.sous("catalog", "--help")), help);
});

test("sous catalog lists both fakes as ready, with their versions, models and efforts", async (t) => {
  const { w } = catalogWorld(t);
  const text = ok(await w.sous("catalog"));
  const headers = text.split("\n").filter((line) => /^\S/.test(line));
  assert.deepEqual(headers, ["harnesses", "workflows", "agents"]);

  const claude = lineAt(text, /^\s+claude\s+ready\s/);
  assert.match(claude.line, new RegExp(`^ {2}claude +ready +Claude Code 2\\.1\\.330 +models: ${CLAUDE_MODELS.join(", ")}$`));
  assert.match(claude.next, new RegExp(`^ +efforts: ${CLAUDE_EFFORTS.join(", ")}$`));
  assert.equal(claude.next.indexOf("efforts:"), claude.line.indexOf("models:"), "efforts sit under models");
  const codex = lineAt(text, /^\s+codex\s+ready\s/);
  assert.match(codex.line, new RegExp(`^ {2}codex +ready +Codex 0\\.169\\.0 +models: ${CODEX_MODELS.join(", ")}$`));
  assert.match(codex.next, new RegExp(`^ +efforts: ${CODEX_EFFORTS.join(", ")}$`));

  const json = await catalogJson(w);
  assert.deepEqual(json.harnesses, [
    { name: "claude", state: "ready", version: "2.1.330", models: CLAUDE_MODELS, efforts: CLAUDE_EFFORTS },
    { name: "codex", state: "ready", version: "0.169.0", models: CODEX_MODELS, efforts: CODEX_EFFORTS },
  ]);
  assert.deepEqual({ claude: CLAUDE_EFFORTS, codex: CODEX_EFFORTS }, EFFORTS, "the catalog lists the efforts --set takes");
});

test("a missing program is not ready and shows the problem the adapter gives", async (t) => {
  const { w } = catalogWorld(t);
  const nowhere = join(w.dir, "nowhere", "codex");
  programs(w, { claude: join(FAKES, "claude"), codex: nowhere });
  const problem = `codexPath in ${join(w.home, "config.json")} is ${nowhere}, which is not a program file. Point it at Codex, or remove it.`;

  const text = ok(await w.sous("catalog"));
  const line = lineAt(text, /^\s+codex\s/).line;
  assert.match(line, /^ {2}codex +missing +codexPath in /);
  assert.ok(line.endsWith(` ${problem}`), line);
  lineAt(text, /^\s+claude\s+ready\s/);

  const json = await catalogJson(w);
  assert.deepEqual(harness(json, "codex"), { name: "codex", state: "missing", problem, models: [], efforts: CODEX_EFFORTS });
  assert.equal(harness(json, "claude").state, "ready");
});

test("a version the adapter does not support is not ready, with the adapter's problem", async (t) => {
  const { w } = catalogWorld(t);
  const json = await catalogJson(w, { env: { FAKE_VERSION: "0.1.0" } });
  const claude = harness(json, "claude");
  assert.equal(claude.state, "unsupported");
  assert.equal(claude.version, "0.1.0");
  assert.match(claude.problem ?? "", /^Claude Code 0\.1\.0 is older than /);
  assert.deepEqual(claude.models, []);
  const codex = harness(json, "codex");
  assert.equal(codex.state, "unsupported");
  assert.match(codex.problem ?? "", /^Codex 0\.1\.0 is not a version the adapter supports\./);

  const text = ok(await w.sousWith({ env: { FAKE_VERSION: "0.1.0" } }, "catalog"));
  const line = lineAt(text, /^\s+claude\s/).line;
  assert.match(line, /^ {2}claude +unsupported +Claude Code 0\.1\.0 is older than /);
  assert.ok(line.endsWith(` ${claude.problem}`), line);
});

test("a program that fails at once when asked its models shows what it said, for both harnesses", async (t) => {
  const { w } = catalogWorld(t);
  programs(w, { claude: failing(w, "claude"), codex: failing(w, "codex") });
  const json = await catalogJson(w);
  for (const name of ["claude", "codex"] as const) {
    const row = harness(json, name);
    assert.equal(row.state, "failing", JSON.stringify(row));
    assert.equal(row.problem, `${{ claude: "Claude Code", codex: "Codex" }[name]} could not list its models: no login`, "the problem is what the program said");
    assert.doesNotMatch(row.problem ?? "", /gave no list of its models in/, "the problem is not a late list's");
    assert.deepEqual(row.models, []);
  }
  const text = ok(await w.sous("catalog"));
  assert.match(lineAt(text, /^\s+claude\s/).line, /^ {2}claude +failing +Claude Code could not list its models: no login$/);
});

test("each workflow and agent shows once, with the file sous run would use, in text and in --json", async (t) => {
  const { w, user } = catalogWorld(t);
  const ticket = workflowText(
    ["description: Implement a ticket, with tests that must pass", "inputs:", "  ticket: { required: true }", "  test: { default: unit }", "start: implementer", "team:", "  implementer:", "    to: [reviewer]", "  reviewer:", "    to: [done]"],
    "Implement {{ticket}} with {{test}} tests.",
  );
  w.workflow("ticket", ticket);
  put(join(w.home, "workflows", "ticket.md"), ticket.replace("Implement a ticket", "The home's ticket"));
  const nightly = put(join(w.home, "workflows", "nightly.md"), workflowText(["team:", "  watcher:", "    to: [done]"], "Look at the night's logs."));

  w.agent("implementer", "---\nname: implementer\ndescription: Writes the change and its tests\nmodel: sonnet\n---\nWrite it.\n");
  put(join(user, ".claude", "agents", "implementer.md"), "---\nname: implementer\ndescription: The home's implementer\n---\nWrite it.\n");
  const reviewer = put(join(user, ".codex", "agents", "reviewer.toml"), 'description = "Reads a diff and names blockers"\ndeveloper_instructions = "Review it."\n');

  const json = await catalogJson(w);
  const projectTicket = join(w.projectDir, ".sous", "workflows", "ticket.md");
  assert.deepEqual(json.workflows, [
    { name: "nightly", scope: "home", file: nightly, inputs: [], members: ["watcher"] },
    {
      name: "ticket",
      scope: "project",
      file: projectTicket,
      description: "Implement a ticket, with tests that must pass",
      inputs: [
        { name: "ticket", required: true },
        { name: "test", required: false, default: "unit" },
      ],
      members: ["implementer", "reviewer"],
    },
  ]);
  assert.deepEqual(json.agents, [
    { name: "implementer", harness: "claude", model: "sonnet", scope: "project", file: join(w.projectDir, ".claude", "agents", "implementer.md"), description: "Writes the change and its tests" },
    { name: "reviewer", harness: "codex", scope: "home", file: reviewer, description: "Reads a diff and names blockers" },
  ]);

  const text = ok(await w.sous("catalog"));
  const flow = lineAt(text, /^\s+ticket\s/);
  assert.match(flow.line, /^ {2}ticket +project +inputs: ticket \(required\), test +members: implementer, reviewer$/);
  assert.equal(flow.next.trim(), "Implement a ticket, with tests that must pass");
  assert.equal(flow.next.indexOf("Implement"), flow.line.indexOf("project"), "the description sits under the scope");
  assert.match(lineAt(text, /^\s+nightly\s/).line, /^ {2}nightly +home +members: watcher$/);
  assert.match(lineAt(text, /^\s+implementer\s/).line, /^ {2}implementer +claude +sonnet +project +Writes the change and its tests$/);
  assert.match(lineAt(text, /^\s+reviewer\s/).line, /^ {2}reviewer +codex +home +Reads a diff and names blockers$/);
  for (const name of ["ticket", "nightly", "implementer", "reviewer"]) {
    assert.equal(text.split("\n").filter((line) => line.trimStart().startsWith(`${name} `)).length, 1, `${name} shows once`);
  }
  assert.doesNotMatch(text, /The home's/, "the files that lose do not show");
});

test("a home Claude agent wins over a project Codex agent of the same name, as sous run picks it", async (t) => {
  const { w, user } = catalogWorld(t);
  w.agent("critic", 'description = "The project critic"\ndeveloper_instructions = "Criticize."\nmodel = "gpt-fake"\n', "codex");
  const home = put(join(user, ".claude", "agents", "critic.md"), "---\nname: critic\ndescription: The home critic\nmodel: haiku\n---\nCriticize.\n");

  const json = await catalogJson(w);
  assert.deepEqual(json.agents, [{ name: "critic", harness: "claude", model: "haiku", scope: "home", file: home, description: "The home critic" }]);

  const { id } = await runToEnd(w, "--team", "critic", "Criticize the README.");
  assert.equal(recordOf(w, id).agents.critic?.file, home, "sous run uses the same file");
});

test("in a member's shell the catalog reads the run's project, and the current folder's otherwise", async (t) => {
  const { w } = catalogWorld(t);
  w.workflow("ticket", workflowText(["team:", "  implementer:", "    to: [done]"], "Implement it."));
  const other = join(w.dir, "other");
  mkdirSync(other);
  git(other, "init", "--quiet");
  put(join(other, ".sous", "workflows", "elsewhere.md"), workflowText(["team:", "  writer:", "    to: [done]"], "Write it."));
  const { id } = await runToEnd(w, "Say hello.");

  const member = await catalogJson(w, { cwd: other, env: { SOUS_RUN_ID: id, SOUS_MEMBER: "agent" } });
  assert.deepEqual(
    member.workflows.map((row) => [row.name, row.file]),
    [["ticket", join(w.projectDir, ".sous", "workflows", "ticket.md")]],
  );
  const person = await catalogJson(w, { cwd: other });
  assert.deepEqual(
    person.workflows.map((row) => [row.name, row.file]),
    [["elsewhere", join(other, ".sous", "workflows", "elsewhere.md")]],
  );
});
