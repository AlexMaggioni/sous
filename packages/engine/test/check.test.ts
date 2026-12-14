// `check` names each problem and warning of design 3.6 as one sentence, on a workflow and on an
// agent file alone, and gives a .md workflow the sentence of 3.5.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { check } from "../src/resolve.js";
import { commitAll, EXAMPLE, fixedOffers, folder, IMPLEMENTER, type Cleanup } from "./helpers/files.js";

const OLD = "This is a workflow of sous 0.2.0. sous now reads YAML workflows made of steps. `sous init` writes an example.";

/** Checks the workflow or agent `name` of a new project that holds `files`. */
async function checked(t: Cleanup, files: Record<string, string>, name = "w", git = false) {
  const project = folder(t, files);
  if (git) commitAll(project);
  const home = homePaths(folder(t));
  const result = await check({ project, name }, { home, offers: fixedOffers() });
  return { ...result, project, home };
}

/** A project whose workflow w has these steps, after these top-level lines. */
const w = (steps: string, top = "") => ({ ".sous/workflows/w.yaml": `${top}steps:\n${steps}` });

const A = "  - id: a\n    prompt: Do a.\n";

test("the example of design 3.1 has no problem and no warning in a git repository", async (t) => {
  assert.deepEqual(await checked(t, EXAMPLE, "ticket", true).then(({ problems, warnings }) => ({ problems, warnings })), { problems: [], warnings: [] });
});

test("a key the schema does not have names the keys its place takes", async (t) => {
  const top = await checked(t, w(A, "zzz: 1\n"));
  assert.deepEqual(top.problems, ["The workflow has an unknown key `zzz`. It takes name, description, inputs, context, defaults, place, copy, steps, results."]);
  const step = await checked(t, w(`${A}    on_fail: done\n`));
  assert.deepEqual(step.problems, [
    "Step a has an unknown key `on_fail`. It takes id, to, inputs, max_entries, prompt, agent, harness, model, effort, skills, mcp_servers, tools, helpers, secrets, fresh, session, outputs, handoff.",
  ]);
});

test("a value of the wrong type is a problem", async (t) => {
  const fresh = await checked(t, w(`${A}    fresh: yes\n`));
  assert.deepEqual(fresh.problems, ["`fresh` of step a must be true or false."]);
  const model = await checked(t, w(`${A}    model: 3\n`));
  assert.deepEqual(model.problems, [`steps.a.model in ${join(model.project, ".sous/workflows/w.yaml")} must be a string that is not empty.`]);
});

test("a step with none or with two of the kind keys is a problem", async (t) => {
  const none = await checked(t, w("  - id: a\n    max_entries: 2\n"));
  assert.deepEqual(none.problems, ["Step a has none of prompt, approval, script, run, workflow and parallel. One of them says what the step does."]);
  const two = await checked(t, w("  - id: a\n    prompt: Do a.\n    approval: Approve a.\n"));
  assert.deepEqual(two.problems, ["Step a has prompt and approval. A step has exactly one of prompt, approval, script or run, workflow and parallel."]);
});

test("a to, an on_fail or an inputs reference that names no step is a problem", async (t) => {
  const to = await checked(t, w(`${A}    to: b\n`));
  assert.deepEqual(to.problems, ["`to` of step a names b, which is no step. The steps are a, and done ends the workflow."]);
  const onFail = await checked(t, w("  - id: a\n    run: exit 1\n    on_fail: fix\n"));
  assert.deepEqual(onFail.problems, ["`on_fail` of step a names fix, which is no step. The steps are a, and done ends the workflow."]);
  const inputs = await checked(t, w(`${A}    inputs: [x/plan.md]\n`));
  assert.deepEqual(inputs.problems, ["`inputs` of step a names x/plan.md, and the workflow has no step x."]);
});

test("a step id used twice is a problem", async (t) => {
  const { problems } = await checked(t, w(`${A}${A}`));
  assert.deepEqual(problems, ["Two steps have the id a. Give each step an id of its own."]);
});

test("a list of exits with two exits of the same name is a problem", async (t) => {
  const { problems } = await checked(t, w("  - id: a\n    prompt: Do a.\n    to: [{ step: b }, { step: b, when: Again. }]\n  - id: b\n    prompt: Do b.\n"));
  assert.deepEqual(problems, ["Step a has two exits named b. Give each exit its own `name`."]);
});

test("a step no exit reaches is a problem", async (t) => {
  const { problems } = await checked(t, w(`${A}    to: done\n  - id: b\n    prompt: Do b.\n`));
  assert.deepEqual(problems, ["No exit reaches step b, so it never runs."]);
});

test("a workflow where no path reaches done is a problem", async (t) => {
  const { problems } = await checked(t, w(`${A}    to: b\n  - id: b\n    prompt: Do b.\n    to: a\n`));
  assert.deepEqual(problems, ["No path from the first step reaches done, so the workflow never ends."]);
});

test("an inputs reference to a file its step does not declare is a problem", async (t) => {
  const steps = "  - id: a\n    prompt: Do a.\n    outputs: { notes.md: Notes. }\n  - id: b\n    prompt: Do b.\n    inputs: [a/plan.md]\n  - id: c\n    approval: Look.\n    inputs: [b/x.md]\n";
  const { problems } = await checked(t, w(steps));
  assert.deepEqual(problems, [
    "`inputs` of step b names a/plan.md, and step a declares no output plan.md. It declares notes.md.",
    "`inputs` of step c names b/x.md, and step b declares no output x.md. It declares none.",
  ]);
});

test("a reference reaches the files a nested workflow ends with and those of each branch", async (t) => {
  const steps = [
    "  - id: wrap\n    workflow: inner\n",
    "  - id: both\n    parallel:\n      - id: x\n        prompt: Do x.\n        outputs: { x.md: X. }\n      - id: y\n        run: echo y\n",
    "  - id: read\n    approval: Read.\n    inputs: [wrap/summary.md, both/x/x.md, wrap/early.md, both/y/x.md]\n",
  ].join("");
  const inner = "steps:\n  - id: early\n    prompt: Early.\n    outputs: { early.md: Early. }\n  - id: last\n    prompt: Last.\n    outputs: { summary.md: Summary. }\n";
  const { problems } = await checked(t, { ...w(steps), ".sous/workflows/inner.yaml": inner }, "w", true);
  assert.deepEqual(problems, [
    "`inputs` of step read names wrap/early.md, and step wrap declares no output early.md. It declares summary.md.",
    "`inputs` of step read names both/y/x.md, and step both declares no output y/x.md. It declares x/x.md.",
  ]);
});

test("a { file } text, a script or a nested workflow that is not there is a problem", async (t) => {
  const file = await checked(t, w("  - id: a\n    prompt: { file: prompts/a.md }\n"));
  assert.deepEqual(file.problems, ["`prompt` of step a names the file prompts/a.md, which is not there."]);
  const script = await checked(t, w("  - id: a\n    script: scripts/x.sh\n"));
  assert.deepEqual(script.problems, ["Step a names the script scripts/x.sh, which is not there."]);
  const handoff = await checked(t, w(`${A}    handoff: [../x.sh]\n`));
  assert.deepEqual(handoff.problems, ["Step a names the script ../x.sh, which is outside the project. Name a script by its path from the project folder."]);
  const nested = await checked(t, w("  - id: a\n    workflow: nope\n"));
  assert.deepEqual(nested.problems, [`Step a runs the workflow nope, which is not in .sous/workflows or ${nested.home.workflows}.`]);
  const path = await checked(t, w("  - id: a\n    workflow: ../other.yaml\n"));
  assert.deepEqual(path.problems, ["Step a runs the workflow ../other.yaml, which is not there."]);
});

test("a workflow that contains itself is a problem, also two deep", async (t) => {
  const self = await checked(t, w("  - id: a\n    workflow: w\n"));
  assert.deepEqual(self.problems, ["Step a runs the workflow w, and a workflow cannot contain itself: w.yaml runs w.yaml."]);
  const deep = await checked(t, { ...w("  - id: a\n    workflow: v\n"), ".sous/workflows/v.yaml": "steps:\n  - id: b\n    workflow: w.yaml\n" });
  assert.deepEqual(deep.problems, [".sous/workflows/v.yaml: Step b runs the workflow w.yaml, and a workflow cannot contain itself: w.yaml runs v.yaml runs w.yaml."]);
});

test("an agent with no file and an agent file that does not parse are problems", async (t) => {
  const none = await checked(t, w(`${A}    agent: nobody\n`));
  assert.deepEqual(none.problems, [`The agent nobody of step a has no file. sous looks for it in .sous/agents, ${none.home.agents}, and the agents folders of Claude Code and Codex.`]);
  // Each is one sentence on one line: the parser's message without its code frame, and where it stopped.
  const broken = await checked(t, { ...w(`${A}    agent: broken\n`), ".sous/agents/broken.md": "---\nmodel: [\n---\nBody.\n" });
  assert.equal(broken.problems.length, 1);
  assert.match(broken.problems[0]!, new RegExp(`^${join(broken.project, ".sous/agents/broken.md")} does not parse: [^\\n]+ at line \\d+, column \\d+\\.$`));
  const toml = await checked(t, { ...w(`${A}    agent: codexer\n`), ".codex/agents/codexer.toml": "model = \n" });
  assert.equal(toml.problems.length, 1);
  assert.match(toml.problems[0]!, new RegExp(`^${join(toml.project, ".codex/agents/codexer.toml")} is not valid TOML: [^\\n]+ at line 1, column \\d+\\.$`));
});

test("a workflow file that does not parse is one problem, one sentence on one line", async (t) => {
  const { problems, project } = await checked(t, w("  - id: a\n    prompt: [Do\n"));
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, new RegExp(`^${join(project, ".sous/workflows/w.yaml")} does not parse: [^\\n]+ at line \\d+, column \\d+\\.$`));
});

test("a copy path outside the project, and an input named after a flag of sous run, are problems", async (t) => {
  const outside = (where: string, path: string) => `${where} lists ${path}, which is outside the project. List paths from the project's folder, such as .env.`;
  const copy = await checked(t, w(A, "copy: [../secrets.env, /etc/hosts, .env]\n"));
  assert.deepEqual(copy.problems, [outside("`copy`", "../secrets.env"), outside("`copy`", "/etc/hosts")]);
  const config = await checked(t, { ...w(A), ".sous/config.json": JSON.stringify({ copy: ["../secrets.env", ".env"] }) });
  assert.deepEqual(config.problems, [outside(`\`copy\` in ${join(config.project, ".sous/config.json")}`, "../secrets.env")]);
  const flags = await checked(t, w("  - id: a\n    prompt: Deploy to {{place}} {{set}}.\n", "inputs:\n  place: { default: staging }\n  set: {}\n"));
  assert.deepEqual(flags.problems, [
    "The input place has the name of a sous run flag, so --place cannot give it. Rename it.",
    "The input set has the name of a sous run flag, so --set cannot give it. Rename it.",
  ]);
});

test("an input named from is a problem, since --from of sous run names the remote a run starts from", async (t) => {
  const from = await checked(t, w("  - id: a\n    prompt: Translate from {{from}}.\n", "inputs:\n  from: { required: true }\n"));
  assert.deepEqual(from.problems, ["The input from has the name of a sous run flag, so --from cannot give it. Rename it."]);
});

test("`args` with `run` is a problem, since a command line takes its arguments in itself", async (t) => {
  const step = await checked(t, w("  - id: a\n    run: echo hi\n    args: [x]\n"));
  assert.deepEqual(step.problems, ["`args` of step a goes with `script`, and the step has `run`. Write the arguments in its command line."]);
  const branch = await checked(t, w("  - id: p\n    parallel:\n      - { id: x, run: echo hi, args: [x] }\n      - { id: y, prompt: Do y. }\n"));
  assert.deepEqual(branch.problems, ["`args` of branch x of step p goes with `script`, and the branch has `run`. Write the arguments in its command line."]);
});

test("a session shared by steps that resolve to different agents or harnesses is a problem", async (t) => {
  const steps = "  - id: a\n    agent: x\n    session: s\n    prompt: Do a.\n  - id: b\n    session: s\n    prompt: Do b.\n  - id: c\n    session: t\n    prompt: Do c.\n  - id: d\n    session: t\n    harness: codex\n    prompt: Do d.\n";
  const { problems } = await checked(t, { ...w(steps), ".sous/agents/x.md": "---\ndescription: X.\n---\nYou are x.\n" });
  assert.deepEqual(problems, [
    "The session s is shared by steps a and b, which resolve to the agent x on Claude Code and a plain session on Claude Code. Steps that share a session need the same agent and harness.",
    "The session t is shared by steps c and d, which resolve to a plain session on Claude Code and a plain session on Codex. Steps that share a session need the same agent and harness.",
  ]);
});

test("a required input that a with leaves out, and a with value for an input the workflow lacks, are problems", async (t) => {
  const inner = "inputs:\n  ticket: { required: true }\n  note: { default: none }\nsteps:\n  - id: s\n    prompt: Sum up {{ticket}}.\n";
  const { problems } = await checked(t, { ...w("  - id: a\n    workflow: inner\n    with: { tickt: x, note: y }\n"), ".sous/workflows/inner.yaml": inner });
  assert.deepEqual(problems, ["`with` of step a gives tickt, which is no input of inner. Its inputs: ticket, note.", "`with` of step a leaves out the input ticket, which inner requires."]);
});

test("a {{name}} that names no input is a problem, wherever inputs are filled", async (t) => {
  const steps = [
    "  - id: a\n    prompt: Do {{tickt}}.\n",
    "  - id: b\n    approval: Look at {{ticket}} and {{nope}}.\n",
    "  - id: c\n    run: echo {{who}}\n",
    "  - id: d\n    prompt: { file: d.md }\n",
  ].join("");
  const { problems } = await checked(t, { ...w(steps, "inputs:\n  ticket: { required: true }\ncontext: For {{them}}.\n"), ".sous/workflows/d.md": "Read {{what}}.\n" });
  assert.deepEqual(problems, [
    "`context` uses {{them}}, which is not an input. The inputs are ticket.",
    "`prompt` of step a uses {{tickt}}, which is not an input. The inputs are ticket.",
    "`approval` of step b uses {{nope}}, which is not an input. The inputs are ticket.",
    "`run` of step c uses {{who}}, which is not an input. The inputs are ticket.",
    "`prompt` of step d uses {{what}}, which is not an input. The inputs are ticket.",
  ]);
  const none = await checked(t, w("  - id: a\n    prompt: Do {{x}}.\n"));
  assert.deepEqual(none.problems, ["`prompt` of step a uses {{x}}, which is not an input. The workflow has no inputs."]);
});

test("an output schema that uses a keyword outside the list of 7.4 is a problem", async (t) => {
  const steps = `${A}    outputs:\n      v.json:\n        schema: { type: object, properties: { name: { type: string, pattern: "^a" } }, title: V }\n`;
  const { problems } = await checked(t, w(steps));
  const checks = "It checks type, properties, required, additionalProperties, items, enum, const, minimum, maximum, minLength, maxLength, minItems and maxItems.";
  assert.deepEqual(problems, [
    `The schema of output v.json of step a uses the keyword \`title\`, which sous does not check. ${checks}`,
    `The schema of output v.json of step a uses the keyword \`pattern\` in properties.name, which sous does not check. ${checks}`,
  ]);
});

test("an output schema that uses a keyword in a form 7.4 does not allow is a problem, one case per form, and every form it allows passes", async (t) => {
  const bad = [
    "type: object",
    "properties:",
    "  m: { properties: { verdict: false } }",
    "  a: { type: numbr }",
    "  b: { type: [string, 3] }",
    "  c: { required: ship }",
    "  d: { additionalProperties: 3 }",
    "  e: { items: [ { type: string } ] }",
    "  f: { enum: a }",
    '  g: { minimum: "1" }',
    "  h: { maximum: [9] }",
    "  i: { minLength: -1 }",
    "  j: { maxLength: 1.5 }",
    "  k: { minItems: x }",
    "  l: { maxItems: -2 }",
    "  n: { type: [] }",
    "  o: { enum: [] }",
    "  p: { required: [ship, 3] }",
    "  q: { type: array, items: { type: numbr, pattern: x } }",
    "  r: { type: object, additionalProperties: { minItems: -1, title: R } }",
  ];
  const outputs = (lines: string[]) => `${A}    outputs:\n      v.json:\n        schema:\n${lines.map((line) => `          ${line}\n`).join("")}`;
  const { problems } = await checked(t, w(outputs(bad)));
  const types = "one of object, array, string, number, integer, boolean and null, or a list of one or more of them";
  const values = "a list of one or more values";
  const checks = "It checks type, properties, required, additionalProperties, items, enum, const, minimum, maximum, minLength, maxLength, minItems and maxItems.";
  const at = (place: string, keyword: string, value: string, form: string) => `The schema of output v.json of step a has \`${keyword}: ${value}\`${place ? ` in ${place}` : ""}. \`${keyword}\` takes ${form}.`;
  assert.deepEqual(problems, [
    at("properties.m", "properties", '{"verdict":false}', "an object whose every value is a schema, and a schema is always an object"),
    at("properties.a", "type", '"numbr"', types),
    at("properties.b", "type", '["string",3]', types),
    at("properties.c", "required", '"ship"', "a list of strings"),
    at("properties.d", "additionalProperties", "3", "true, false or a schema"),
    at("properties.e", "items", '[{"type":"string"}]', "one schema"),
    at("properties.f", "enum", '"a"', values),
    at("properties.g", "minimum", '"1"', "a number"),
    at("properties.h", "maximum", "[9]", "a number"),
    at("properties.i", "minLength", "-1", "an integer of 0 or more"),
    at("properties.j", "maxLength", "1.5", "an integer of 0 or more"),
    at("properties.k", "minItems", '"x"', "an integer of 0 or more"),
    at("properties.l", "maxItems", "-2", "an integer of 0 or more"),
    at("properties.n", "type", "[]", types),
    at("properties.o", "enum", "[]", values),
    at("properties.p", "required", '["ship",3]', "a list of strings"),
    at("properties.q.items", "type", '"numbr"', types),
    `The schema of output v.json of step a uses the keyword \`pattern\` in properties.q.items, which sous does not check. ${checks}`,
    at("properties.r.additionalProperties", "minItems", "-1", "an integer of 0 or more"),
    `The schema of output v.json of step a uses the keyword \`title\` in properties.r.additionalProperties, which sous does not check. ${checks}`,
  ]);

  const good = [
    'type: [object, "null"]',
    "required: [ship]",
    "additionalProperties: false",
    "properties:",
    "  ship: { type: boolean, const: true }",
    "  tags: { type: array, items: { enum: [a, 2, null] }, minItems: 0, maxItems: 3 }",
    "  name: { type: string, minLength: 1, maxLength: 40 }",
    "  score: { type: number, minimum: 0.5, maximum: 10 }",
    "  meta: { type: object, additionalProperties: { type: string } }",
    "  any: { additionalProperties: true }",
  ];
  assert.deepEqual((await checked(t, w(outputs(good)))).problems, []);
});

test("a model or an effort the harness does not offer is a problem, with the layer that set it", async (t) => {
  const step = await checked(t, w(`${A}    model: gpt-9\n    effort: extreme\n`));
  assert.deepEqual(step.problems, [
    "Step a: Claude Code has no model gpt-9, from the step. It lists: default, sonnet, opus, haiku.",
    "Step a: Claude Code has no effort extreme, from the step. It takes low, medium, high, xhigh, max.",
  ]);
  const codex = await checked(t, w(`${A}    harness: codex\n`, "defaults:\n  effort: max\n"));
  assert.deepEqual(codex.problems, ["Step a: Codex has no effort max, from the workflow's defaults. It takes none, minimal, low, medium, high, xhigh."]);
});

test("a step on Codex with skills, or with built-in tools in tools, is a warning", async (t) => {
  const { problems, warnings } = await checked(t, w(`${A}    harness: codex\n    skills: [tdd]\n    tools: { deny: [WebSearch, mcp__linear__create_issue], allow: [Bash] }\n`));
  assert.deepEqual(problems, []);
  assert.deepEqual(warnings, [
    "Step a runs on Codex with skills, and Codex takes no list of skills for a session, so they do not reach it.",
    "Step a runs on Codex and lists built-in tools in `tools`: Bash and WebSearch. Codex has no switch for them.",
  ]);
});

test("a script the last commit lacks is a warning, and so is a project with no commit", async (t) => {
  const files = { ...w("  - id: a\n    script: scripts/old.sh\n  - id: b\n    prompt: Do b.\n    handoff: [scripts/new.sh]\n"), "scripts/old.sh": "exit 0\n" };
  const project = folder(t, files);
  commitAll(project);
  writeFileSync(join(project, "scripts/new.sh"), "exit 0\n");
  const home = homePaths(folder(t));
  const result = await check({ project, name: "w" }, { home, offers: fixedOffers() });
  assert.deepEqual(result, { problems: [], warnings: ["The last commit lacks the script scripts/new.sh, so sous copies it from the project folder."] });
  const bare = await checked(t, { ...files, "scripts/new.sh": "exit 0\n" });
  assert.deepEqual(bare.warnings, [
    "The project is no git repository with a commit, so sous copies the script scripts/old.sh from the project folder.",
    "The project is no git repository with a commit, so sous copies the script scripts/new.sh from the project folder.",
  ]);
});

test("a parallel step in a project that is no git repository with a commit is a warning", async (t) => {
  const { problems, warnings } = await checked(t, w("  - id: r\n    parallel:\n      - id: x\n        prompt: Do x.\n      - id: y\n        prompt: Do y.\n"));
  assert.deepEqual(problems, []);
  assert.deepEqual(warnings, ["Step r is a parallel step, and the project is no git repository with a commit. A parallel step gives each branch a worktree, which needs a git repository with a commit."]);
});

test("a .md workflow gets the sentence of design 3.5, by its name and by its path", async (t) => {
  const old = "---\nteam:\n  builder: { to: [done] }\n---\nBuild it.\n";
  const byName = await checked(t, { ".sous/workflows/old.md": old }, "old");
  assert.deepEqual([byName.problems, byName.warnings], [[OLD], []]);
  const project = folder(t, { "flows/old.md": old });
  const byPath = await check({ project, path: "flows/old.md" }, { home: homePaths(folder(t)), offers: fixedOffers() });
  assert.deepEqual(byPath.problems, [OLD]);
});

test("a name that is no workflow and no agent is a problem that lists the workflows", async (t) => {
  const some = await checked(t, { ".sous/workflows/ticket.yaml": "steps:\n" + A, ".sous/workflows/fix.yml": "steps:\n" + A }, "tickt");
  assert.deepEqual(some.problems, ["There is no workflow or agent tickt. The workflows are fix and ticket."]);
  const none = await checked(t, {}, "tickt");
  assert.deepEqual(none.problems, [`There is no workflow or agent tickt. There is no workflow in .sous/workflows or ${none.home.workflows}.`]);
});

test("check of an agent file alone names its problems and warnings", async (t) => {
  assert.deepEqual(await checked(t, { ".sous/agents/implementer.md": IMPLEMENTER }, "implementer").then(({ problems, warnings }) => ({ problems, warnings })), { problems: [], warnings: [] });
  const bad = "---\nmodel: gpt-9\nmodle: x\navatar: { color: pink }\n---\nBody.\n";
  const wrong = await checked(t, { ".sous/agents/bad.md": bad }, "bad");
  const file = join(wrong.project, ".sous/agents/bad.md");
  assert.deepEqual(wrong.problems, [
    `The agent file ${file} has an unknown key \`modle\`. It takes description, harness, model, effort, skills, mcp_servers, tools, secrets, avatar.`,
    `${file}: avatar color "pink" is not one of sage, lavender, teal, rose, olive, sand, slate, stone.`,
    `${file}: Claude Code has no model gpt-9. It lists: default, sonnet, opus, haiku.`,
  ]);
  const codex = await checked(t, { ".sous/agents/c.md": "---\nharness: codex\nskills: [tdd]\ntools: { deny: [Read] }\n---\nBody.\n" }, "c");
  const codexFile = join(codex.project, ".sous/agents/c.md");
  assert.deepEqual(codex.warnings, [
    `The agent file ${codexFile} runs on Codex with skills, and Codex takes no list of skills for a session, so they do not reach it.`,
    `The agent file ${codexFile} runs on Codex and lists built-in tools in \`tools\`: Read. Codex has no switch for them.`,
  ]);
  const byPath = await check({ project: codex.project, path: ".sous/agents/c.md" }, { home: codex.home, offers: fixedOffers() });
  assert.deepEqual(byPath.warnings, codex.warnings);
});

test("check names each problem of a file that has one of every kind of design 3.6", async (t) => {
  const all = `inputs:
  ticket: { type: string, required: true }
zzz: 1
steps:
  - id: start
    agent: nobody
    model: gpt-9
    effort: extreme
    fresh: yes
    prompt: Start {{tickt}}.
    outputs:
      v.json:
        schema: { type: object, properties: { name: { type: string, pattern: "^a" } } }
    to:
      - step: reader
      - step: reader
  - id: reader
    agent: broken
    session: shared
    prompt: { file: prompts/missing.md }
    inputs: [start/plan.md, ghost/x.md]
    to: both
  - id: both
    prompt: Both.
    approval: Both.
    to: test
  - id: test
    script: scripts/missing.sh
    to: other
  - id: other
    session: shared
    harness: codex
    prompt: Other.
  - id: other
    run: echo again
  - id: nested
    workflow: wrap-up
    with: { tickt: x }
  - id: gone
    workflow: gone
  - id: self
    workflow: all
  - id: none
    to: start
  - id: island
    run: exit 1
    to: lost
    on_fail: nowhere
`;
  const files = { ".sous/workflows/all.yaml": all, ".sous/workflows/wrap-up.yaml": EXAMPLE[".sous/workflows/wrap-up.yaml"]!, ".sous/scripts/tests.sh": "exit 0\n", ".sous/agents/broken.md": "---\nmodel: [\n---\nBody.\n" };
  const { problems, project, home } = await checked(t, files, "all", true);
  const file = join(project, ".sous/workflows/all.yaml");
  const expected = [
    "The workflow has an unknown key `zzz`. It takes name, description, inputs, context, defaults, place, copy, steps, results.",
    "`fresh` of step start must be true or false.",
    "Step both has prompt and approval. A step has exactly one of prompt, approval, script or run, workflow and parallel.",
    "Step none has none of prompt, approval, script, run, workflow and parallel. One of them says what the step does.",
    "Two steps have the id other. Give each step an id of its own.",
    "Step start has two exits named reader. Give each exit its own `name`.",
    "`to` of step island names lost, which is no step. The steps are start, reader, both, test, other, nested, gone, self, none and island, and done ends the workflow.",
    "`on_fail` of step island names nowhere, which is no step. The steps are start, reader, both, test, other, nested, gone, self, none and island, and done ends the workflow.",
    "`inputs` of step reader names ghost/x.md, and the workflow has no step ghost.",
    "`inputs` of step reader names start/plan.md, and step start declares no output plan.md. It declares v.json.",
    "No exit reaches step island, so it never runs.",
    "No path from the first step reaches done, so the workflow never ends.",
    "`prompt` of step reader names the file prompts/missing.md, which is not there.",
    "Step test names the script scripts/missing.sh, which is not there.",
    `Step gone runs the workflow gone, which is not in .sous/workflows or ${home.workflows}.`,
    "Step self runs the workflow all, and a workflow cannot contain itself: all.yaml runs all.yaml.",
    `The agent nobody of step start has no file. sous looks for it in .sous/agents, ${home.agents}, and the agents folders of Claude Code and Codex.`,
    "The session shared is shared by steps reader and other, which resolve to the agent broken on Claude Code and a plain session on Codex. Steps that share a session need the same agent and harness.",
    "`with` of step nested gives tickt, which is no input of wrap-up. Its inputs: ticket.",
    "`with` of step nested leaves out the input ticket, which wrap-up requires.",
    "`prompt` of step start uses {{tickt}}, which is not an input. The inputs are ticket.",
    "The schema of output v.json of step start uses the keyword `pattern` in properties.name, which sous does not check. It checks type, properties, required, additionalProperties, items, enum, const, minimum, maximum, minLength, maxLength, minItems and maxItems.",
    "Step start: Claude Code has no model gpt-9, from the step. It lists: default, sonnet, opus, haiku.",
    "Step start: Claude Code has no effort extreme, from the step. It takes low, medium, high, xhigh, max.",
  ];
  for (const sentence of expected) assert.ok(problems.includes(sentence), `missing: ${sentence}\n\nproblems:\n${problems.join("\n")}`);
  assert.ok(problems.some((problem) => problem.startsWith(`${join(project, ".sous/agents/broken.md")} does not parse: `)), problems.join("\n"));
  assert.ok(!problems.some((problem) => problem.includes(file) && problem.includes("model")), problems.join("\n"));
});
