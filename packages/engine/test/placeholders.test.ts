// Placeholders (design 3.2 and decision 113): `{{ name }}`, with spaces inside the braces, is filled
// as `{{name}}` is, in each place 3.2 lists. Any other text between `{{` and `}}` is a problem that
// `check` names as "<text> is no input of this workflow. Write {{<input>}}.", where <input> is the
// input whose name the text holds, else the first input, and with no second sentence when the
// workflow has no inputs. The same problem stops resolvePlan, so a run never starts with it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import type { AgentStep, ApprovalStep, ScriptStep, WorkflowStep } from "../src/plan.js";
import { check, resolvePlan } from "../src/resolve.js";
import { commitAll, fixedOffers, folder, type Cleanup } from "./helpers/files.js";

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

test("any other text between {{ and }} is a problem in each place inputs are filled, which names the input the text holds, else the first", async (t) => {
  const workflow = [
    "inputs:\n  word: { required: true }\n  note: { default: none }\n",
    "context: Write {{ inputs.word }}.\n",
    "steps:\n",
    '  - id: a\n    prompt: Read {{ inputs.note }}.\n    handoff: [{ script: scripts/s.sh, args: ["{{ $word }}"] }, { run: "echo {{ word() }}" }]\n',
    "  - id: b\n    prompt: { file: b.md }\n",
    "  - id: c\n    approval: Approve {{ word.text }}.\n",
    '  - id: d\n    script: scripts/s.sh\n    args: ["{{ word:1 }}"]\n',
    "  - id: e\n    run: echo {{ env.HOME }}\n",
    '  - id: f\n    workflow: inner\n    with: { name: "{{ note | upper }}" }\n',
  ].join("");
  const files = {
    ".sous/workflows/p.yaml": workflow,
    ".sous/workflows/b.md": "Do {{ .word }}.\n",
    ".sous/workflows/inner.yaml": "inputs:\n  name: { required: true }\nsteps:\n  - id: i\n    prompt: Say {{ inputs.name }}.\n",
  };
  const problems = [
    "{{ inputs.word }} is no input of this workflow. Write {{word}}.",
    "{{ inputs.note }} is no input of this workflow. Write {{note}}.",
    "{{ $word }} is no input of this workflow. Write {{word}}.",
    "{{ word() }} is no input of this workflow. Write {{word}}.",
    "{{ .word }} is no input of this workflow. Write {{word}}.",
    "{{ word.text }} is no input of this workflow. Write {{word}}.",
    "{{ word:1 }} is no input of this workflow. Write {{word}}.",
    "{{ env.HOME }} is no input of this workflow. Write {{word}}.",
    "{{ note | upper }} is no input of this workflow. Write {{note}}.",
    ".sous/workflows/inner.yaml: {{ inputs.name }} is no input of this workflow. Write {{name}}.",
  ];
  const { check, resolve } = project(t, files, "p");
  assert.deepEqual(await check(), { problems, warnings: [] });
  const resolved = await resolve({ word: "soup" });
  assert.equal(resolved.plan, undefined, "no plan, so no run starts");
  assert.deepEqual(resolved.problems, problems);
});

test("in a workflow with no inputs, the problem is the first sentence alone", async (t) => {
  const { check } = project(t, { ".sous/workflows/p.yaml": "steps:\n  - id: a\n    prompt: Write {{ inputs.word }}.\n" }, "p");
  assert.deepEqual((await check()).problems, ["{{ inputs.word }} is no input of this workflow."]);
});
