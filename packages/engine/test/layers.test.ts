// The layers of design 4.4: the step, the agent file, the workflow's defaults, the project's
// defaults and the user's defaults, with --set above them all. Each layer wins for model, effort,
// harness, agent and helpers when the layers above it say nothing, and skills, MCP servers and
// tools add up. --overseer names an agent whose settings layer the same way.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import type { AgentStep, ParallelStep, WorkflowStep } from "../src/plan.js";
import { resolvePlan } from "../src/resolve.js";
import type { Asked, Offers } from "../src/settings.js";
import { fixedOffers, folder, noModels, type Cleanup } from "./helpers/files.js";

type Layer = Record<string, unknown>;

interface Layers {
  /** The step's own settings. */
  step?: Layer;
  /** The agent file x's frontmatter. The step's agent is x when this is set and no layer names another. */
  file?: Layer;
  workflow?: Layer;
  project?: Layer;
  user?: Layer;
  sets?: string[];
}

/** The resolved first step of a workflow of one agent step, with these layers. Offers list no model, so any model passes. */
async function first(t: Cleanup, layers: Layers, offers: (asked: Asked) => Promise<Offers> = noModels) {
  const step = { id: "a", prompt: "Do a.", ...(layers.file && !layers.step?.agent ? { agent: "x" } : {}), ...layers.step };
  const files: Record<string, string> = {
    ".sous/workflows/w.yaml": `${layers.workflow ? `defaults: ${JSON.stringify(layers.workflow)}\n` : ""}steps:\n  - ${JSON.stringify(step)}\n`,
  };
  if (layers.file) files[".sous/agents/x.md"] = `---\n${JSON.stringify(layers.file)}\n---\nYou are x.\n`;
  for (const name of ["x2", "x3", "x4"]) files[`.sous/agents/${name}.md`] = `---\ndescription: Agent ${name}.\n---\nYou are ${name}.\n`;
  if (layers.project) files[".sous/config.json"] = JSON.stringify({ defaults: layers.project });
  const project = folder(t, files);
  const home = homePaths(folder(t));
  if (layers.user) writeFileSync(home.config, JSON.stringify({ defaults: layers.user }));
  const resolved = await resolvePlan({ workflow: "w", inputs: {}, project, home, offers, ...(layers.sets ? { sets: layers.sets } : {}) });
  const step0 = resolved.plan?.steps[0] as AgentStep | undefined;
  return { problems: resolved.problems, settings: step0?.settings, helpers: step0?.helpers };
}

test("model: the step, then the agent file, the workflow, the project and the user, and --set above them all", async (t) => {
  const all: Layers = { step: { model: "m1" }, file: { model: "m2" }, workflow: { model: "m3" }, project: { model: "m4" }, user: { model: "m5" } };
  assert.equal((await first(t, { ...all, sets: ["model=m0"] })).settings?.model, "m0");
  assert.equal((await first(t, { ...all, sets: ["a.model=m0"] })).settings?.model, "m0");
  assert.equal((await first(t, all)).settings?.model, "m1");
  assert.equal((await first(t, { ...all, step: {} })).settings?.model, "m2");
  assert.equal((await first(t, { ...all, step: {}, file: { description: "X." } })).settings?.model, "m3");
  assert.equal((await first(t, { project: { model: "m4" }, user: { model: "m5" } })).settings?.model, "m4");
  assert.equal((await first(t, { user: { model: "m5" } })).settings?.model, "m5");
  assert.equal((await first(t, {})).settings?.model, undefined);
});

test("effort: the step, then the agent file, the workflow, the project and the user, and --set above them all", async (t) => {
  const all: Layers = { step: { effort: "low" }, file: { effort: "medium" }, workflow: { effort: "high" }, project: { effort: "xhigh" }, user: { effort: "max" } };
  assert.equal((await first(t, { ...all, sets: ["effort=max"] })).settings?.effort, "max");
  assert.equal((await first(t, all)).settings?.effort, "low");
  assert.equal((await first(t, { ...all, step: {} })).settings?.effort, "medium");
  assert.equal((await first(t, { ...all, step: {}, file: { description: "X." } })).settings?.effort, "high");
  assert.equal((await first(t, { project: { effort: "xhigh" }, user: { effort: "max" } })).settings?.effort, "xhigh");
  assert.equal((await first(t, { user: { effort: "max" } })).settings?.effort, "max");
});

test("harness: the agent file's beats every layer, then the step, the workflow, the project, the user, and claude", async (t) => {
  assert.equal((await first(t, { file: { harness: "codex" }, workflow: { harness: "claude" }, user: { harness: "claude" } })).settings?.harness, "codex");
  const all: Layers = { step: { harness: "codex" }, workflow: { harness: "claude" }, project: { harness: "codex" }, user: { harness: "claude" } };
  assert.equal((await first(t, all)).settings?.harness, "codex");
  assert.equal((await first(t, { ...all, step: {} })).settings?.harness, "claude");
  assert.equal((await first(t, { project: { harness: "codex" }, user: { harness: "claude" } })).settings?.harness, "codex");
  assert.equal((await first(t, { user: { harness: "codex" } })).settings?.harness, "codex");
  assert.equal((await first(t, {})).settings?.harness, "claude");
});

test("a step that sets another harness than its agent file names is a problem", async (t) => {
  const { problems } = await first(t, { step: { harness: "codex" }, file: { harness: "claude" } });
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /^Step a sets the harness codex, and its agent file .*x\.md names Claude Code\. A step runs its agent file on the program the file names\.$/);
  assert.deepEqual((await first(t, { step: { harness: "claude" }, file: { harness: "claude" } })).problems, []);
});

test("--set harness= moves a step whose agent file names no harness, and is refused for one that names one", async (t) => {
  const asked: Asked[] = [];
  const moved = await first(t, { file: { description: "X." }, sets: ["harness=codex"] }, fixedOffers(asked));
  assert.deepEqual(moved.problems, []);
  assert.equal(moved.settings?.harness, "codex");
  assert.deepEqual(asked, [{ claude: "ready", codex: "ready" }]);
  const refused = await first(t, { file: { harness: "claude" }, sets: ["a.harness=codex"] });
  assert.equal(refused.problems.length, 1);
  assert.match(refused.problems[0]!, /^--set a\.harness=codex: the step a runs the agent file .*x\.md, which names Claude Code\. Only a step whose agent file names no harness takes a harness\.$/);
});

test("--set is refused in the words of the old --set, with steps in place of members", async (t) => {
  const set = async (sets: string[]) => (await first(t, { sets }, fixedOffers())).problems;
  assert.deepEqual(await set(["opus"]), ["--set opus: write it as [<step>.]<key>=<value>, where the key is model, effort or harness."]);
  assert.deepEqual(await set(["b.model=opus"]), ["--set b.model=opus: the run has no step b that a --set can name. The steps a --set can name: a."]);
  assert.deepEqual(await set(["a.colour=red"]), ["--set a.colour=red: colour is not a setting. Set model, effort or harness."]);
  assert.deepEqual(await set(["harness=gemini"]), ["--set harness=gemini: there is no harness gemini. The harnesses are claude and codex."]);
  assert.deepEqual(await set(["effort=extreme"]), ["--set effort=extreme: Claude Code has no effort extreme. It takes low, medium, high, xhigh, max."]);
  assert.deepEqual(await set(["model=gpt-9"]), ["--set model=gpt-9: Claude Code has no model gpt-9. It lists: default, sonnet, opus, haiku."]);
  assert.deepEqual(await set(["model=claude-opus-4-1"]), []);
  assert.deepEqual(await set(["harness=codex", "model=gpt-5.5"]), []);
});

test("a --set harness= to a program that is not ready names the ones that are", async (t) => {
  const offers = async (): Promise<Offers> => ({ claude: {}, codex: { problem: "codex is not on the PATH." } });
  const { problems } = await first(t, { sets: ["harness=codex"] }, offers);
  assert.deepEqual(problems, ["--set harness=codex: Codex is not ready on this machine: codex is not on the PATH. Ready: claude."]);
});

test("--set with no step sets every agent step of the run's own workflow, branches included, and no nested one", async (t) => {
  const files = {
    ".sous/workflows/w.yaml": "steps:\n  - id: a\n    prompt: Do a.\n  - id: r\n    parallel:\n      - { id: x, prompt: Do x. }\n      - { id: y, run: echo y }\n  - id: n\n    workflow: inner\n",
    ".sous/workflows/inner.yaml": "steps:\n  - id: i\n    prompt: Do i.\n",
  };
  const project = folder(t, files);
  const home = homePaths(folder(t));
  const { plan, problems } = await resolvePlan({ workflow: "w", inputs: {}, project, home, offers: noModels, sets: ["model=m9"] });
  assert.deepEqual(problems, []);
  const [a, r, n] = plan!.steps as [AgentStep, ParallelStep, WorkflowStep];
  assert.equal(a.settings.model, "m9");
  assert.equal((r.branches[0]!.plan.steps[0] as AgentStep).settings.model, "m9");
  assert.equal((n.plan.steps[0] as AgentStep).settings.model, undefined);
  const branch = await resolvePlan({ workflow: "w", inputs: {}, project, home, offers: noModels, sets: ["r.model=m8"] });
  assert.equal(((branch.plan!.steps[1] as ParallelStep).branches[0]!.plan.steps[0] as AgentStep).settings.model, "m8");
  assert.equal((branch.plan!.steps[0] as AgentStep).settings.model, undefined);
  const nested = await resolvePlan({ workflow: "w", inputs: {}, project, home, offers: noModels, sets: ["n.model=m8"] });
  assert.deepEqual(nested.problems, ["--set n.model=m8: the run has no step n that a --set can name. The steps a --set can name: a and r."]);
});

test("agent: the step, then the workflow, the project and the user", async (t) => {
  const all: Layers = { step: { agent: "x2" }, workflow: { agent: "x3" }, project: { agent: "x4" }, user: { agent: "x2" } };
  assert.equal((await first(t, all)).settings?.agent, "x2");
  assert.equal((await first(t, { ...all, step: {} })).settings?.agent, "x3");
  assert.equal((await first(t, { project: { agent: "x4" }, user: { agent: "x2" } })).settings?.agent, "x4");
  assert.equal((await first(t, { user: { agent: "x3" } })).settings?.agent, "x3");
  const plain = await first(t, {});
  assert.equal(plain.settings?.agent, undefined);
  assert.equal(plain.settings?.agentFile, undefined);
});

test("helpers: the step, then the workflow, the project and the user, else on with 8 and 2", async (t) => {
  const all: Layers = { step: { helpers: "off" }, workflow: { helpers: { mode: "ask", max: 3 } }, project: { helpers: { depth: 1 } }, user: { helpers: "off" } };
  assert.deepEqual((await first(t, all)).helpers, { mode: "off", max: 8, depth: 2 });
  assert.deepEqual((await first(t, { ...all, step: {} })).helpers, { mode: "ask", max: 3, depth: 2 });
  assert.deepEqual((await first(t, { project: { helpers: { depth: 1 } }, user: { helpers: "off" } })).helpers, { mode: "on", max: 8, depth: 1 });
  assert.deepEqual((await first(t, { user: { helpers: "ask" } })).helpers, { mode: "ask", max: 8, depth: 2 });
  assert.deepEqual((await first(t, {})).helpers, { mode: "on", max: 8, depth: 2 });
});

test("skills, MCP servers and tools add up across the layers, the higher layer wins a server, and false drops one", async (t) => {
  const { settings, problems } = await first(t, {
    step: { skills: ["s1"], mcp_servers: { gone: false, docs: { url: "https://step.example.com" } }, tools: { deny: ["WebFetch"] } },
    file: { skills: ["s2", "s1"], mcp_servers: { linear: { command: "npx", args: ["-y", "@linear/mcp"], env: { KEY: "${KEY}" } } }, tools: { allow: ["Bash"] } },
    workflow: { skills: ["s3"], mcp_servers: { gone: { command: "gone" } }, tools: { allow: ["Read"], deny: ["WebSearch"] } },
    project: { mcp_servers: { docs: { url: "https://project.example.com", headers: { Authorization: "Bearer ${TOKEN}" } } } },
    user: { skills: ["s4"], tools: { allow: ["Bash"] } },
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(settings?.skills, ["s1", "s2", "s3", "s4"]);
  assert.deepEqual(settings?.mcpServers, [
    { name: "docs", type: "http", url: "https://step.example.com" },
    { name: "linear", type: "stdio", command: "npx", args: ["-y", "@linear/mcp"], env: { KEY: "${KEY}" } },
  ]);
  assert.deepEqual(settings?.tools, { allow: ["Bash", "Read"], deny: ["WebFetch", "WebSearch"] });
});

test("a nested workflow takes its own defaults, then the project's and the user's, and not those of the workflow above", async (t) => {
  const files = {
    ".sous/workflows/w.yaml": "defaults: { model: top, effort: low }\nsteps:\n  - id: n\n    workflow: inner\n",
    ".sous/workflows/inner.yaml": "defaults: { model: inner }\nsteps:\n  - id: i\n    prompt: Do i.\n",
    ".sous/config.json": JSON.stringify({ defaults: { effort: "high", skills: ["p"] } }),
  };
  const project = folder(t, files);
  const home = homePaths(folder(t));
  writeFileSync(home.config, JSON.stringify({ defaults: { skills: ["u"] } }));
  const { plan, problems } = await resolvePlan({ workflow: "w", inputs: {}, project, home, offers: noModels });
  assert.deepEqual(problems, []);
  const inner = (plan!.steps[0] as WorkflowStep).plan.steps[0] as AgentStep;
  assert.equal(inner.settings.model, "inner");
  assert.equal(inner.settings.effort, "high");
  assert.deepEqual(inner.settings.skills, ["p", "u"]);
});

test("a user config.json with a wrong default is a problem of the plan", async (t) => {
  const project = folder(t, { ".sous/workflows/w.yaml": "steps:\n  - id: a\n    prompt: Do a.\n" });
  const home = homePaths(folder(t));
  writeFileSync(home.config, JSON.stringify({ defaults: { modle: "x" } }));
  const { problems } = await resolvePlan({ workflow: "w", inputs: {}, project, home, offers: noModels });
  assert.deepEqual(problems, [`defaults in ${home.config} has the key modle, which is not one of agent, harness, model, effort, skills, mcp_servers, tools, helpers and secrets.`]);
});

test("--overseer: the agent is found as a step's, its file's settings over the layers below it, and an agent with no file is a problem", async (t) => {
  const project = folder(t, {
    ".sous/workflows/w.yaml": 'defaults: {"model":"m3","effort":"low"}\nsteps:\n  - {"id":"a","prompt":"Do a.","model":"m1","effort":"high"}\n',
    ".sous/agents/boss.md": '---\n{"model":"m2"}\n---\nYou oversee.\n',
    ".sous/agents/plain.md": "---\ndescription: A plain agent.\n---\nYou are plain.\n",
    ".sous/config.json": JSON.stringify({ defaults: { model: "m4" } }),
  });
  const home = homePaths(folder(t));
  const resolve = (overseer: string, sets: string[] = []) => resolvePlan({ workflow: "w", inputs: {}, project, home, offers: noModels, overseer, sets });

  const boss = await resolve("boss", ["model=m0"]);
  assert.deepEqual(boss.problems, []);
  const { avatar, ...settings } = boss.overseer!;
  assert.deepEqual(settings, { agent: "boss", agentFile: join(project, ".sous/agents/boss.md"), harness: "claude", model: "m2", effort: "low", instructions: "You oversee." });
  assert.equal(typeof avatar.shape, "string");
  assert.equal((boss.plan!.steps[0] as AgentStep).settings.model, "m0", "a --set reaches the steps and not the overseer");
  assert.equal((await resolve("plain")).overseer!.model, "m3", "the workflow's defaults come below the agent file");

  const prompt = await resolvePlan({ prompt: "Do it.", project, home, offers: noModels, overseer: "plain" });
  assert.equal(prompt.overseer!.model, "m4", "a run of a prompt has no workflow defaults, so the project's apply");

  const nobody = await resolve("nobody");
  assert.deepEqual(nobody.problems, [`The overseer agent nobody has no file. sous looks for it in .sous/agents, ${home.agents}, and the agents folders of Claude Code and Codex.`]);
  assert.equal(nobody.plan, undefined);
});
