// POST /init, POST /check and GET /doctor through the server (design 11.1 and 11.2). init writes
// the example's files and never overwrites one, check passes what it wrote, and doctor checks git,
// Node.js, each program, the home, the server and the skill. init writes its scripts with mode 755
// whatever its templates' modes are (decision 126).

import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { SousError, type Doctor } from "@sous-run/sdk";
import { VERSION } from "../src/home.js";
import { initProject } from "../src/init.js";
import { harnessOf } from "../src/programs.js";
import { server } from "./helpers/server.js";
import { world, type World } from "./helpers/world.js";

const FILES = [".sous/workflows/ticket.yaml", ".sous/workflows/wrap-up.yaml", ".sous/agents/planner.md", ".sous/agents/implementer.md", ".sous/agents/reviewer.md", ".sous/scripts/tests.sh"];

test("POST /init writes the workflows, the agents and the test script, never overwrites a file, and check passes what it wrote", async (t) => {
  const w = world(t);
  const { client } = await server(t, w);
  mkdirSync(join(w.projectDir, ".sous", "agents"), { recursive: true });
  writeFileSync(join(w.projectDir, ".sous", "agents", "reviewer.md"), "Mine.\n");

  assert.deepEqual(await client.init({ project: w.projectDir }), { files: FILES.filter((file) => !file.endsWith("reviewer.md")) });
  assert.equal(readFileSync(join(w.projectDir, ".sous", "agents", "reviewer.md"), "utf8"), "Mine.\n", "a file already there is kept");
  assert.ok(statSync(join(w.projectDir, ".sous", "scripts", "tests.sh")).mode & 0o100, "the test script can run");
  assert.deepEqual(await client.init({ project: w.projectDir }), { files: [] }, "a second init writes nothing");

  writeFileSync(join(w.projectDir, ".sous", "agents", "reviewer.md"), readFileSync(new URL("../templates/agents/reviewer.md", import.meta.url), "utf8"));
  // The project has not committed the test script yet, so each workflow warns that sous copies it.
  const uncommitted = ["The last commit lacks the script .sous/scripts/tests.sh, so sous copies it from the project folder."];
  for (const name of ["ticket", "wrap-up", "planner", "implementer", "reviewer"]) {
    assert.deepEqual(await client.check({ project: w.projectDir, name }), { problems: [], warnings: name === "ticket" || name === "wrap-up" ? uncommitted : [] }, name);
  }
  assert.deepEqual(await client.check({ project: w.projectDir, path: ".sous/workflows/ticket.yaml" }), { problems: [], warnings: uncommitted });
  const broken = await client.check({ project: w.projectDir, name: "nothing" });
  assert.ok(broken.problems.length > 0, "a name with no file is a problem");

  await assert.rejects(client.init({ project: join(w.dir, "nowhere") }), (thrown: unknown) => thrown instanceof SousError && thrown.status === 400);
  assert.ok(!existsSync(join(w.dir, "nowhere")));
});

test("init writes each script under .sous/scripts with mode 755, from a template whose mode is 644 as a packed install gives it (decision 126)", (t) => {
  const w = world(t);
  const templates = join(w.dir, "templates");
  cpSync(fileURLToPath(new URL("../templates/", import.meta.url)), templates, { recursive: true });
  chmodSync(join(templates, "scripts", "tests.sh"), 0o644);
  chmodSync(join(templates, "workflows", "ticket.yaml"), 0o644);

  assert.deepEqual(initProject(w.projectDir, templates), { files: FILES });
  const mode = (path: string) => statSync(join(w.projectDir, path)).mode & 0o777;
  assert.equal(mode(".sous/scripts/tests.sh").toString(8), "755", "the test script can run, for its owner, its group and others");
  assert.equal(mode(".sous/workflows/ticket.yaml").toString(8), "644", "a file that is no script keeps its template's mode");
  assert.equal(readFileSync(join(w.projectDir, ".sous", "scripts", "tests.sh"), "utf8"), readFileSync(join(templates, "scripts", "tests.sh"), "utf8"));
});

/** Marks the sous skill installed at this version for both programs, as sous skill install does (decision 106). */
function installSkill(w: World): void {
  for (const program of ["claude", "codex"] as const) {
    const dir = join(harnessOf(w.home, program).places().skills, "sous");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, ".sous.json"), JSON.stringify({ version: VERSION }));
  }
}

/** Changes the home's config.json. */
function configure(w: World, change: Record<string, string>): void {
  const config = JSON.parse(readFileSync(w.home.config, "utf8")) as Record<string, string>;
  writeFileSync(w.home.config, JSON.stringify({ ...config, ...change }));
}

const states = (doctor: Doctor) => doctor.checks.map((check) => [check.name, check.state]);

test("GET /doctor is all ok on the fakes, fails a program nobody is logged in to at once and keeps that for the catalog, and cannot tell for a program that does not say", async (t) => {
  const w = world(t);
  const { client } = await server(t, w);

  const before = await client.doctor();
  assert.equal(before.ok, false, "the skill is not installed yet");
  assert.deepEqual(before.checks.at(-1), { name: "Skill", state: "failed", text: "The sous skill is not installed for Claude Code. The sous skill is not installed for Codex. Run sous skill install." });

  // A copy an older sous installed is out of date, so the check fails until sous skill install
  // puts this version's skill in its place (decision 106).
  for (const program of ["claude", "codex"] as const) {
    const dir = join(harnessOf(w.home, program).places().skills, "sous");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, ".sous.json"), JSON.stringify({ version: "0.1.0" }));
  }
  assert.deepEqual((await client.doctor()).checks.at(-1), {
    name: "Skill",
    state: "failed",
    text: `The sous skill of Claude Code is from sous 0.1.0, and this is ${VERSION}. The sous skill of Codex is from sous 0.1.0, and this is ${VERSION}. Run sous skill install.`,
  });

  installSkill(w);
  const all = await client.doctor();
  assert.deepEqual(all, {
    ok: true,
    checks: ["git", "Node.js", "Claude Code", "Codex", "Home", "Server", "Skill"].map((name) => ({ name, state: "ok", text: "ok" })),
  });

  // A logout within the minute shows at once on GET /doctor, on the same program files, since the
  // doctor always asks afresh. The catalog keeps the answer of a moment ago, and its next call
  // has the doctor's new one (decision 100).
  process.env.FAKE_LOGGED_OUT = "1";
  t.after(() => delete process.env.FAKE_LOGGED_OUT);
  const ready = async () => (await client.catalog()).harnesses.map((row) => [row.name, row.ready, row.problem]);
  assert.deepEqual(await ready(), [["claude", true, undefined], ["codex", true, undefined]], "the catalog keeps the answer of a moment ago");
  const out = await client.doctor();
  assert.equal(out.ok, false);
  assert.deepEqual(
    out.checks.filter((check) => check.state !== "ok"),
    [
      { name: "Claude Code", state: "failed", text: "Nobody is logged in to Claude Code. Run claude and log in." },
      { name: "Codex", state: "failed", text: "Nobody is logged in to Codex. Run codex and log in." },
    ],
  );
  delete process.env.FAKE_LOGGED_OUT;
  assert.deepEqual(
    await ready(),
    [
      ["claude", false, "Nobody is logged in to Claude Code. Run claude and log in."],
      ["codex", false, "Nobody is logged in to Codex. Run codex and log in."],
    ],
    "the catalog's next call has the doctor's answer",
  );

  // A program whose login command answers neither yes nor no.
  const claude = (JSON.parse(readFileSync(w.home.config, "utf8")) as { claudePath: string }).claudePath;
  const unsure = join(w.dir, "claude");
  writeFileSync(unsure, `#!/bin/sh\nif [ "$1" = auth ]; then echo "unknown command auth" >&2; exit 2; fi\nexec '${claude}' "$@"\n`);
  chmodSync(unsure, 0o755);
  configure(w, { claudePath: unsure });
  const cannot = await client.doctor();
  assert.equal(cannot.ok, true);
  assert.deepEqual(cannot.checks[2], { name: "Claude Code", state: "ok", text: "ok, but sous cannot tell whether someone is logged in to Claude Code." });
  assert.equal((await client.catalog()).harnesses[0]!.ready, true, "a program that cannot tell is ready");
});

test("GET /doctor skips a missing program while the other one passes, and fails when neither passes", async (t) => {
  const w = world(t);
  const { client } = await server(t, w);
  installSkill(w);
  configure(w, { codexPath: join(w.dir, "no-codex") });

  const one = await client.doctor();
  assert.equal(one.ok, true);
  assert.deepEqual(states(one), [
    ["git", "ok"],
    ["Node.js", "ok"],
    ["Claude Code", "ok"],
    ["Codex", "skipped"],
    ["Home", "ok"],
    ["Server", "ok"],
    ["Skill", "ok"],
  ]);
  assert.match(one.checks[3]!.text, /no-codex/);

  configure(w, { claudePath: join(w.dir, "no-claude") });
  const none = await client.doctor();
  assert.equal(none.ok, false);
  assert.deepEqual(states(none).slice(2, 4), [
    ["Claude Code", "failed"],
    ["Codex", "failed"],
  ]);
});
