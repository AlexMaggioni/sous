// The dev command's `check` and `plan` (design 14): check prints the problems, then the warnings,
// and exits 1 on a problem, and plan prints a workflow's plan as JSON. The project is the folder the
// command runs in. No fixture sets a model, so no program starts.

import assert from "node:assert/strict";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { dev } from "./helpers/dev.js";
import { folder } from "./helpers/files.js";

const AGENT = "---\ndescription: Builds.\n---\nYou build.\n";
const GOOD = "inputs:\n  ticket: { required: true }\nsteps:\n  - id: build\n    agent: builder\n    prompt: Build {{ticket}}.\n";
const PARALLEL = "steps:\n  - id: r\n    parallel:\n      - { id: x, prompt: Do x. }\n      - { id: y, prompt: Do y. }\n";
const BAD = "steps:\n  - id: a\n    prompt: Do a.\n    to: [{ step: nowhere }, { step: done }]\n  - id: a\n    prompt: Do it again.\n";

/** A project with a good workflow, one with a warning, one with problems, and an agent. */
function project(t: Parameters<typeof folder>[0]) {
  const cwd = folder(t, { ".sous/workflows/good.yaml": GOOD, ".sous/workflows/parallel.yaml": PARALLEL, ".sous/workflows/bad.yaml": BAD, ".sous/agents/builder.md": AGENT });
  return { cwd, home: folder(t) };
}

test("check of a workflow with no problem and no warning says so and exits 0", (t) => {
  const { cwd, home } = project(t);
  const ran = dev(["check", "good"], { home, cwd });
  assert.deepEqual([ran.code, ran.out, ran.err], [0, "No problems.\n", ""]);
  assert.equal(dev(["check", ".sous/workflows/good.yaml"], { home, cwd }).code, 0);
  assert.deepEqual(dev(["check", "builder"], { home, cwd }).out, "No problems.\n");
});

test("check prints each problem, then each warning, and exits 1 on a problem", (t) => {
  const { cwd, home } = project(t);
  const bad = dev(["check", "bad"], { home, cwd });
  assert.equal(bad.code, 1);
  assert.equal(bad.out, "Two steps have the id a. Give each step an id of its own.\n`to` of step a names nowhere, which is no step. The steps are a, and done ends the workflow.\n");
  const warned = dev(["check", "parallel"], { home, cwd });
  assert.equal(warned.code, 0);
  assert.equal(warned.out, "warning: Step r is a parallel step, and the project is no git repository with a commit. A parallel step gives each branch a worktree, which needs a git repository with a commit.\n");
});

test("check --json prints the problems and the warnings as JSON", (t) => {
  const { cwd, home } = project(t);
  const bad = dev(["check", "bad", "--json"], { home, cwd });
  assert.equal(bad.code, 1);
  assert.deepEqual(JSON.parse(bad.out), {
    problems: ["Two steps have the id a. Give each step an id of its own.", "`to` of step a names nowhere, which is no step. The steps are a, and done ends the workflow."],
    warnings: [],
  });
  const warned = dev(["check", "--json", "parallel"], { home, cwd });
  assert.equal(warned.code, 0);
  assert.equal(JSON.parse(warned.out).warnings.length, 1);
});

test("plan prints the plan of a workflow as JSON, with its inputs from the flags", (t) => {
  const { cwd, home } = project(t);
  const ran = dev(["plan", "good", "--ticket", "the cache"], { home, cwd });
  assert.equal(ran.code, 0, ran.err);
  const plan = JSON.parse(ran.out);
  assert.equal(plan.name, "good");
  assert.equal(plan.steps[0].prompt, "Build the cache.");
  assert.equal(plan.steps[0].settings.agentFile, `${cwd}/.sous/agents/builder.md`);
  const set = JSON.parse(dev(["plan", "good", "--ticket", "x", "--set", "effort=high"], { home, cwd }).out);
  assert.equal(set.steps[0].settings.effort, "high");
});

test("plan prints the problems and exits 1 when the plan has some", (t) => {
  const { cwd, home } = project(t);
  const ran = dev(["plan", "good"], { home, cwd });
  assert.deepEqual([ran.code, ran.out, ran.err], [1, "", "The input ticket is required. Give it as --ticket <value>.\n"]);
  const warned = dev(["plan", "parallel"], { home, cwd });
  assert.equal(warned.code, 0);
  assert.match(warned.err, /^warning: Step r is a parallel step/);
});

test("check and plan refuse a wrong call with exit 2", (t) => {
  const { cwd, home } = project(t);
  assert.deepEqual(dev(["check"], { home, cwd }), { code: 2, out: "", err: "sous: check takes a workflow or an agent, by its name or its path, and --json.\n" });
  assert.equal(dev(["check", "a", "b"], { home, cwd }).code, 2);
  assert.deepEqual(dev(["plan"], { home, cwd }), { code: 2, out: "", err: "sous: plan takes a workflow, by its name or its path, then --<input> <value> and --set <setting>.\n" });
  assert.deepEqual(dev(["plan", "good", "--ticket"], { home, cwd }), { code: 2, out: "", err: "sous: --ticket needs a value.\n" });
  assert.equal(homePaths(home).home, home);
});
