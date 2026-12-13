// Placeholders (design 3.2 and decision 113): `{{ name }}`, with spaces inside the braces, is filled
// as `{{name}}` is, in each place 3.2 lists. `{{ inputs.<name> }}`, with any spaces or line breaks
// between the braces and `inputs.<name>`, is a problem that `check` names with its place, written
// with one space at each end. When <name> is an input, the problem reads "<where> uses
// {{ inputs.<name> }}. Write {{<name>}}.", and when it is none, it reads as for a `{{name}}` that is
// no input. The same problem stops resolvePlan, so a run never starts with it. Any other text
// between braces stays as written and is no problem, such as `{{ inputs . word }}`, `{{.Names}}`
// of `docker ps --format`, or `${{ secrets.X }}` and `${{ inputs.x }}` of a GitHub Actions file.

import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { entryDir } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import { homePaths } from "../src/home.js";
import type { AgentStep, ApprovalStep, ScriptStep, WorkflowStep } from "../src/plan.js";
import { check, resolvePlan } from "../src/resolve.js";
import { startRun } from "../src/dispatch.js";
import { commitAll, fixedOffers, folder, type Cleanup } from "./helpers/files.js";
import { withEnv, world } from "./helpers/world.js";

/** A git project that holds `files`, with a home, and the check and the resolve of its workflow `name`. */
function project(t: Cleanup, files: Record<string, string>, name: string) {
  const dir = folder(t, { "scripts/s.sh": "exit 0\n", ...files });
  commitAll(dir);
  const home = homePaths(folder(t));
  return {
    check: () => check({ project: dir, name }, { home, offers: fixedOffers() }),
    resolve: (inputs: Record<string, string>) => resolvePlan({ workflow: name, inputs, project: dir, home, offers: fixedOffers() }),
  };
}

test("{{ name }} with spaces inside the braces is filled as {{name}} is, in each place inputs are filled", async (t) => {
  const workflow = [
    "inputs:\n  who: { required: true }\n",
    "context: For {{ who }}.\n",
    "steps:\n",
    '  - id: a\n    prompt: Greet {{ who }} and {{who}}.\n    handoff: [{ script: scripts/s.sh, args: ["{{ who }}"] }, { run: "echo {{  who  }}" }]\n',
    "  - id: b\n    prompt: { file: b.md }\n",
    "  - id: c\n    approval: Approve {{ who }}.\n",
    '  - id: d\n    script: scripts/s.sh\n    args: ["{{ who }}"]\n',
    "  - id: e\n    run: echo {{ who }}\n",
    '  - id: f\n    workflow: inner\n    with: { name: "{{ who }}" }\n',
  ].join("");
  const files = {
    ".sous/workflows/p.yaml": workflow,
    ".sous/workflows/b.md": "Thank {{ who }}.\n",
    ".sous/workflows/inner.yaml": "inputs:\n  name: { required: true }\nsteps:\n  - id: i\n    prompt: Say {{ name }}.\n",
  };
  const { check, resolve } = project(t, files, "p");
  assert.deepEqual(await check(), { problems: [], warnings: [] });

  const { plan, problems } = await resolve({ who: "Ada" });
  assert.deepEqual(problems, []);
  const [a, b, c, d, e, f] = plan!.steps as [AgentStep, AgentStep, ApprovalStep, ScriptStep, ScriptStep, WorkflowStep];
  assert.equal(plan!.context, "For Ada.");
  assert.equal(a.prompt, "Greet Ada and Ada.");
  assert.deepEqual(a.handoff, [{ script: "scripts/s.sh", args: ["Ada"] }, { run: "echo Ada" }]);
  assert.equal(b.prompt, "Thank Ada.\n");
  assert.equal(c.text, "Approve Ada.");
  assert.deepEqual(d.command, { script: "scripts/s.sh", args: ["Ada"] });
  assert.deepEqual(e.command, { run: "echo Ada" });
  assert.equal((f.plan.steps[0] as AgentStep).prompt, "Say Ada.");
});

test("{{ name }} that names no input is the problem of a {{name}} that names no input", async (t) => {
  const { check } = project(t, { ".sous/workflows/p.yaml": "inputs:\n  who: {}\nsteps:\n  - id: a\n    prompt: Greet {{ nobody }}.\n" }, "p");
  assert.deepEqual((await check()).problems, ["`prompt` of step a uses {{nobody}}, which is not an input. The inputs are who."]);
});

test("{{ inputs.<name> }} of an input is a problem in each place inputs are filled, named with its place and its own input, and no run starts", async (t) => {
  // Each frame has two inputs, and the texts use the second, so the problem must name the input the text names.
  const workflow = [
    "inputs:\n  topic: {}\n  word: { required: true }\n",
    "context: Write {{ inputs.word }}.\n",
    "steps:\n",
    '  - id: a\n    prompt: Read {{inputs.word}}.\n    handoff: [{ script: scripts/s.sh, args: ["{{ inputs.word }}"] }, { run: "echo {{  inputs.word  }}" }]\n',
    "  - id: b\n    prompt: { file: b.md }\n",
    "  - id: c\n    approval: Approve {{ inputs.word }}.\n",
    '  - id: d\n    script: scripts/s.sh\n    args: ["{{ inputs.word }}"]\n',
    "  - id: e\n    run: echo {{ inputs.word }}\n",
    '  - id: f\n    workflow: inner\n    with: { name: "{{ inputs.word }}" }\n',
  ].join("");
  const files = {
    ".sous/workflows/p.yaml": workflow,
    ".sous/workflows/b.md": "Do {{ inputs.word }}.\n",
    ".sous/workflows/inner.yaml": "inputs:\n  title: {}\n  name: { required: true }\nsteps:\n  - id: i\n    prompt: Say {{ inputs.name }}.\n",
  };
  const problems = [
    "`context` uses {{ inputs.word }}. Write {{word}}.",
    "`prompt` of step a uses {{ inputs.word }}. Write {{word}}.",
    "`args` of a handoff of step a uses {{ inputs.word }}. Write {{word}}.",
    "`run` of a handoff of step a uses {{ inputs.word }}. Write {{word}}.",
    "`prompt` of step b uses {{ inputs.word }}. Write {{word}}.",
    "`approval` of step c uses {{ inputs.word }}. Write {{word}}.",
    "`args` of step d uses {{ inputs.word }}. Write {{word}}.",
    "`run` of step e uses {{ inputs.word }}. Write {{word}}.",
    "`with` of step f uses {{ inputs.word }}. Write {{word}}.",
    ".sous/workflows/inner.yaml: `prompt` of step i uses {{ inputs.name }}. Write {{name}}.",
  ];
  const { check, resolve } = project(t, files, "p");
  assert.deepEqual(await check(), { problems, warnings: [] });
  const resolved = await resolve({ word: "soup" });
  assert.equal(resolved.plan, undefined, "no plan, so no run starts");
  assert.deepEqual(resolved.problems, problems);
});

test("{{ inputs.word }} split over lines inside the braces is the same problem", async (t) => {
  const files = {
    ".sous/workflows/p.yaml": "inputs:\n  topic: {}\n  word: {}\nsteps:\n  - id: a\n    prompt: { file: a.md }\n",
    ".sous/workflows/a.md": "Write {{\n  inputs.word\n}}.\n",
  };
  const { check, resolve } = project(t, files, "p");
  const problems = ["`prompt` of step a uses {{ inputs.word }}. Write {{word}}."];
  assert.deepEqual((await check()).problems, problems);
  const resolved = await resolve({ word: "soup" });
  assert.equal(resolved.plan, undefined, "no plan, so no run starts");
  assert.deepEqual(resolved.problems, problems);
});

test("{{ inputs.<name> }} that names no input is the problem of a {{name}} that names no input", async (t) => {
  const { check, resolve } = project(t, { ".sous/workflows/p.yaml": "inputs:\n  topic: {}\n  word: {}\nsteps:\n  - id: a\n    prompt: Write {{ inputs.nope }}.\n" }, "p");
  const problems = ["`prompt` of step a uses {{ inputs.nope }}, which is not an input. The inputs are topic and word."];
  assert.deepEqual((await check()).problems, problems);
  const resolved = await resolve({ word: "soup" });
  assert.equal(resolved.plan, undefined, "no plan, so no run starts");
  assert.deepEqual(resolved.problems, problems);
});

test("in a workflow with no inputs, {{ inputs.<name> }} is the problem of a {{name}} in a workflow with no inputs", async (t) => {
  const { check } = project(t, { ".sous/workflows/p.yaml": "steps:\n  - id: a\n    prompt: Write {{ inputs.word }}.\n" }, "p");
  assert.deepEqual((await check()).problems, ["`prompt` of step a uses {{ inputs.word }}, which is not an input. The workflow has no inputs."]);
});

test("other templates between braces stay as written and are no problem, such as ${{ secrets.X }}, ${{ inputs.word }} and {{ inputs . word }} in a prompt", async (t) => {
  const prompt = "Keep ${{ secrets.X }} and ${{ inputs.word }} of the action, {{ json .Config }}, {{range .}}, {{.Names}} and {{ inputs . word }}, for {{ word }}.";
  const { check, resolve } = project(t, { ".sous/workflows/p.yaml": `inputs:\n  word: {}\nsteps:\n  - id: a\n    prompt: "${prompt}"\n` }, "p");
  assert.deepEqual(await check(), { problems: [], warnings: [] });
  const { plan, problems } = await resolve({ word: "soup" });
  assert.deepEqual(problems, []);
  assert.equal((plan!.steps[0] as AgentStep).prompt, prompt.replace("{{ word }}", "soup"));
});

test("a script step that runs docker ps --format '{{.Names}}' passes the check and runs with its text unchanged", async (t) => {
  const w = world(t);
  const bin = join(w.dir, "bin");
  mkdirSync(bin);
  // A docker that prints each argument it gets on a line.
  writeFileSync(join(bin, "docker"), '#!/bin/sh\nprintf "%s\\n" "$@"\n');
  chmodSync(join(bin, "docker"), 0o755);
  mkdirSync(join(w.projectDir, ".sous", "workflows"), { recursive: true });
  writeFileSync(join(w.projectDir, ".sous", "workflows", "names.yaml"), "steps:\n  - id: names\n    run: docker ps --format '{{.Names}}'\n");

  const options = { home: w.home, offers: fixedOffers() };
  assert.deepEqual(await check({ project: w.projectDir, name: "names" }, options), { problems: [], warnings: [] });
  const { plan, problems } = await resolvePlan({ workflow: "names", inputs: {}, project: w.projectDir, ...options });
  assert.deepEqual(problems, []);
  assert.deepEqual((plan!.steps[0] as ScriptStep).command, { run: "docker ps --format '{{.Names}}'" });

  const { id } = withEnv({ PATH: `${bin}:${process.env.PATH}` }, () => startRun(w.home, plan!, { project: w.projectDir }));
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "script" ? [[event.command, event.code]] : [])),
    [["docker ps --format '{{.Names}}'", 0]],
  );
  assert.equal(readFileSync(join(entryDir(w.run(id), "names.1"), "message.md"), "utf8"), "ps\n--format\n{{.Names}}");
});
