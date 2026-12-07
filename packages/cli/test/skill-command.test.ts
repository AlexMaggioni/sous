// sous skill: install copies the package's skill folder into the skills folder of Claude Code and
// of Codex, uninstall removes it, and status says what each place holds. Each test gives sous a
// home folder of its own inside the world, so the places are <person>/.claude/skills/sous and
// <person>/.agents/skills/sous. The last tests hold the skill's own files to the code: its
// examples pass `sous check`, and `sous wait --json` gives the approval field the skill reads.

import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { VERSION } from "../src/home.js";
import { handoff, start, world, type World } from "./helpers/world.js";

/** The package's skill folder, which install copies. */
const SKILL = join(dirname(fileURLToPath(import.meta.url)), "..", "skill", "sous");

/** A person's home in the world, the two places of the sous skill there, and the env that points sous at it. */
function person(w: World) {
  const home = join(w.dir, "person");
  mkdirSync(home);
  return {
    env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude") },
    claude: join(home, ".claude", "skills", "sous"),
    codex: join(home, ".agents", "skills", "sous"),
  };
}

interface Status {
  version: string;
  places: Array<{ program: string; place: string; held: string; version: string | null; target: string | null; stale: boolean }>;
}

/** What sous skill status --json says. */
async function status(w: World, env: Record<string, string>): Promise<Status> {
  const result = await w.sousWith({ env }, "skill", "status", "--json");
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout) as Status;
}

/** A folder that ends as a sous package's skill folder does, with one file, and a link to it at `place`. */
function linkTo(w: World, name: string, place: string): string {
  const target = join(w.dir, name, "cli", "skill", "sous");
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "SKILL.md"), "An older skill.\n");
  mkdirSync(dirname(place), { recursive: true });
  symlinkSync(target, place);
  return target;
}

test("sous skill with a word other than install, uninstall or status exits 2 with the usage line", async (t) => {
  const w = world(t);
  const p = person(w);
  for (const args of [["bogus"], [], ["status", "extra"]]) {
    const result = await w.sousWith({ env: p.env }, "skill", ...args);
    assert.equal(result.code, 2, `sous skill ${args.join(" ")}: ${result.stdout}${result.stderr}`);
    assert.equal(result.stderr, "sous: sous skill takes install, uninstall or status.\n");
    assert.equal(result.stdout, "");
  }
  assert.ok(!existsSync(p.claude) && !existsSync(p.codex), "nothing was written");
});

test("sous help names sous skill install", async (t) => {
  const w = world(t);
  const help = await w.sous("help");
  assert.equal(help.code, 0, help.stderr);
  assert.match(help.stdout, /sous skill install\|uninstall\|status/);
});

test("sous skill install copies every file of the package's skill into both places, as real folders, and status says so", async (t) => {
  const w = world(t);
  const p = person(w);
  assert.deepEqual((await status(w, p.env)).places.map((one) => [one.program, one.place, one.held]), [["claude", p.claude, "none"], ["codex", p.codex, "none"]]);

  const installed = await w.sousWith({ env: p.env }, "skill", "install");
  assert.equal(installed.code, 0, installed.stderr);
  assert.equal(installed.stdout, [`The sous skill of sous ${VERSION} is installed:`, `  Claude Code: ${p.claude}`, `  Codex: ${p.codex}`, "A session that starts from now on loads it.", ""].join("\n"));

  const files = readdirSync(SKILL).sort();
  assert.ok(files.includes("SKILL.md"), files.join(", "));
  for (const place of [p.claude, p.codex]) {
    assert.ok(lstatSync(place).isDirectory(), `${place} is a folder, not a link`);
    for (const name of files) assert.equal(readFileSync(join(place, name), "utf8"), readFileSync(join(SKILL, name), "utf8"), `${place}/${name}`);
    assert.deepEqual(JSON.parse(readFileSync(join(place, ".sous.json"), "utf8")), { version: VERSION });
    assert.deepEqual(readdirSync(place).sort(), [".sous.json", ...files].sort(), "the files and the mark, and no leftover");
  }
  assert.deepEqual(readdirSync(dirname(p.claude)), ["sous"], "the folder it was built in is gone");

  const after = await status(w, p.env);
  assert.equal(after.version, VERSION);
  assert.deepEqual(after.places.map((one) => [one.held, one.version, one.stale]), [["copy", VERSION, false], ["copy", VERSION, false]]);

  const again = await w.sousWith({ env: p.env }, "skill", "install", "--json");
  assert.equal(again.code, 0, again.stderr);
  assert.deepEqual(JSON.parse(again.stdout), { version: VERSION, places: [{ program: "claude", place: p.claude, replaced: "copy" }, { program: "codex", place: p.codex, replaced: "copy" }] });
});

test("sous skill install replaces a link to a sous package's skill folder, live or broken, and leaves the folder it pointed at", async (t) => {
  const w = world(t);
  const p = person(w);
  const live = linkTo(w, "old-package", p.claude);
  mkdirSync(dirname(p.codex), { recursive: true });
  const gone = join(w.dir, "removed-checkout", "packages", "cli", "skill", "sous");
  symlinkSync(gone, p.codex);

  const before = await status(w, p.env);
  assert.deepEqual(before.places.map((one) => [one.held, one.target, one.stale]), [["link", live, false], ["link", gone, true]]);

  const installed = await w.sousWith({ env: p.env }, "skill", "install");
  assert.equal(installed.code, 0, installed.stderr);
  assert.match(installed.stdout, new RegExp(`Claude Code: .*, in place of a link to ${live.replaceAll(".", "\\.")}`));
  for (const place of [p.claude, p.codex]) {
    assert.ok(lstatSync(place).isDirectory(), `${place} is a folder now`);
    assert.equal(readFileSync(join(place, "SKILL.md"), "utf8"), readFileSync(join(SKILL, "SKILL.md"), "utf8"));
  }
  assert.equal(readFileSync(join(live, "SKILL.md"), "utf8"), "An older skill.\n", "the linked folder keeps its file");
});

test("sous skill install refuses, and writes nothing, when a place holds a folder or a link that sous did not make", async (t) => {
  const w = world(t);
  const p = person(w);
  mkdirSync(p.claude, { recursive: true });
  writeFileSync(join(p.claude, "SKILL.md"), "My own skill named sous.\n");

  const refused = await w.sousWith({ env: p.env }, "skill", "install");
  assert.equal(refused.code, 1, refused.stdout);
  assert.equal(refused.stderr, `sous: ${p.claude} holds something sous did not put there. Move it aside, then run sous skill install again.\n`);
  assert.equal(readFileSync(join(p.claude, "SKILL.md"), "utf8"), "My own skill named sous.\n");
  assert.ok(!existsSync(p.codex), "the other place was not written either");

  const elsewhere = join(w.dir, "another-skill");
  mkdirSync(elsewhere);
  mkdirSync(dirname(p.codex), { recursive: true });
  symlinkSync(elsewhere, p.codex);
  const both = await w.sousWith({ env: p.env }, "skill", "install");
  assert.equal(both.code, 1, both.stdout);
  assert.equal(both.stderr, `sous: ${p.claude} and ${p.codex} hold something sous did not put there. Move it aside, then run sous skill install again.\n`);
  assert.ok(lstatSync(p.codex).isSymbolicLink(), "the link stays");
  assert.deepEqual((await status(w, p.env)).places.map((one) => one.held), ["other", "other"]);

  const removed = await w.sousWith({ env: p.env }, "skill", "uninstall");
  assert.equal(removed.code, 0, removed.stderr);
  assert.equal(removed.stdout, `No sous skill is installed.\n${p.claude} and ${p.codex} hold something sous did not put there, and stay.\n`);
  assert.ok(existsSync(join(p.claude, "SKILL.md")) && lstatSync(p.codex).isSymbolicLink(), "uninstall leaves both");
});

test("a copy that is not the skill of this sous is stale: status, sous run and sous status say so until the next install", async (t) => {
  const w = world(t, [{ calls: [handoff("Done.", "done")], answer: "Done." }]);
  const p = person(w);
  assert.equal((await w.sousWith({ env: p.env }, "skill", "install")).code, 0);
  const quiet = await w.sousWith({ env: p.env }, "status");
  assert.equal(quiet.stderr, "", "a copy of this sous's skill gives no note");

  writeFileSync(join(p.codex, "SKILL.md"), "The skill of an older sous.\n");
  writeFileSync(join(p.codex, ".sous.json"), `${JSON.stringify({ version: "0.0.1" })}\n`);
  const note = `The sous skill at ${p.codex} is not the skill of this sous, ${VERSION}. Run sous skill install to update it.\n`;

  const shown = await w.sousWith({ env: p.env }, "skill", "status");
  assert.equal(shown.stdout, [`Claude Code: ${p.claude}, from sous ${VERSION}`, `Codex: ${p.codex}, from sous 0.0.1, and not the skill of this sous, ${VERSION}. Run sous skill install to update it.`, ""].join("\n"));
  assert.equal(shown.stderr, "", "sous skill status says it on stdout only");

  const listed = await w.sousWith({ env: p.env }, "status");
  assert.equal(listed.code, 0, listed.stderr);
  assert.equal(listed.stderr, note);
  const ran = await w.sousWith({ env: p.env }, "run", "Say done.", "--json");
  assert.equal(ran.code, 0, ran.stderr);
  assert.equal(ran.stderr, note);
  assert.equal(typeof (JSON.parse(ran.stdout) as { id: unknown }).id, "string", "stdout holds only the JSON");
  const help = await w.sousWith({ env: p.env }, "help");
  assert.equal(help.stderr, "", "only run and status say it");

  assert.equal((await w.sousWith({ env: p.env }, "skill", "install")).code, 0);
  assert.equal((await w.sousWith({ env: p.env }, "status")).stderr, "");
  assert.deepEqual((await status(w, p.env)).places.map((one) => one.stale), [false, false]);
});

test("sous skill uninstall removes a copy and a link to a sous package's skill folder, and says when there is none", async (t) => {
  const w = world(t);
  const p = person(w);
  const none = await w.sousWith({ env: p.env }, "skill", "uninstall");
  assert.equal(none.code, 0, none.stderr);
  assert.equal(none.stdout, "No sous skill is installed.\n");

  assert.equal((await w.sousWith({ env: p.env }, "skill", "install")).code, 0);
  const removed = await w.sousWith({ env: p.env }, "skill", "uninstall");
  assert.equal(removed.code, 0, removed.stderr);
  assert.equal(removed.stdout, `The sous skill is removed from ${p.claude} and ${p.codex}.\n`);
  assert.ok(!existsSync(p.claude) && !existsSync(p.codex));

  const target = linkTo(w, "old-package", p.claude);
  symlinkSync(join(w.dir, "removed-checkout", "packages", "cli", "skill", "sous"), p.codex);
  const unlinked = await w.sousWith({ env: p.env }, "skill", "uninstall", "--json");
  assert.equal(unlinked.code, 0, unlinked.stderr);
  assert.deepEqual(JSON.parse(unlinked.stdout), { removed: [p.claude, p.codex], kept: [] });
  for (const place of [p.claude, p.codex]) assert.throws(() => lstatSync(place), /ENOENT/, `the link at ${place} is gone, broken or not`);
  assert.equal(readFileSync(join(target, "SKILL.md"), "utf8"), "An older skill.\n", "the folder it pointed at stays");
});

/** The fenced md blocks of SKILL.md: its example workflows, in order. */
function examples(): string[] {
  return [...readFileSync(join(SKILL, "SKILL.md"), "utf8").matchAll(/```md\n([\s\S]*?)\n```/g)].map((block) => `${block[1]}\n`);
}

test("the skill is one file, SKILL.md, with a name and a description", () => {
  assert.deepEqual(readdirSync(SKILL), ["SKILL.md"]);
  assert.match(readFileSync(join(SKILL, "SKILL.md"), "utf8"), /^---\nname: sous\ndescription: \S.*\n---\n/);
});

test("each sous command the skill names is one that sous help lists", async (t) => {
  const w = world(t);
  const asked = await w.sous("help");
  assert.equal(asked.code, 0);
  const help = asked.stdout;
  const named = new Set([...readFileSync(join(SKILL, "SKILL.md"), "utf8").matchAll(/`sous ([a-z]+)/g)].map((found) => found[1]!));
  assert.ok(named.size > 10, [...named].join(", "));
  for (const word of [...named].filter((word) => word !== "help")) assert.match(help, new RegExp(`sous ${word}\\b`), `sous help names sous ${word}`);
});

test("the example workflows of the skill pass sous check", async (t) => {
  const w = world(t);
  const [ticket, scout, ...more] = examples();
  assert.ok(ticket && scout && more.length === 0, "SKILL.md has two example workflows");
  w.workflow("ticket", ticket);
  w.workflow("scout", scout);
  for (const args of [["ticket", "--ticket", "Fix the count"], ["scout"]]) {
    const checked = await w.sous("check", ...args);
    assert.equal(checked.code, 0, `sous check ${args.join(" ")}:\n${checked.stdout}${checked.stderr}`);
  }
});

test("sous wait --json gives the question, and approval when the member waits for one, as the skill reads them", async (t) => {
  const w = world(t, [
    { match: "^Write the notes\\.$", calls: [handoff("Draft: three fixes.", "person")], answer: "Asked." },
    { match: "^Which port\\?$", calls: [handoff("Which port should it use?", "person")], answer: "Asked." },
  ]);
  w.workflow("notes", ["---", "team:", "  writer:", "    to:", "      person: { approval: true }", "      done: {}", "---", "Write the notes.", ""].join("\n"));

  const approval = await w.sous("wait", await start(w, "notes"), "--json");
  assert.equal(approval.code, 3, approval.stdout + approval.stderr);
  const waits = JSON.parse(approval.stdout) as Record<string, unknown>;
  assert.equal(waits.status, "waiting");
  assert.equal(waits.question, "Draft: three fixes.");
  assert.equal(waits.approval, true);

  const asked = await w.sous("wait", await start(w, "Which port?"), "--json");
  assert.equal(asked.code, 3, asked.stdout + asked.stderr);
  const question = JSON.parse(asked.stdout) as Record<string, unknown>;
  assert.equal(question.question, "Which port should it use?");
  assert.ok(!("approval" in question), "a plain question has no approval field");
});
