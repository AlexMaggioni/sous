// The catalog of workflows, agents and skills that the Build pages read, from each known project
// and from the user's own folders, as section 4 of docs/features/view/DESIGN.md gives them.
//
// Each test makes two git projects, billing-api, where sous serve starts, and web, which a run of
// the home makes known, and points HOME, the Claude config folder and the Codex folder at folders
// of its own, so no other test file's agents show up in the lists.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { pickAvatar } from "../src/avatar.js";
import { agentRows, agentView, skillRows, skillView, workflowRows, workflowView } from "../src/catalog.js";
import { ensureHome, homePaths, type HomePaths } from "../src/home.js";
import { redactKnownCredentials } from "../src/redact.js";
import { serve } from "../src/serve.js";
import { createRun, runPaths, type RunRecord } from "../src/store.js";
import { parseWorkflow, teamOfNames } from "../src/workflow.js";
import { git } from "./helpers/world.js";

interface Fixture {
  dir: string;
  home: HomePaths;
  /** HOME, with ~/.claude/agents, ~/.codex/agents and ~/.agents/skills. */
  user: string;
  /** The Claude config folder, with its own agents and skills. */
  config: string;
  /** The project sous serve starts in. */
  billing: string;
  /** The other known project. */
  web: string;
}

const ENV = ["HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME"] as const;

/** Two git projects, a home whose one run makes web known, and the user's folders, all gone when the test ends. */
function fixture(t: { after(fn: () => void): void }): Fixture {
  const dir = mkdtempSync(join(tmpdir(), "sous-catalog-"));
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
  makeRun(home, "r-web", { projectDir: web, createdAt: "2026-11-01T10:00:00.000Z" });
  return { dir, home, user, config, billing, web };
}

/** Writes a file, with its folders. */
function put(file: string, text: string): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/** A finished run's record, of a workflow file when `more` names one. */
function makeRun(home: HomePaths, id: string, more: Partial<RunRecord> & { projectDir: string }): void {
  const { team } = teamOfNames(["builder"]);
  assert.ok(team);
  createRun(runPaths(home, id), {
    id,
    status: "done",
    createdAt: "2026-12-05T10:00:00.000Z",
    endedAt: "2026-12-05T10:30:00.000Z",
    result: "Done.",
    folder: more.projectDir,
    place: "folder",
    inputs: {},
    brief: "Add a CSV export to the invoices page.",
    team,
    agents: { builder: { program: "claude" } },
    ...more,
  });
}

/** A workflow whose members hand on in order, the last to done. */
function flow(members: string[], options: { name?: string; description?: string; place?: string; brief?: string } = {}): string {
  const lines = ["---"];
  if (options.name) lines.push(`name: ${options.name}`);
  if (options.description) lines.push(`description: ${options.description}`);
  if (options.place) lines.push(`place: ${options.place}`);
  lines.push(`start: ${members[0]}`, "team:");
  members.forEach((member, index) => lines.push(`  ${member}:`, `    to: [${members[index + 1] ?? "done"}]`));
  lines.push("---", options.brief ?? "Do the work.", "");
  return lines.join("\n");
}

/** A Claude agent file's text: its front matter lines and its body. */
const claude = (front: string[], body = "You do the work.") => ["---", ...front, "---", body, ""].join("\n");

/** A skill's SKILL.md: its front matter lines and its body. */
const skill = (front: string[], body = "Use it well.") => (front.length ? ["---", ...front, "---", body, ""].join("\n") : `${body}\n`);

/** A value as the page gets it, through JSON. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const projectOf = (f: Fixture, dir: string) => (dir === f.billing ? { name: "billing-api", dir } : { name: "web", dir });

test("each workflow folder gives rows: each known project's .sous/workflows and the home's workflows", (t) => {
  const f = fixture(t);
  const ticket = put(join(f.billing, ".sous", "workflows", "implement-ticket.md"), flow(["implementer"], { description: "Implement one ticket." }));
  const notes = put(join(f.web, ".sous", "workflows", "release-notes.md"), flow(["writer"], { description: "Write the release notes." }));
  const triage = put(join(f.home.workflows, "triage.md"), flow(["triager"]));

  const rows = workflowRows(f.home, f.billing);
  const seen = rows.map((row) => plain({ name: row.name, file: row.file, project: row.project, description: row.description }));
  const expected = [
    { name: "implement-ticket", file: ticket, project: projectOf(f, f.billing), description: "Implement one ticket." },
    { name: "release-notes", file: notes, project: projectOf(f, f.web), description: "Write the release notes." },
    { name: "triage", file: triage },
  ];
  assert.deepEqual(
    seen.sort((a, b) => a.name.localeCompare(b.name)),
    expected,
  );
});

test("each agent folder gives rows: the project's .claude and .codex agents, the config folder's, ~/.claude's and ~/.codex's", (t) => {
  const f = fixture(t);
  const implementer = put(join(f.billing, ".claude", "agents", "implementer.md"), claude(["description: Implements one ticket."]));
  const writer = put(join(f.web, ".codex", "agents", "writer.toml"), 'developer_instructions = "You write."\n');
  const reviewer = put(join(f.config, "agents", "reviewer.md"), claude([]));
  const verifier = put(join(f.user, ".claude", "agents", "verifier.md"), claude([]));
  const fixer = put(join(f.user, ".codex", "agents", "fixer.toml"), 'developer_instructions = "You fix."\n');

  const rows = agentRows(f.home, f.billing).map((row) => plain({ name: row.name, program: row.program, file: row.file, project: row.project }));
  assert.deepEqual(
    rows.sort((a, b) => a.name.localeCompare(b.name)),
    [
      { name: "fixer", program: "codex", file: fixer },
      { name: "implementer", program: "claude", file: implementer, project: projectOf(f, f.billing) },
      { name: "reviewer", program: "claude", file: reviewer },
      { name: "verifier", program: "claude", file: verifier },
      { name: "writer", program: "codex", file: writer, project: projectOf(f, f.web) },
    ],
  );
});

test("each skill folder gives rows: the project's .claude/skills and .agents/skills, and each program's own skills folder", (t) => {
  const f = fixture(t);
  const csv = put(join(f.billing, ".claude", "skills", "csv-export", "SKILL.md"), skill(["description: Export CSV."]));
  const notes = put(join(f.web, ".agents", "skills", "release-notes", "SKILL.md"), skill([]));
  const linear = put(join(f.config, "skills", "linear", "SKILL.md"), skill([]));
  const github = put(join(f.user, ".agents", "skills", "github", "SKILL.md"), skill([]));

  const rows = skillRows(f.home, f.billing).map((row) => plain({ name: row.name, program: row.program, file: row.file, project: row.project, description: row.description }));
  assert.deepEqual(
    rows.sort((a, b) => a.name.localeCompare(b.name)),
    [
      { name: "csv-export", program: "claude", file: csv, project: projectOf(f, f.billing), description: "Export CSV." },
      { name: "github", program: "codex", file: github },
      { name: "linear", program: "claude", file: linear },
      { name: "release-notes", program: "codex", file: notes, project: projectOf(f, f.web) },
    ],
  );
});

test("an agent or workflow entry that is a folder is skipped, and the other rows and every view still answer", (t) => {
  const f = fixture(t);
  put(join(f.billing, ".claude", "agents", "implementer.md"), claude([]));
  mkdirSync(join(f.billing, ".claude", "agents", "ghost.md"), { recursive: true });
  mkdirSync(join(f.billing, ".codex", "agents", "shade.toml"), { recursive: true });
  put(join(f.billing, ".sous", "workflows", "implement-ticket.md"), flow(["implementer"]));
  mkdirSync(join(f.billing, ".sous", "workflows", "ghost.md"), { recursive: true });

  assert.deepEqual(agentRows(f.home, f.billing).map((row) => row.name), ["implementer"]);
  assert.deepEqual(workflowRows(f.home, f.billing).map((row) => row.name), ["implement-ticket"]);
  assert.ok(agentView(f.home, f.billing, "implementer"));
  assert.equal(agentView(f.home, f.billing, "ghost"), undefined);
  assert.ok(workflowView(f.home, f.billing, "implement-ticket"));
});

test("the first file of a name in a place wins, so .claude beats .codex and the config folder beats ~/.claude", (t) => {
  const f = fixture(t);
  const claudeReviewer = put(join(f.billing, ".claude", "agents", "reviewer.md"), claude([]));
  put(join(f.billing, ".codex", "agents", "reviewer.toml"), 'developer_instructions = "You review."\n');
  const configHelper = put(join(f.config, "agents", "helper.md"), claude([]));
  put(join(f.user, ".claude", "agents", "helper.md"), claude([]));
  put(join(f.user, ".codex", "agents", "helper.toml"), 'developer_instructions = "You help."\n');
  const claudeSkill = put(join(f.billing, ".claude", "skills", "csv", "SKILL.md"), skill([]));
  put(join(f.billing, ".agents", "skills", "csv", "SKILL.md"), skill([]));
  const first = put(join(f.billing, ".sous", "workflows", "a-deploy.md"), flow(["implementer"], { name: "deploy" }));
  put(join(f.billing, ".sous", "workflows", "b-deploy.md"), flow(["implementer"], { name: "deploy" }));

  const agents = agentRows(f.home, f.billing);
  assert.deepEqual(
    agents.filter((row) => row.name === "reviewer").map((row) => [row.program, row.file]),
    [["claude", claudeReviewer]],
  );
  assert.deepEqual(
    agents.filter((row) => row.name === "helper").map((row) => [row.program, row.file]),
    [["claude", configHelper]],
  );
  assert.deepEqual(
    skillRows(f.home, f.billing)
      .filter((row) => row.name === "csv")
      .map((row) => [row.program, row.file]),
    [["claude", claudeSkill]],
  );
  assert.deepEqual(
    workflowRows(f.home, f.billing)
      .filter((row) => row.name === "deploy")
      .map((row) => row.file),
    [first],
  );
});

test("a config folder that is ~/.claude gives each user agent once", (t) => {
  const f = fixture(t);
  process.env.CLAUDE_CONFIG_DIR = join(f.user, ".claude");
  const reviewer = put(join(f.user, ".claude", "agents", "reviewer.md"), claude([]));

  assert.deepEqual(
    agentRows(f.home, f.billing).map((row) => [row.name, row.file]),
    [["reviewer", reviewer]],
  );
});

test("?project picks a row, and without it the serve folder's file wins, then the user's, then another project's", (t) => {
  const f = fixture(t);
  const agents = {
    billing: put(join(f.billing, ".claude", "agents", "reviewer.md"), claude([])),
    web: put(join(f.web, ".claude", "agents", "reviewer.md"), claude([])),
    user: put(join(f.config, "agents", "reviewer.md"), claude([])),
    webVerifier: put(join(f.web, ".claude", "agents", "verifier.md"), claude([])),
    userVerifier: put(join(f.user, ".claude", "agents", "verifier.md"), claude([])),
    writer: put(join(f.web, ".codex", "agents", "writer.toml"), 'developer_instructions = "You write."\n'),
  };
  assert.equal(agentView(f.home, f.billing, "reviewer")?.file, agents.billing);
  assert.equal(agentView(f.home, f.billing, "reviewer", f.web)?.file, agents.web);
  assert.equal(agentView(f.home, f.billing, "reviewer", f.billing)?.file, agents.billing);
  assert.equal(agentView(f.home, f.billing, "verifier")?.file, agents.userVerifier);
  assert.equal(agentView(f.home, f.billing, "verifier", f.web)?.file, agents.webVerifier);
  assert.equal(agentView(f.home, f.billing, "writer")?.file, agents.writer);
  assert.equal(agentView(f.home, f.billing, "nobody"), undefined);

  const workflows = {
    billing: put(join(f.billing, ".sous", "workflows", "deploy.md"), flow(["reviewer"])),
    web: put(join(f.web, ".sous", "workflows", "deploy.md"), flow(["reviewer"])),
    user: put(join(f.home.workflows, "deploy.md"), flow(["reviewer"])),
    webShip: put(join(f.web, ".sous", "workflows", "ship.md"), flow(["reviewer"])),
    userShip: put(join(f.home.workflows, "ship.md"), flow(["reviewer"])),
  };
  assert.equal(workflowView(f.home, f.billing, "deploy")?.file, workflows.billing);
  assert.equal(workflowView(f.home, f.billing, "deploy", f.web)?.file, workflows.web);
  assert.equal(workflowView(f.home, f.billing, "ship")?.file, workflows.userShip);
  assert.equal(workflowView(f.home, f.billing, "ship", f.web)?.file, workflows.webShip);
  assert.equal(workflowView(f.home, f.billing, "nobody"), undefined);

  const skills = {
    web: put(join(f.web, ".claude", "skills", "notes", "SKILL.md"), skill([])),
    user: put(join(f.config, "skills", "notes", "SKILL.md"), skill([])),
    webOnly: put(join(f.web, ".agents", "skills", "changelog", "SKILL.md"), skill([])),
  };
  assert.equal(skillView(f.home, f.billing, "notes")?.file, skills.user);
  assert.equal(skillView(f.home, f.billing, "notes", f.web)?.file, skills.web);
  assert.equal(skillView(f.home, f.billing, "changelog")?.file, skills.webOnly);
  assert.equal(skillView(f.home, f.billing, "nobody"), undefined);
});

test("?project=~ picks the user's row, and none when only a project has the name", (t) => {
  const f = fixture(t);
  const agents = {
    billing: put(join(f.billing, ".claude", "agents", "reviewer.md"), claude([])),
    user: put(join(f.user, ".claude", "agents", "reviewer.md"), claude([])),
  };
  put(join(f.billing, ".claude", "agents", "builder.md"), claude([]));
  assert.equal(agentView(f.home, f.billing, "reviewer")?.file, agents.billing);
  assert.equal(agentView(f.home, f.billing, "reviewer", "~")?.file, agents.user);
  assert.equal(agentView(f.home, f.billing, "builder", "~"), undefined);

  const workflows = {
    billing: put(join(f.billing, ".sous", "workflows", "deploy.md"), flow(["reviewer"])),
    user: put(join(f.home.workflows, "deploy.md"), flow(["reviewer"])),
  };
  put(join(f.web, ".sous", "workflows", "ship.md"), flow(["reviewer"]));
  assert.equal(workflowView(f.home, f.billing, "deploy")?.file, workflows.billing);
  assert.equal(workflowView(f.home, f.billing, "deploy", "~")?.file, workflows.user);
  assert.equal(workflowView(f.home, f.billing, "ship", "~"), undefined);

  const skills = {
    billing: put(join(f.billing, ".claude", "skills", "notes", "SKILL.md"), skill([])),
    user: put(join(f.config, "skills", "notes", "SKILL.md"), skill([])),
  };
  put(join(f.billing, ".agents", "skills", "changelog", "SKILL.md"), skill([]));
  assert.equal(skillView(f.home, f.billing, "notes")?.file, skills.billing);
  assert.equal(skillView(f.home, f.billing, "notes", "~")?.file, skills.user);
  assert.equal(skillView(f.home, f.billing, "changelog", "~"), undefined);
});

test("a workflow with a problem has the parser's problems and no team", (t) => {
  const f = fixture(t);
  const source = ["---", "team:", "  implementer:", "    to: [nobody]", "---", "Do it.", ""].join("\n");
  const file = put(join(f.billing, ".sous", "workflows", "broken.md"), source);
  put(join(f.billing, ".claude", "agents", "implementer.md"), claude([]));

  const row = workflowRows(f.home, f.billing).find((one) => one.name === "broken");
  assert.ok(row);
  const { problems } = parseWorkflow(source, file);
  assert.ok(problems.length > 0);
  assert.deepEqual(row.problems, problems);
  assert.deepEqual(row.members, []);
  const view = workflowView(f.home, f.billing, "broken");
  assert.ok(view);
  assert.deepEqual(view.problems, problems);
  assert.deepEqual(view.members, []);
  assert.equal(view.team, undefined);
  assert.equal(view.source, source);
});

test("a bad avatar line, an agent file that does not parse and a member with no agent file are warnings, and the team stays", (t) => {
  const f = fixture(t);
  const implementer = put(join(f.billing, ".claude", "agents", "implementer.md"), claude(["avatar: { shape: hex, color: pink }"]));
  put(join(f.billing, ".codex", "agents", "broken.toml"), "model = \n");
  put(join(f.billing, ".sous", "workflows", "implement-ticket.md"), flow(["implementer", "broken", "triager"]));

  const row = workflowRows(f.home, f.billing).find((one) => one.name === "implement-ticket");
  assert.ok(row);
  assert.deepEqual(row.problems, []);
  assert.equal(row.warnings.length, 3, row.warnings.join("\n"));
  assert.ok(row.warnings.includes(`${implementer}: avatar color "pink" is not one of sage, lavender, teal, rose, olive, sand, slate, stone.`), row.warnings.join("\n"));
  assert.ok(
    row.warnings.some((warning) => warning.includes("broken.toml")),
    row.warnings.join("\n"),
  );
  assert.ok(
    row.warnings.some((warning) => /\btriager\b/.test(warning) && /no agent file/i.test(warning)),
    row.warnings.join("\n"),
  );
  assert.deepEqual(plain(row.members), [
    { member: "implementer", agent: "implementer", avatar: { shape: "hex", color: pickAvatar("implementer").color, picked: { shape: false, color: true } } },
    { member: "broken", agent: "broken", avatar: pickAvatar("broken") },
    { member: "triager", agent: "triager", avatar: pickAvatar("triager") },
  ]);
  const view = workflowView(f.home, f.billing, "implement-ticket");
  assert.ok(view?.team);
  assert.deepEqual(view.team.members, ["implementer", "broken", "triager"]);
  assert.deepEqual(
    view.members.map((member) => [member.member, member.agentFile]),
    [
      ["implementer", true],
      ["broken", true],
      ["triager", false],
    ],
  );
});

test("lastRun and the last five runs of a workflow come from the runs of its file", (t) => {
  const f = fixture(t);
  const file = put(join(f.billing, ".sous", "workflows", "implement-ticket.md"), flow(["implementer"]));
  const other = put(join(f.billing, ".sous", "workflows", "triage.md"), flow(["triager"]));
  for (let day = 1; day <= 7; day++) {
    makeRun(f.home, `r-${day}`, { projectDir: f.billing, createdAt: `2026-12-0${day}T10:00:00.000Z`, workflow: { name: "implement-ticket", file } });
  }
  makeRun(f.home, "r-other", { projectDir: f.billing, createdAt: "2026-12-08T10:00:00.000Z", status: "failed", reason: "It broke.", workflow: { name: "triage", file: other } });
  put(join(f.billing, ".sous", "workflows", "unused.md"), flow(["implementer"]));

  const rows = workflowRows(f.home, f.billing);
  const ticket = rows.find((row) => row.name === "implement-ticket");
  assert.deepEqual(plain(ticket?.lastRun), { id: "r-7", status: "done", at: "2026-12-07T10:00:00.000Z" });
  assert.deepEqual(plain(rows.find((row) => row.name === "triage")?.lastRun), { id: "r-other", status: "failed", at: "2026-12-08T10:00:00.000Z" });
  const unused = rows.find((row) => row.name === "unused");
  assert.ok(unused);
  assert.equal(unused.lastRun, undefined);

  const view = workflowView(f.home, f.billing, "implement-ticket");
  assert.deepEqual(
    view?.runs.map((run) => [run.id, run.status, run.title]),
    ["r-7", "r-6", "r-5", "r-4", "r-3"].map((id) => [id, "done", "implement-ticket"]),
  );
  assert.deepEqual(workflowView(f.home, f.billing, "unused")?.runs, []);
});

test("a token in an agent's instructions, a workflow's source or a skill's body comes back redacted", (t) => {
  const f = fixture(t);
  const token = "ghp_abcdefghijklmnop123456";
  put(join(f.billing, ".claude", "agents", "implementer.md"), claude([], `Push with the token ${token}.`));
  const source = flow(["implementer"], { brief: `Push with GITHUB_TOKEN=${token} to the remote.` });
  put(join(f.billing, ".sous", "workflows", "push.md"), source);
  put(join(f.billing, ".claude", "skills", "linear", "SKILL.md"), skill(["name: linear"], "Call it with api_key=supersecretvalue."));

  assert.equal(agentView(f.home, f.billing, "implementer")?.instructions, "Push with the token [REDACTED].");
  const view = workflowView(f.home, f.billing, "push");
  assert.ok(view);
  assert.equal(view.source, redactKnownCredentials(source));
  assert.ok(!view.source.includes(token), view.source);
  assert.equal(skillView(f.home, f.billing, "linear")?.body, "Call it with api_key=[REDACTED]");
});

test("a skill's name comes from its front matter, else from its folder, and its view has its body", (t) => {
  const f = fixture(t);
  const named = put(join(f.billing, ".claude", "skills", "csv-folder", "SKILL.md"), skill(["name: csv-export", "description: Export CSV."], "Write the rows as CSV."));
  const bare = put(join(f.billing, ".claude", "skills", "plain", "SKILL.md"), skill([], "Keep it plain."));

  const rows = skillRows(f.home, f.billing);
  assert.deepEqual(
    rows.map((row) => [row.name, row.file]).sort(),
    [
      ["csv-export", named],
      ["plain", bare],
    ],
  );
  const view = skillView(f.home, f.billing, "csv-export");
  assert.equal(view?.body, "Write the rows as CSV.");
  assert.equal(view?.description, "Export CSV.");
  assert.equal(skillView(f.home, f.billing, "plain")?.body, "Keep it plain.");
  assert.equal(skillView(f.home, f.billing, "csv-folder"), undefined);
});

test("usedBy: an agent lists the workflows whose members use it, and a skill the agents whose skills line names it", (t) => {
  const f = fixture(t);
  put(join(f.billing, ".claude", "agents", "implementer.md"), claude(["skills: [csv-export, linear]"]));
  put(join(f.billing, ".claude", "agents", "verifier.md"), claude([]));
  put(join(f.config, "agents", "reviewer.md"), claude([]));
  put(join(f.user, ".claude", "agents", "verifier.md"), claude([]));
  put(join(f.web, ".codex", "agents", "writer.toml"), 'developer_instructions = "You write."\nskills = ["linear"]\navatar = { shape = "drop", color = "stone" }\n');
  put(join(f.billing, ".sous", "workflows", "implement-ticket.md"), flow(["implementer", "reviewer", "verifier"], { description: "Implement one ticket." }));
  put(join(f.web, ".sous", "workflows", "release-notes.md"), flow(["writer", "reviewer", "verifier"], { description: "Write the release notes." }));
  put(join(f.home.workflows, "triage.md"), flow(["reviewer"], { description: "Triage the inbox." }));
  put(join(f.billing, ".claude", "skills", "csv-export", "SKILL.md"), skill([]));
  put(join(f.config, "skills", "linear", "SKILL.md"), skill([]));
  put(join(f.config, "skills", "unused", "SKILL.md"), skill([]));

  const billing = projectOf(f, f.billing);
  const web = projectOf(f, f.web);
  const ticket = { name: "implement-ticket", description: "Implement one ticket.", project: billing };
  const notes = { name: "release-notes", description: "Write the release notes.", project: web };
  const triage = { name: "triage", description: "Triage the inbox." };
  const usedBy = (name: string, project?: string) => {
    const row = agentRows(f.home, f.billing).find((one) => one.name === name && one.project?.dir === project);
    assert.ok(row, `an agent row ${name} in ${project ?? "the user's folders"}`);
    return plain(row.usedBy).sort((a, b) => a.name.localeCompare(b.name));
  };
  assert.deepEqual(usedBy("implementer", f.billing), [ticket]);
  assert.deepEqual(usedBy("reviewer"), [ticket, notes, triage]);
  assert.deepEqual(usedBy("verifier", f.billing), [ticket]);
  assert.deepEqual(usedBy("verifier"), [notes]);
  assert.deepEqual(usedBy("writer", f.web), [notes]);
  assert.deepEqual(
    plain(agentView(f.home, f.billing, "reviewer")?.usedBy)?.sort((a, b) => a.name.localeCompare(b.name)),
    [ticket, notes, triage],
  );

  const implementer = { name: "implementer", avatar: pickAvatar("implementer"), project: billing };
  const writer = { name: "writer", avatar: { shape: "drop", color: "stone", picked: { shape: false, color: false } }, project: web };
  const chips = (name: string) => plain(skillRows(f.home, f.billing).find((row) => row.name === name)?.usedBy)?.sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(chips("csv-export"), [implementer]);
  assert.deepEqual(chips("linear"), [implementer, writer]);
  assert.deepEqual(chips("unused"), []);
  assert.deepEqual(
    plain(skillView(f.home, f.billing, "linear")?.usedBy)?.sort((a, b) => a.name.localeCompare(b.name)),
    [implementer, writer],
  );
});

test("an agent's view gives its file's lines: a Claude file's front matter and a Codex file's TOML", (t) => {
  const f = fixture(t);
  const implementer = put(
    join(f.billing, ".claude", "agents", "implementer.md"),
    claude(
      [
        "description: Implements one ticket.",
        "model: opus",
        "effort: high",
        "tools: Read, Edit, Bash",
        "disallowedTools: WebFetch",
        "skills: [csv-export, linear]",
        "mcpServers: [linear, github]",
        "avatar: { shape: hex, color: teal }",
      ],
      "You implement the ticket.",
    ),
  );
  const writer = put(
    join(f.web, ".codex", "agents", "writer.toml"),
    [
      'description = "Writes the release notes."',
      'model = "gpt-5.1-codex"',
      'model_reasoning_effort = "low"',
      'developer_instructions = "You write the notes."',
      'skills = ["linear"]',
      'avatar = { shape = "drop", color = "stone" }',
      "",
      "[mcp_servers.linear]",
      'url = "https://mcp.linear.app/mcp"',
      "",
      "[mcp_servers.github]",
      'command = "gh-mcp"',
      "",
    ].join("\n"),
  );
  put(join(f.user, ".claude", "agents", "plain.md"), "You keep it plain.\n");

  assert.deepEqual(plain(agentView(f.home, f.billing, "implementer")), {
    name: "implementer",
    program: "claude",
    file: implementer,
    project: projectOf(f, f.billing),
    description: "Implements one ticket.",
    avatar: { shape: "hex", color: "teal", picked: { shape: false, color: false } },
    model: "opus",
    effort: "high",
    usedBy: [],
    tools: { allow: ["Read", "Edit", "Bash", "mcp__linear", "mcp__github"], deny: ["WebFetch"] },
    skills: ["csv-export", "linear"],
    mcpServers: ["linear", "github"],
    avatarLine: "avatar: { shape: hex, color: teal }",
    instructions: "You implement the ticket.",
    problems: [],
  });
  assert.deepEqual(plain(agentView(f.home, f.billing, "writer")), {
    name: "writer",
    program: "codex",
    file: writer,
    project: projectOf(f, f.web),
    description: "Writes the release notes.",
    avatar: { shape: "drop", color: "stone", picked: { shape: false, color: false } },
    model: "gpt-5.1-codex",
    effort: "low",
    usedBy: [],
    skills: ["linear"],
    mcpServers: ["linear", "github"],
    avatarLine: 'avatar = { shape = "drop", color = "stone" }',
    instructions: "You write the notes.",
    problems: [],
  });
  const bare = agentView(f.home, f.billing, "plain");
  assert.ok(bare);
  assert.deepEqual(bare.avatar, pickAvatar("plain"));
  assert.equal(bare.skills, undefined);
  assert.equal(bare.avatarLine, undefined);
  assert.deepEqual(bare.mcpServers, []);
  assert.equal(bare.instructions, "You keep it plain.");
});

test("an agent file that does not parse is a row with a problem, and an avatar line that is no object is a problem", (t) => {
  const f = fixture(t);
  const broken = put(join(f.billing, ".codex", "agents", "broken.toml"), "model = \n");
  const odd = put(join(f.billing, ".claude", "agents", "odd.md"), claude(["avatar: hex"]));

  const rows = agentRows(f.home, f.billing);
  assert.deepEqual(
    plain(rows.find((row) => row.name === "broken")),
    { name: "broken", program: "codex", file: broken, project: projectOf(f, f.billing), avatar: pickAvatar("broken"), usedBy: [] },
  );
  const brokenView = agentView(f.home, f.billing, "broken");
  assert.equal(brokenView?.problems.length, 1);
  assert.match(brokenView?.problems[0] ?? "", /broken\.toml is not valid TOML/);

  assert.deepEqual(rows.find((row) => row.name === "odd")?.avatar, pickAvatar("odd"));
  const oddView = agentView(f.home, f.billing, "odd");
  assert.deepEqual(oddView?.problems, [`${odd}: avatar must be { shape, color }.`]);
  assert.equal(oddView?.avatarLine, "avatar: hex");
});

test("a worktree workflow's view adds setup when its project has a setup agent, with its members, inputs and every route", (t) => {
  const f = fixture(t);
  put(join(f.billing, ".claude", "agents", "setup.md"), claude([]));
  put(join(f.billing, ".claude", "agents", "implementer.md"), claude(["model: opus", "description: Implements one ticket."]));
  put(join(f.config, "agents", "reviewer.md"), claude(["model: haiku", "effort: low"]));
  const source = [
    "---",
    "description: Implement one ticket.",
    "inputs:",
    "  ticket: { required: true, description: The ticket id }",
    "  base: { default: main }",
    "start: implementer",
    "team:",
    "  implementer:",
    "    model: sonnet",
    "    to: [reviewer]",
    "  reviewer:",
    "    fresh: true",
    "    to:",
    "      implementer: {}",
    "      person: { approval: true }",
    "      done: { run: pnpm test }",
    "---",
    "Do {{ticket}} from {{base}}.",
    "",
  ].join("\n");
  put(join(f.billing, ".sous", "workflows", "implement-ticket.md"), source);
  put(join(f.billing, ".sous", "workflows", "in-place.md"), flow(["implementer"], { place: "folder" }));
  put(join(f.web, ".sous", "workflows", "web-flow.md"), flow(["implementer"]));
  put(join(f.home.workflows, "triage.md"), flow(["reviewer"]));

  const view = workflowView(f.home, f.billing, "implement-ticket");
  assert.ok(view);
  assert.deepEqual(plain(view.members), [
    { member: "setup", agent: "setup", avatar: pickAvatar("setup"), agentFile: true, fresh: false, setup: true, to: ["implementer"] },
    { member: "implementer", agent: "implementer", avatar: pickAvatar("implementer"), agentFile: true, description: "Implements one ticket.", model: "sonnet", fresh: false, setup: false, to: ["reviewer"] },
    { member: "reviewer", agent: "reviewer", avatar: pickAvatar("reviewer"), agentFile: true, model: "haiku", effort: "low", fresh: true, setup: false, to: ["implementer", "person", "done"] },
  ]);
  assert.deepEqual(plain(view.inputs), [
    { name: "ticket", required: true, description: "The ticket id" },
    { name: "base", required: false, default: "main" },
  ]);
  assert.equal(view.place, "worktree");
  assert.deepEqual(view.copy, []);
  assert.equal(view.brief, "Do {{ticket}} from {{base}}.");
  assert.equal(view.description, "Implement one ticket.");
  const route = { approval: false, next: false, taken: 0, failed: 0, last: false, failLast: false };
  assert.deepEqual(plain(view.team), {
    start: "implementer",
    members: ["setup", "implementer", "reviewer"],
    routes: [
      { ...route, from: "setup", to: "implementer", next: true },
      { ...route, from: "implementer", to: "reviewer", next: true },
      { ...route, from: "reviewer", to: "implementer" },
      { ...route, from: "reviewer", to: "person", approval: true },
      { ...route, from: "reviewer", to: "done", run: "pnpm test" },
    ],
    asked: ["reviewer"],
  });
  assert.deepEqual(
    workflowView(f.home, f.billing, "in-place")?.members.map((member) => member.member),
    ["implementer"],
  );
  assert.deepEqual(
    workflowView(f.home, f.billing, "web-flow")?.members.map((member) => member.member),
    ["implementer"],
  );
  assert.deepEqual(
    workflowView(f.home, f.billing, "triage")?.members.map((member) => member.member),
    ["setup", "reviewer"],
  );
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

test("sous serve answers one GET per catalog route, and a 404 Missing for a name it does not have", async (t) => {
  const f = fixture(t);
  put(join(f.billing, ".claude", "agents", "implementer.md"), claude(["skills: [linear]"]));
  put(join(f.web, ".claude", "agents", "implementer.md"), claude([]));
  put(join(f.billing, ".sous", "workflows", "implement-ticket.md"), flow(["implementer"]));
  put(join(f.web, ".sous", "workflows", "implement-ticket.md"), flow(["implementer"], { description: "The web one." }));
  put(join(f.config, "skills", "linear", "SKILL.md"), skill([]));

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
  const web = encodeURIComponent(f.web);

  const answers: Array<[string, unknown]> = [
    ["/api/workflows", workflowRows(f.home, f.billing)],
    [`/api/workflows/implement-ticket?project=${web}`, workflowView(f.home, f.billing, "implement-ticket", f.web)],
    ["/api/agents", agentRows(f.home, f.billing)],
    [`/api/agents/implementer?project=${web}`, agentView(f.home, f.billing, "implementer", f.web)],
    ["/api/skills", skillRows(f.home, f.billing)],
    ["/api/skills/linear", skillView(f.home, f.billing, "linear")],
  ];
  for (const [path, expected] of answers) {
    const got = await get(port, path);
    assert.equal(got.status, 200, path);
    assert.match(got.type ?? "", /^application\/json/, path);
    assert.deepEqual(got.body, plain(expected), path);
  }
  assert.equal((answers[1]![1] as { description?: string }).description, "The web one.");
  assert.equal((answers[3]![1] as { file: string }).file, join(f.web, ".claude", "agents", "implementer.md"));

  for (const path of ["/api/workflows/nobody", "/api/agents/nobody", "/api/skills/nobody", `/api/agents/implementer?project=${encodeURIComponent(join(f.dir, "elsewhere"))}`]) {
    const got = await get(port, path);
    assert.equal(got.status, 404, path);
    assert.match(got.type ?? "", /^application\/json/, path);
    const body = got.body as { error?: unknown };
    assert.equal(typeof body.error, "string", path);
    assert.deepEqual(Object.keys(body), ["error"], path);
  }
});

test("sous serve answers ?project=~ with the user's row, and a 404 Missing for a name only a project has", async (t) => {
  const f = fixture(t);
  put(join(f.billing, ".claude", "agents", "reviewer.md"), claude([]));
  const user = put(join(f.user, ".claude", "agents", "reviewer.md"), claude([]));
  put(join(f.billing, ".sous", "workflows", "deploy.md"), flow(["reviewer"]));
  put(join(f.billing, ".claude", "skills", "notes", "SKILL.md"), skill([]));

  const controller = new AbortController();
  let address: (port: number) => void = () => {};
  const listening = new Promise<number>((resolve) => (address = resolve));
  const io = {
    out(text: string) {
      const port = /127\.0\.0\.1:(\d+)/.exec(text);
      if (port) address(Number(port[1]));
    },
    err() {},
  };
  const done = serve(f.home, { port: 0, open: false, cwd: f.billing, newPage: true, view: join(f.dir, "view"), signal: controller.signal }, async () => ({ code: 0, out: "", err: "" }), io);
  t.after(async () => {
    controller.abort();
    assert.equal(await Promise.race([done, wait(5000, "still serving", { ref: false })]), 0);
  });
  const port = await listening;

  const mine = await get(port, "/api/agents/reviewer?project=~");
  assert.equal(mine.status, 200);
  assert.equal((mine.body as { file: string }).file, user);
  for (const path of ["/api/agents/nobody?project=~", "/api/workflows/deploy?project=~", "/api/skills/notes?project=~"]) {
    const got = await get(port, path);
    assert.equal(got.status, 404, path);
    assert.deepEqual(Object.keys(got.body as object), ["error"], path);
  }
});
