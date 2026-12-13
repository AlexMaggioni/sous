// Named secrets in the plan (triggers design 8.4): `secrets` is a setting of all five layers, the
// lists add up without repeats, and a name is a variable name. A script step gets the secrets of
// the person's, the project's and the workflow's defaults with its own, and no agent file's. A
// secret that ~/.sous/secrets.env lacks is a problem of a start and a warning of `sous check`, each
// naming the secret and the layer that lists it.

import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths, type HomePaths } from "../src/home.js";
import type { AgentStep, ScriptStep } from "../src/plan.js";
import { check, resolvePlan } from "../src/resolve.js";
import { folder, noModels, type Cleanup } from "./helpers/files.js";

type Layer = Record<string, unknown>;

interface Setup {
  /** The workflow w's text. */
  workflow: string;
  /** The agent file x's frontmatter, when there is one. */
  file?: Layer;
  project?: Layer;
  user?: Layer;
  /** The text of ~/.sous/secrets.env. Left out, there is no file. */
  secrets?: string;
}

/** A project and a home as `setup` says. */
function made(t: Cleanup, setup: Setup): { project: string; home: HomePaths } {
  const files: Record<string, string> = { ".sous/workflows/w.yaml": setup.workflow };
  if (setup.file) files[".sous/agents/x.md"] = `---\n${JSON.stringify(setup.file)}\n---\nYou are x.\n`;
  if (setup.project) files[".sous/config.json"] = JSON.stringify({ defaults: setup.project });
  const project = folder(t, files);
  const home = homePaths(folder(t));
  if (setup.user) writeFileSync(home.config, JSON.stringify({ defaults: setup.user }));
  if (setup.secrets !== undefined) writeFileSync(home.secrets, setup.secrets);
  return { project, home };
}

/** The plan of w as a start resolves it, with its inputs given. */
async function started(t: Cleanup, setup: Setup, overseer?: string) {
  const { project, home } = made(t, setup);
  const resolved = await resolvePlan({ workflow: "w", inputs: {}, project, home, offers: noModels, ...(overseer ? { overseer } : {}) });
  return { ...resolved, project, home };
}

/** Every name the tests list, in the file, so no start is refused for a missing one. */
const ALL = ["S0", "S1", "S2", "S3", "S4", "S5", "A1", "P1", "W1", "J1", "U1", "O1"].map((name) => `${name}=value-of-${name}\n`).join("");

test("secrets add up across the step, the agent file, the workflow, the project and the user, each name once, in that order", async (t) => {
  const { problems, plan } = await started(t, {
    workflow: 'defaults: { secrets: [S3] }\nsteps:\n  - { id: a, prompt: Do a., agent: x, secrets: [S1, S0] }\n',
    file: { secrets: ["S2", "S1"] },
    project: { secrets: ["S4"] },
    user: { secrets: ["S5", "S3"] },
    secrets: ALL,
  });
  assert.deepEqual(problems, []);
  assert.deepEqual((plan!.steps[0] as AgentStep).settings.secrets, ["S1", "S0", "S2", "S3", "S4", "S5"]);
});

test("a session with no secret in any layer has no secrets setting", async (t) => {
  const { problems, plan } = await started(t, { workflow: "steps:\n  - { id: a, prompt: Do a. }\n" });
  assert.deepEqual(problems, []);
  assert.equal((plan!.steps[0] as AgentStep).settings.secrets, undefined);
});

test("a script step gets the secrets of the person's, the project's and the workflow's defaults with its own, and not an agent file's", async (t) => {
  const { problems, plan } = await started(t, {
    workflow: 'defaults: { agent: x, secrets: [W1] }\nsteps:\n  - { id: s, run: "true", secrets: [P1] }\n  - { id: a, prompt: Do a. }\n',
    file: { secrets: ["A1"] },
    project: { secrets: ["J1"] },
    user: { secrets: ["U1"] },
    secrets: ALL,
  });
  assert.deepEqual(problems, []);
  assert.deepEqual((plan!.steps[0] as ScriptStep).secrets, ["P1", "W1", "J1", "U1"]);
  assert.deepEqual((plan!.steps[1] as AgentStep).settings.secrets, ["A1", "W1", "J1", "U1"], "the agent step after it gets the agent file's");
});

test("a script branch of a parallel step takes secrets too", async (t) => {
  const { problems, plan } = await started(t, {
    workflow: 'steps:\n  - id: r\n    parallel:\n      - { id: x, run: "true", secrets: [P1] }\n',
    user: { secrets: ["U1"] },
    secrets: ALL,
  });
  assert.deepEqual(problems, []);
  const branch = plan!.steps[0]!.kind === "parallel" ? plan!.steps[0]!.branches[0]!.plan.steps[0] : undefined;
  assert.deepEqual((branch as ScriptStep).secrets, ["P1", "U1"]);
});

test("the overseer's secrets add up over its agent file, the workflow, the project and the user", async (t) => {
  const { problems, overseer } = await started(
    t,
    { workflow: "defaults: { secrets: [W1] }\nsteps:\n  - { id: a, prompt: Do a. }\n", file: { secrets: ["O1"] }, project: { secrets: ["J1"] }, user: { secrets: ["U1"] }, secrets: ALL },
    "x",
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(overseer?.secrets, ["O1", "W1", "J1", "U1"]);
});

test("a secret's name that is not a variable name is a problem that names its layer's place", async (t) => {
  const bad = ["1ABC", "MY-TOKEN", ""];
  for (const name of bad) {
    const sentence = "must be a list of variable names, each of letters, digits and underscores and not starting with a digit.";
    const step = await started(t, { workflow: `steps:\n  - { id: a, prompt: Do a., secrets: [${JSON.stringify(name)}] }\n` });
    assert.deepEqual(step.problems, [`steps.a.secrets in ${join(step.project, ".sous/workflows/w.yaml")} ${sentence}`], `the step, ${name}`);
    const script = await started(t, { workflow: `steps:\n  - { id: s, run: "true", secrets: [${JSON.stringify(name)}] }\n` });
    assert.deepEqual(script.problems, [`steps.s.secrets in ${join(script.project, ".sous/workflows/w.yaml")} ${sentence}`], `a script step, ${name}`);
    const flow = await started(t, { workflow: `defaults: { secrets: [${JSON.stringify(name)}] }\nsteps:\n  - { id: a, prompt: Do a. }\n` });
    assert.deepEqual(flow.problems, [`defaults.secrets in ${join(flow.project, ".sous/workflows/w.yaml")} ${sentence}`], `the workflow, ${name}`);
    const project = await started(t, { workflow: "steps:\n  - { id: a, prompt: Do a. }\n", project: { secrets: [name] } });
    assert.deepEqual(project.problems, [`defaults.secrets in ${join(project.project, ".sous/config.json")} ${sentence}`], `the project, ${name}`);
    const user = await started(t, { workflow: "steps:\n  - { id: a, prompt: Do a. }\n", user: { secrets: [name] } });
    assert.deepEqual(user.problems, [`defaults.secrets in ${user.home.config} ${sentence}`], `the user, ${name}`);
    const file = await started(t, { workflow: "steps:\n  - { id: a, prompt: Do a., agent: x }\n", file: { secrets: [name] } });
    assert.deepEqual(file.problems, [`secrets in ${join(file.project, ".sous/agents/x.md")} ${sentence}`], `the agent file, ${name}`);
  }
  const notList = await started(t, { workflow: "steps:\n  - { id: a, prompt: Do a., secrets: TOKEN }\n" });
  assert.deepEqual(notList.problems, [`steps.a.secrets in ${join(notList.project, ".sous/workflows/w.yaml")} must be a list of variable names, each of letters, digits and underscores and not starting with a digit.`]);
});

test("a start that names a secret the file lacks is a problem that names the secret and the layer that lists it", async (t) => {
  const workflow = 'defaults: { secrets: [W1, GONE_W] }\nsteps:\n  - { id: s, run: "true", secrets: [GONE_S] }\n  - { id: a, prompt: Do a., secrets: [GONE_W] }\n';
  const some = await started(t, { workflow, user: { secrets: ["GONE_U"] }, secrets: "W1=here\n" });
  assert.equal(some.plan, undefined);
  assert.deepEqual(some.problems, [
    `Step s: the secret GONE_S, from the step, is not in ${some.home.secrets}.`,
    `Step s: the secret GONE_W, from the workflow's defaults, is not in ${some.home.secrets}.`,
    `Step s: the secret GONE_U, from the defaults of ${some.home.config}, is not in ${some.home.secrets}.`,
    `Step a: the secret GONE_W, from the step, is not in ${some.home.secrets}.`,
    `Step a: the secret GONE_U, from the defaults of ${some.home.config}, is not in ${some.home.secrets}.`,
  ]);
  const none = await started(t, { workflow: "steps:\n  - { id: a, prompt: Do a., secrets: [W1] }\n" });
  assert.deepEqual(none.problems, [`Step a: the secret W1, from the step, is not in ${none.home.secrets}.`], "with no file, each secret is missing");
});

test("sous check warns about a secret the file lacks, and does not refuse the workflow", async (t) => {
  const { project, home } = made(t, { workflow: 'steps:\n  - { id: s, run: "true", secrets: [HERE, GONE] }\n', secrets: "HERE=x\n" });
  const result = await check({ project, name: "w" }, { home, offers: noModels });
  assert.deepEqual(result, { problems: [], warnings: [`Step s: the secret GONE, from the step, is not in ${home.secrets}.`] });
});

test("no refusal or warning holds a secret's value", async (t) => {
  const value = "sv-refusal-6f1c2a";
  const { problems, warnings } = await started(t, { workflow: "steps:\n  - { id: a, prompt: Do a., secrets: [HERE, GONE] }\n", secrets: `HERE=${value}\n` });
  assert.equal(problems.length, 1);
  assert.ok(![...problems, ...warnings].some((text) => text.includes(value)));
});

test("a secret's name that starts with SOUS_ is a problem in each layer, since sous keeps those names for its own variables", async (t) => {
  const sentence = "names SOUS_TOKEN. A secret's name may not start with SOUS_, which sous keeps for its own variables.";
  const step = await started(t, { workflow: "steps:\n  - { id: a, prompt: Do a., secrets: [SOUS_TOKEN] }\n", secrets: "SOUS_TOKEN=x\n" });
  assert.deepEqual(step.problems, [`steps.a.secrets in ${join(step.project, ".sous/workflows/w.yaml")} ${sentence}`]);
  const script = await started(t, { workflow: 'steps:\n  - { id: s, run: "true", secrets: [SOUS_TOKEN] }\n', secrets: "SOUS_TOKEN=x\n" });
  assert.deepEqual(script.problems, [`steps.s.secrets in ${join(script.project, ".sous/workflows/w.yaml")} ${sentence}`]);
  const user = await started(t, { workflow: "steps:\n  - { id: a, prompt: Do a. }\n", user: { secrets: ["SOUS_TOKEN"] }, secrets: "SOUS_TOKEN=x\n" });
  assert.deepEqual(user.problems, [`defaults.secrets in ${user.home.config} ${sentence}`]);
  const file = await started(t, { workflow: "steps:\n  - { id: a, prompt: Do a., agent: x }\n", file: { secrets: ["SOUS_TOKEN"] }, secrets: "SOUS_TOKEN=x\n" });
  assert.deepEqual(file.problems, [`secrets in ${join(file.project, ".sous/agents/x.md")} ${sentence}`]);
});

test("a secrets file sous cannot read is one sentence that names it, a problem at the start and a warning in sous check", async (t) => {
  const workflow = 'steps:\n  - { id: s, run: "true", secrets: [HERE] }\n  - { id: a, prompt: Do a., secrets: [HERE] }\n';
  const setup = made(t, { workflow, secrets: "HERE=sv-unreadable-41d7\n" });
  chmodSync(setup.home.secrets, 0o000);
  t.after(() => chmodSync(setup.home.secrets, 0o600));
  const sentence = `sous cannot read ${setup.home.secrets}: permission denied. Run chmod 600 ${setup.home.secrets}.`;
  const resolved = await resolvePlan({ workflow: "w", inputs: {}, project: setup.project, home: setup.home, offers: noModels });
  assert.equal(resolved.plan, undefined);
  assert.deepEqual(resolved.problems, [sentence]);
  const result = await check({ project: setup.project, name: "w" }, { home: setup.home, offers: noModels });
  assert.deepEqual(result, { problems: [], warnings: [sentence] });
});
