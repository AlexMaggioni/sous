// resolvePlan (design 6.1 step 1 and 17.1): the workflow of 3.1 with its agents of 4.1 becomes the
// plan written out below, a prompt run becomes a plan of one step, and nested workflows, prompt
// files, `with` and the inputs come out as the design says.

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { pickAvatar } from "../src/avatar.js";
import { homePaths } from "../src/home.js";
import type { AgentStep, Plan, WorkflowStep } from "../src/plan.js";
import { resolvePlan, type PlanRequest } from "../src/resolve.js";
import { commitAll, EXAMPLE, fixedOffers, folder, IMPLEMENTER, write, type Cleanup } from "./helpers/files.js";

const HELPERS = { mode: "on", max: 8, depth: 2 } as const;
const CONTEXT = "You work on the repository in your folder. This run delivers one ticket:\n\nFix the cache.\n";

/** A project with `files` and a home, and a function that resolves a plan in them. */
function setUp(t: Cleanup, files: Record<string, string>, git = false) {
  const project = folder(t, files);
  if (git) commitAll(project);
  const home = homePaths(folder(t));
  const resolve = (request: Omit<PlanRequest, "project" | "home" | "offers">) => resolvePlan({ project, home, offers: fixedOffers(), ...request });
  return { project, home, resolve };
}

/** The plan of design 3.1 for the ticket "Fix the cache.", written out in full. */
function expectedPlan(project: string): Plan {
  const reviewer = { agent: "reviewer", agentFile: join(project, ".sous/agents/reviewer.md"), harness: "claude", model: "opus", instructions: "You review.", avatar: pickAvatar("reviewer") } as const;
  const branch = (id: string, prompt: string, findings: string): { id: string; plan: Plan } => ({
    id,
    plan: {
      name: id,
      context: CONTEXT,
      steps: [
        {
          kind: "agent",
          id,
          exits: [{ name: "done", to: "done" }],
          inputs: ["plan/plan.md"],
          prompt,
          session: id,
          fresh: false,
          settings: { ...reviewer },
          outputs: [{ file: "findings.md", description: findings }],
          handoff: [],
          helpers: { ...HELPERS },
        },
      ],
    },
  });
  return {
    name: "ticket",
    context: CONTEXT,
    steps: [
      {
        kind: "agent",
        id: "plan",
        exits: [{ name: "approve-plan", to: "approve-plan" }],
        inputs: [],
        prompt: "Read the code the ticket touches and write the plan.",
        session: "plan",
        fresh: false,
        settings: { agent: "planner", agentFile: join(project, ".sous/agents/planner.md"), harness: "claude", model: "sonnet", instructions: "You plan.", avatar: pickAvatar("planner") },
        outputs: [{ file: "plan.md", description: "The plan, as numbered steps, each with the files it changes and how to test it." }],
        handoff: [],
        helpers: { ...HELPERS },
      },
      {
        kind: "approval",
        id: "approve-plan",
        exits: [
          { name: "approve", to: "implement" },
          { name: "revise", to: "plan", when: "The plan needs changes. The note says which." },
        ],
        inputs: ["plan/plan.md"],
        text: "Read the plan. Approve it, or send it back with a note.",
      },
      {
        kind: "agent",
        id: "implement",
        exits: [{ name: "review", to: "review" }],
        inputs: ["plan/plan.md"],
        maxEntries: 3,
        prompt: "Implement the plan with its tests, then commit your work on this branch.",
        session: "implement",
        fresh: false,
        settings: {
          agent: "implementer",
          agentFile: join(project, ".sous/agents/implementer.md"),
          harness: "claude",
          model: "sonnet",
          effort: "high",
          instructions: "You implement one plan at a time, tests first. Run the tests before you hand off, and say in your\nmessage what you ran.",
          skills: ["tdd"],
          mcpServers: [
            { name: "linear", type: "stdio", command: "npx", args: ["-y", "@linear/mcp"], env: { LINEAR_API_KEY: "${LINEAR_API_KEY}" } },
            { name: "docs", type: "http", url: "https://mcp.example.com/docs" },
          ],
          tools: { deny: ["WebSearch"] },
          avatar: { shape: "hex", color: "teal" },
        },
        outputs: [],
        handoff: [{ script: ".sous/scripts/tests.sh", args: [] }],
        helpers: { ...HELPERS },
      },
      {
        kind: "parallel",
        id: "review",
        exits: [{ name: "decide", to: "decide" }],
        inputs: [],
        branches: [
          branch("correctness", "Review the last commits for bugs against the plan. Change no file.", 'Each blocker with its file and line, or "No blockers."'),
          branch("tests", "Review the tests of the last commits. Name each behavior of the plan no test covers. Change no file.", 'Each missing test, or "No blockers."'),
        ],
      },
      {
        kind: "agent",
        id: "decide",
        exits: [
          { name: "implement", to: "implement", when: "A finding is a blocker. Your message lists each one." },
          { name: "wrap-up", to: "wrap-up", when: "No finding is a blocker." },
        ],
        inputs: ["review/correctness/findings.md", "review/tests/findings.md"],
        prompt: "Read both findings files and decide whether the change can ship.",
        session: "decide",
        fresh: true,
        settings: { ...reviewer },
        outputs: [
          {
            file: "verdict.json",
            description: "Your decision.",
            schema: { type: "object", required: ["ship", "blockers"], properties: { ship: { type: "boolean" }, blockers: { type: "array", items: { type: "string" } } } },
          },
        ],
        handoff: [],
        helpers: { ...HELPERS },
      },
      {
        kind: "workflow",
        id: "wrap-up",
        exits: [{ name: "done", to: "done" }],
        inputs: [],
        plan: {
          name: "wrap-up",
          steps: [
            { kind: "script", id: "last-tests", exits: [{ name: "summary", to: "summary" }], inputs: [], command: { script: ".sous/scripts/tests.sh", args: [] }, outputs: [] },
            {
              kind: "agent",
              id: "summary",
              exits: [{ name: "done", to: "done" }],
              inputs: [],
              prompt: 'Write the summary of what this run changed for the ticket "Fix the cache.", from the git log of this branch.',
              session: "summary",
              fresh: false,
              settings: { harness: "claude", avatar: pickAvatar("summary") },
              outputs: [{ file: "summary.md", description: "What changed, how it was tested, and what the reviewer should look at first." }],
              handoff: [],
              helpers: { ...HELPERS },
            },
          ],
        },
      },
    ],
  };
}

test("the example of design 3.1 resolves to the plan of 17.1, written out in full", async (t) => {
  const { project, resolve } = setUp(t, EXAMPLE, true);
  const resolved = await resolve({ workflow: "ticket", inputs: { ticket: "Fix the cache." } });
  assert.deepEqual(resolved.problems, []);
  assert.deepEqual(resolved.warnings, []);
  assert.deepEqual(resolved.plan, expectedPlan(project));
  assert.deepEqual(resolved.scripts, [".sous/scripts/tests.sh"]);
  assert.deepEqual(resolved.inputs, { ticket: "Fix the cache." });
  assert.deepEqual(resolved.workflow, { name: "ticket", file: join(project, ".sous/workflows/ticket.yaml") });
  assert.equal(resolved.place, "worktree");
  assert.deepEqual(resolved.copy, []);
});

test("a workflow given by its path resolves as by its name", async (t) => {
  const { project, resolve } = setUp(t, EXAMPLE, true);
  const resolved = await resolve({ workflow: ".sous/workflows/ticket.yaml", inputs: { ticket: "Fix the cache." } });
  assert.deepEqual(resolved.plan, expectedPlan(project));
});

test("a run's inputs are checked: a missing required one, an unknown one, and a number that is no number", async (t) => {
  const { resolve } = setUp(t, EXAMPLE, true);
  const missing = await resolve({ workflow: "ticket", inputs: {} });
  assert.deepEqual(missing.problems, ["The input ticket is required. Give it as --ticket <value>."]);
  assert.equal(missing.plan, undefined);
  const unknown = await resolve({ workflow: "ticket", inputs: { ticket: "x", tickt: "y" } });
  assert.deepEqual(unknown.problems, ["ticket has no input tickt. Its inputs: ticket."]);
  const typed = setUp(t, { ".sous/workflows/n.yaml": "inputs:\n  count: { type: number, default: 2 }\n  dry: { type: boolean }\nsteps:\n  - id: a\n    prompt: Do {{count}} {{dry}}.\n" });
  const wrong = await typed.resolve({ workflow: "n", inputs: { count: "two", dry: "yes" } });
  assert.deepEqual(wrong.problems, ["The input count must be a number, and it got two.", "The input dry must be true or false, and it got yes."]);
  const right = await typed.resolve({ workflow: "n", inputs: {} });
  assert.equal((right.plan!.steps[0] as AgentStep).prompt, "Do 2 .");
});

test("a run from a prompt is a plan of one agent step with the id main", async (t) => {
  const { project, resolve } = setUp(t, EXAMPLE);
  const plain = await resolve({ prompt: "Fix the cache." });
  assert.deepEqual(plain.problems, []);
  assert.deepEqual(plain.plan, {
    name: "main",
    steps: [
      {
        kind: "agent",
        id: "main",
        exits: [{ name: "done", to: "done" }],
        inputs: [],
        prompt: "Fix the cache.",
        session: "main",
        fresh: false,
        settings: { harness: "claude", avatar: pickAvatar("main") },
        outputs: [],
        handoff: [],
        helpers: { ...HELPERS },
      },
    ],
  });
  const withAgent = await resolve({ prompt: "Fix the cache.", agent: "reviewer" });
  assert.deepEqual((withAgent.plan!.steps[0] as AgentStep).settings, { agent: "reviewer", agentFile: join(project, ".sous/agents/reviewer.md"), harness: "claude", model: "opus", instructions: "You review.", avatar: pickAvatar("reviewer") });
  const nobody = await resolve({ prompt: "Fix the cache.", agent: "nobody" });
  assert.equal(nobody.problems.length, 1);
  assert.match(nobody.problems[0]!, /^The agent nobody of step main has no file\./);
});

test("a { file } prompt and a { file } context are read from beside the workflow file, and filled", async (t) => {
  const files = {
    ".sous/workflows/f.yaml": "inputs:\n  who: { required: true }\ncontext: { file: prompts/context.md }\nsteps:\n  - id: a\n    prompt: { file: prompts/a.md }\n",
    ".sous/workflows/prompts/a.md": "Greet {{who}}.\n",
    ".sous/workflows/prompts/context.md": "You work for {{ who }}.\n",
  };
  const { resolve } = setUp(t, files);
  const { plan, problems } = await resolve({ workflow: "f", inputs: { who: "Ada" } });
  assert.deepEqual(problems, []);
  assert.equal(plan!.context, "You work for Ada.\n");
  assert.equal((plan!.steps[0] as AgentStep).prompt, "Greet Ada.\n");
});

test("nested workflows resolve two deep, with `with` bound and their own defaults", async (t) => {
  const files = {
    ".sous/workflows/top.yaml": "inputs:\n  t: { required: true }\ndefaults:\n  model: opus\nsteps:\n  - id: one\n    workflow: middle\n    with: { m: \"{{t}} and more\", n: 3 }\n",
    ".sous/workflows/middle.yaml": "inputs:\n  m: { required: true }\n  n: {}\ndefaults:\n  effort: low\nsteps:\n  - id: two\n    workflow: lib/bottom.yaml\n    with: { b: \"{{m}}/{{n}}\" }\n",
    ".sous/workflows/lib/bottom.yaml": "inputs:\n  b: { required: true }\nsteps:\n  - id: three\n    prompt: Do {{b}}.\n",
  };
  const { resolve } = setUp(t, files);
  const { plan, problems } = await resolve({ workflow: "top", inputs: { t: "x" } });
  assert.deepEqual(problems, []);
  const middle = (plan!.steps[0] as WorkflowStep).plan;
  assert.equal(middle.name, "middle");
  const bottom = (middle.steps[0] as WorkflowStep).plan;
  assert.equal(bottom.name, "bottom");
  const three = bottom.steps[0] as AgentStep;
  assert.equal(three.prompt, "Do x and more/3.");
  assert.deepEqual(three.settings, { harness: "claude", avatar: pickAvatar("three") });
});

test("a nested workflow that runs the workflow above it is a cycle, and nothing is planned", async (t) => {
  const files = {
    ".sous/workflows/a.yaml": "steps:\n  - id: x\n    workflow: b\n",
    ".sous/workflows/b.yaml": "steps:\n  - id: y\n    workflow: a\n",
  };
  const { resolve } = setUp(t, files);
  const { plan, problems } = await resolve({ workflow: "a", inputs: {} });
  assert.equal(plan, undefined);
  assert.deepEqual(problems, [".sous/workflows/b.yaml: Step y runs the workflow a, and a workflow cannot contain itself: a.yaml runs b.yaml runs a.yaml."]);
});

test("the same workflow twice side by side is no cycle", async (t) => {
  const files = {
    ".sous/workflows/a.yaml": "steps:\n  - id: x\n    workflow: b\n  - id: y\n    workflow: b\n",
    ".sous/workflows/b.yaml": "steps:\n  - id: z\n    prompt: Do z.\n",
  };
  const { resolve } = setUp(t, files);
  assert.deepEqual((await resolve({ workflow: "a", inputs: {} })).problems, []);
});

test("exits: the next step by default, done after the last, approve for an approval's one exit, and names from targets", async (t) => {
  const steps = [
    "  - id: a\n    prompt: Do a.\n",
    "  - id: b\n    approval: Look.\n    to: c\n",
    "  - id: c\n    approval: Look again.\n",
    "  - id: d\n    run: exit 0\n    to: [{ step: e, name: pass }]\n    on_fail: a\n",
    "  - id: e\n    prompt: Do e.\n    to: [{ step: a, name: again }, { step: a, name: retry, when: Retry. }, { step: f }]\n",
    "  - id: f\n    prompt: Do f.\n",
  ].join("");
  const { resolve } = setUp(t, { ".sous/workflows/x.yaml": `steps:\n${steps}` });
  const resolved = await resolve({ workflow: "x", inputs: {} });
  assert.deepEqual(resolved.problems, []);
  assert.deepEqual(
    resolved.plan!.steps.map((step) => [step.id, step.exits]),
    [
      ["a", [{ name: "b", to: "b" }]],
      ["b", [{ name: "approve", to: "c" }]],
      ["c", [{ name: "approve", to: "d" }]],
      ["d", [{ name: "pass", to: "e" }]],
      ["e", [{ name: "again", to: "a" }, { name: "retry", to: "a", when: "Retry." }, { name: "f", to: "f" }]],
      ["f", [{ name: "done", to: "done" }]],
    ],
  );
  assert.equal((resolved.plan!.steps[3] as { onFail?: string }).onFail, "a");
  const many = setUp(t, { ".sous/workflows/x.yaml": "steps:\n  - id: a\n    run: exit 0\n    to: [{ step: b }, { step: done }]\n  - id: b\n    prompt: Do b.\n" });
  assert.deepEqual((await many.resolve({ workflow: "x", inputs: {} })).problems, ["Step a is a script step, which has one way out, so its `to` names one step. A script's failure takes on_fail."]);
});

test("a script step's command, a handoff of each form, and the list of every script, nested and in branches", async (t) => {
  const files = {
    ".sous/workflows/s.yaml": [
      "inputs:\n  n: { default: '7' }\n",
      "steps:\n",
      "  - id: a\n    script: scripts/a.sh\n    args: [one, 2, \"{{n}}\"]\n",
      "  - id: b\n    run: echo {{n}}\n",
      "  - id: c\n    prompt: Do c.\n    handoff: [scripts/a.sh, { script: scripts/c.sh, args: [x] }, { run: make test }]\n",
      "  - id: d\n    parallel:\n      - id: p\n        script: scripts/p.sh\n      - id: q\n        workflow: inner\n",
    ].join(""),
    ".sous/workflows/inner.yaml": "steps:\n  - id: i\n    script: scripts/i.sh\n",
    "scripts/a.sh": "exit 0\n",
    "scripts/c.sh": "exit 0\n",
    "scripts/p.sh": "exit 0\n",
    "scripts/i.sh": "exit 0\n",
  };
  const { resolve } = setUp(t, files, true);
  const { plan, problems, scripts } = await resolve({ workflow: "s", inputs: {} });
  assert.deepEqual(problems, []);
  assert.deepEqual(scripts, ["scripts/a.sh", "scripts/c.sh", "scripts/p.sh", "scripts/i.sh"]);
  const [a, b, c] = plan!.steps;
  assert.deepEqual((a as { command: unknown }).command, { script: "scripts/a.sh", args: ["one", "2", "7"] });
  assert.deepEqual((b as { command: unknown }).command, { run: "echo 7" });
  assert.deepEqual((c as AgentStep).handoff, [{ script: "scripts/a.sh", args: [] }, { script: "scripts/c.sh", args: ["x"] }, { run: "make test" }]);
});

test("the project's config gives copy, setup and teardown beside the plan, and the workflow its place", async (t) => {
  const files = {
    ".sous/workflows/w.yaml": "place: folder\ncopy: [.env]\nsteps:\n  - id: a\n    prompt: Do a.\n",
    ".sous/config.json": JSON.stringify({ copy: [".env.local"], setup: "scripts/setup.sh", teardown: "scripts/teardown.sh" }),
    "scripts/setup.sh": "exit 0\n",
    "scripts/teardown.sh": "exit 0\n",
  };
  const { resolve } = setUp(t, files, true);
  const resolved = await resolve({ workflow: "w", inputs: {} });
  assert.deepEqual(resolved.problems, []);
  assert.equal(resolved.place, "folder");
  assert.deepEqual(resolved.copy, [".env.local", ".env"]);
  assert.equal(resolved.setup, "scripts/setup.sh");
  assert.equal(resolved.teardown, "scripts/teardown.sh");
  assert.deepEqual(resolved.scripts, ["scripts/setup.sh", "scripts/teardown.sh"]);
});

test("a project config that is no JSON, or that names a setup script that is not there, is a problem", async (t) => {
  const bad = setUp(t, { ".sous/workflows/w.yaml": "steps:\n  - id: a\n    prompt: Do a.\n", ".sous/config.json": "{ nope" });
  const notJson = await bad.resolve({ workflow: "w", inputs: {} });
  assert.equal(notJson.problems.length, 1);
  assert.match(notJson.problems[0]!, new RegExp(`^${join(bad.project, ".sous/config.json")} is not JSON: `));
  const missing = setUp(t, { ".sous/workflows/w.yaml": "steps:\n  - id: a\n    prompt: Do a.\n", ".sous/config.json": JSON.stringify({ setup: "scripts/setup.sh" }) });
  assert.deepEqual((await missing.resolve({ workflow: "w", inputs: {} })).problems, [`\`setup\` in ${join(missing.project, ".sous/config.json")} names scripts/setup.sh, which is not there.`]);
});

test("a workflow name sous does not find, and a .md workflow, are problems", async (t) => {
  const { home, resolve } = setUp(t, { ".sous/workflows/old.md": "---\nteam: {}\n---\nOld.\n", ".sous/workflows/ticket.yaml": "steps:\n  - { id: a, prompt: x }\n" });
  assert.deepEqual((await resolve({ workflow: "tickt", inputs: {} })).problems, [`There is no workflow tickt in .sous/workflows or ${home.workflows}. The workflows are ticket.`]);
  assert.deepEqual((await resolve({ workflow: "old", inputs: {} })).problems, [
    "This is a workflow of sous 0.2.0. sous now reads YAML workflows made of steps. `sous init` writes an example.",
  ]);
});

test("a workflow in the home's workflows is found after the project's", async (t) => {
  const { project, home, resolve } = setUp(t, { ".sous/agents/implementer.md": IMPLEMENTER, ".sous/workflows/both.yml": "steps:\n  - id: a\n    prompt: From the project.\n" });
  write(home.workflows, { "mine.yml": "steps:\n  - id: a\n    agent: implementer\n    prompt: Do a.\n", "both.yaml": "steps:\n  - id: a\n    prompt: From the home.\n" });
  const resolved = await resolve({ workflow: "mine", inputs: {} });
  assert.deepEqual(resolved.problems, []);
  assert.equal((resolved.plan!.steps[0] as AgentStep).settings.model, "sonnet");
  // Both folders have a workflow both. The project's wins, though it ends in .yml and the home's in .yaml.
  const both = await resolve({ workflow: "both", inputs: {} });
  assert.deepEqual(both.workflow, { name: "both", file: join(project, ".sous/workflows/both.yml") });
  assert.equal((both.plan!.steps[0] as AgentStep).prompt, "From the project.");
});

test("a name every object inherits is no input, at the run and in `with`", async (t) => {
  const files = {
    ".sous/workflows/ctor.yaml": "inputs:\n  t: {}\nsteps:\n  - id: a\n    prompt: Do {{t}}.\n  - id: b\n    workflow: inner\n    with: { toString: x }\n",
    ".sous/workflows/inner.yaml": "inputs:\n  n: {}\nsteps:\n  - id: i\n    prompt: Do i.\n",
  };
  const { resolve } = setUp(t, files);
  const { problems } = await resolve({ workflow: "ctor", inputs: { constructor: "x", t: "y" } });
  assert.deepEqual(problems, ["ctor has no input constructor. Its inputs: t.", "`with` of step b gives toString, which is no input of inner. Its inputs: n."]);
});
