// Stage 2 of docs/features/dynamic-workflows/DESIGN.md, section 5.3: one grammar serves `set` on
// start and --set on sous run and sous resume, [<member>.]<key>=<value>, with the keys model, effort
// and harness. sous reads harness first, then checks model and effort against that harness: an
// effort against the program's levels, a model against the list the program gives. On Claude Code a
// name that starts with claude- passes, and a list sous cannot read skips the check.

import type { Harness } from "@sous-run/harnesses";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Usage } from "../src/errors.js";
import { applySettings, offerReader, programsAsked, readSettings, type Offers } from "../src/settings.js";
import type { ResolvedAgent } from "../src/store.js";
import { DONE, type Team } from "../src/workflow.js";

const REVIEWER_FILE = "/Users/a/shop/.claude/agents/reviewer.md";

/** A team of the members named, each handing to done, the first one starting. */
function teamOf(...names: string[]): Team {
  return { start: names[0]!, members: Object.fromEntries(names.map((name) => [name, { fresh: false, to: { [DONE]: {} }, next: DONE }])) };
}

/** builder, a plain session, and reviewer, a Claude Code agent file. */
const pair = () => ({ team: teamOf("builder", "reviewer"), agents: { builder: { program: "claude" }, reviewer: { program: "claude", file: REVIEWER_FILE } } as Record<string, ResolvedAgent> });

/** One plain Codex session, as a member with no agent file and a codex harness resolves. */
const codexOne = () => ({ team: teamOf("builder"), agents: { builder: { program: "codex" } } as Record<string, ResolvedAgent> });

const OFFERS: Offers = { claude: { models: ["default", "sonnet", "opus", "haiku"] }, codex: { models: ["gpt-6", "gpt-6-luna"] } };

/** The text of the Usage readSettings throws. */
function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Usage, `a Usage, not ${String(error)}`);
    return error.message;
  }
  return "nothing was refused";
}

test("a setting reads as [<member>.]<key>=<value>, and its value may hold dots and equals signs", () => {
  const { team, agents } = pair();
  assert.deepEqual(readSettings(["builder.model=gpt-6.1-mini", "builder.effort=high", "builder.harness=codex"], team, agents, { by: "run", offers: { claude: {}, codex: {} } }), [
    { member: "builder", key: "model", value: "gpt-6.1-mini" },
    { member: "builder", key: "effort", value: "high" },
    { member: "builder", key: "harness", value: "codex" },
  ]);
  assert.deepEqual(readSettings(["model=a=b"], teamOf("agent"), { agent: { program: "claude" } }, { by: "run", offers: {} }), [{ member: "agent", key: "model", value: "a=b" }]);
});

test("the form with no member sets the one member, and leaves out the members sous added", () => {
  const team = teamOf("agent", "setup", "overseer");
  const agents: Record<string, ResolvedAgent> = { agent: { program: "claude" }, setup: { program: "claude", file: "/p/.claude/agents/setup.md" }, overseer: { program: "claude", file: "/p/.claude/agents/lead.md" } };
  assert.deepEqual(readSettings(["model=opus", "effort=low"], team, agents, { by: "run", offers: OFFERS, added: ["setup", "overseer"] }), [
    { member: "agent", key: "model", value: "opus" },
    { member: "agent", key: "effort", value: "low" },
  ]);
  assert.equal(
    refusal(() => readSettings(["model=opus"], team, agents, { by: "run", offers: OFFERS, added: ["overseer"] })),
    "--set model=opus: the run has 2 members, so name one, such as agent.model=opus. Its members: agent, setup.",
  );
});

test("each wrong setting is refused with its text, which starts with set on start and --set on sous run", () => {
  const notReady: Offers = { claude: OFFERS.claude!, codex: { problem: "Codex is not installed: no codex program on PATH or in /Users/a/.local/bin." } };
  const cases: Array<[string, () => ReturnType<typeof pair>, Offers, string]> = [
    ["builder=opus", pair, OFFERS, "builder=opus: write it as [<member>.]<key>=<value>, where the key is model, effort or harness."],
    ["opus", pair, OFFERS, "opus: write it as [<member>.]<key>=<value>, where the key is model, effort or harness."],
    ["builder.model.name=opus", pair, OFFERS, "builder.model.name=opus: write it as [<member>.]<key>=<value>, where the key is model, effort or harness."],
    ["reviwer.model=opus", pair, OFFERS, "reviwer.model=opus: the helper has no member reviwer. Its members: builder, reviewer."],
    ["model=opus", pair, OFFERS, "model=opus: the helper has 2 members, so name one, such as builder.model=opus. Its members: builder, reviewer."],
    ["builder.temperature=1", pair, OFFERS, "builder.temperature=1: temperature is not a setting. Set model, effort or harness."],
    ["temperature=1", codexOne, OFFERS, "temperature=1: temperature is not a setting. Set model, effort or harness."],
    ["model=gpt-5", codexOne, OFFERS, "model=gpt-5: Codex has no model gpt-5. It lists: gpt-6, gpt-6-luna."],
    ["effort=max", codexOne, OFFERS, "effort=max: Codex has no effort max. It takes none, minimal, low, medium, high, xhigh."],
    ["builder.effort=none", pair, OFFERS, "builder.effort=none: Claude Code has no effort none. It takes low, medium, high, xhigh, max."],
    ["builder.harness=gemini", pair, OFFERS, "builder.harness=gemini: there is no harness gemini. The harnesses are claude and codex."],
    [
      "builder.harness=codex",
      pair,
      notReady,
      "builder.harness=codex: Codex is not ready on this machine: Codex is not installed: no codex program on PATH or in /Users/a/.local/bin. Ready: claude.",
    ],
    [
      "reviewer.harness=codex",
      pair,
      OFFERS,
      `reviewer.harness=codex: reviewer is the agent file ${REVIEWER_FILE}, which runs on Claude Code. Only a member with no agent file takes a harness.`,
    ],
  ];
  for (const [set, made, offers, text] of cases) {
    const helper = made();
    assert.equal(
      refusal(() => readSettings([set], helper.team, helper.agents, { by: "start", offers })),
      `set ${text}`,
      `set ${set} on start`,
    );
    const run = made();
    assert.equal(
      refusal(() => readSettings([set], run.team, run.agents, { by: "run", offers })),
      `--set ${text.replace("the helper", "the run")}`,
      `--set ${set} on sous run`,
    );
  }
});

test("no program is ready, and a harness set names none", () => {
  const { team, agents } = pair();
  const offers: Offers = { claude: { problem: "Claude Code is not installed." }, codex: { problem: "Codex is not installed." } };
  assert.equal(
    refusal(() => readSettings(["builder.harness=codex"], team, agents, { by: "start", offers })),
    "set builder.harness=codex: Codex is not ready on this machine: Codex is not installed. Ready: none.",
  );
});

test("a model and an effort are checked against the harness the same call sets, whatever their order", () => {
  const { team, agents } = pair();
  assert.deepEqual(
    readSettings(["builder.model=gpt-6-luna", "builder.effort=minimal", "builder.harness=codex"], team, agents, { by: "start", offers: OFFERS }).map((setting) => setting.value),
    ["gpt-6-luna", "minimal", "codex"],
  );
  assert.equal(
    refusal(() => readSettings(["builder.harness=codex", "builder.model=opus"], team, agents, { by: "start", offers: OFFERS })),
    "set builder.model=opus: Codex has no model opus. It lists: gpt-6, gpt-6-luna.",
  );
  assert.equal(
    refusal(() => readSettings(["builder.effort=max", "builder.harness=codex"], team, agents, { by: "start", offers: OFFERS })),
    "set builder.effort=max: Codex has no effort max. It takes none, minimal, low, medium, high, xhigh.",
  );
});

test("on Claude Code a model whose name starts with claude- passes, and on Codex it does not", () => {
  const { team, agents } = pair();
  assert.deepEqual(readSettings(["builder.model=claude-opus-4-5"], team, agents, { by: "start", offers: OFFERS }), [{ member: "builder", key: "model", value: "claude-opus-4-5" }]);
  assert.equal(
    refusal(() => readSettings(["builder.model=gpt-6"], team, agents, { by: "start", offers: OFFERS })),
    "set builder.model=gpt-6: Claude Code has no model gpt-6. It lists: default, sonnet, opus, haiku.",
  );
  const codex = codexOne();
  assert.equal(
    refusal(() => readSettings(["model=claude-opus-4-5"], codex.team, codex.agents, { by: "start", offers: OFFERS })),
    "set model=claude-opus-4-5: Codex has no model claude-opus-4-5. It lists: gpt-6, gpt-6-luna.",
  );
});

test("a list sous cannot read skips the model check, and the effort check still holds", () => {
  const unread: Offers[] = [{}, { codex: {} }, { codex: { problem: "Codex is not logged in." } }];
  for (const offers of unread) {
    const { team, agents } = codexOne();
    assert.deepEqual(readSettings(["model=gpt-hidden"], team, agents, { by: "start", offers }), [{ member: "builder", key: "model", value: "gpt-hidden" }], JSON.stringify(offers));
    assert.equal(
      refusal(() => readSettings(["effort=max"], team, agents, { by: "start", offers })),
      "set effort=max: Codex has no effort max. It takes none, minimal, low, medium, high, xhigh.",
      JSON.stringify(offers),
    );
  }
});

test("sous resume refuses a harness, and takes a model and an effort", () => {
  const team = teamOf("agent");
  const agents: Record<string, ResolvedAgent> = { agent: { program: "claude" } };
  assert.equal(
    refusal(() => readSettings(["agent.harness=codex"], team, agents, { by: "resume", offers: OFFERS })),
    "--set agent.harness=codex: a session cannot move to another program, so sous resume takes model and effort only.",
  );
  assert.equal(
    refusal(() => readSettings(["harness=gemini"], team, agents, { by: "resume", offers: OFFERS })),
    "--set harness=gemini: a session cannot move to another program, so sous resume takes model and effort only.",
  );
  assert.deepEqual(readSettings(["model=opus", "agent.effort=max"], team, agents, { by: "resume", offers: OFFERS }), [
    { member: "agent", key: "model", value: "opus" },
    { member: "agent", key: "effort", value: "max" },
  ]);
});

test("applySettings writes each member's key, and a harness also the program of its plain session", () => {
  const { team, agents } = pair();
  applySettings(team, agents, [
    { member: "builder", key: "harness", value: "codex" },
    { member: "builder", key: "model", value: "gpt-6" },
    { member: "reviewer", key: "effort", value: "low" },
  ]);
  assert.deepEqual(team.members.builder, { fresh: false, to: { [DONE]: {} }, next: DONE, harness: "codex", model: "gpt-6" });
  assert.deepEqual(team.members.reviewer, { fresh: false, to: { [DONE]: {} }, next: DONE, effort: "low" });
  assert.deepEqual(agents, { builder: { program: "codex" }, reviewer: { program: "claude", file: REVIEWER_FILE } });
});

/** A harness that answers find, version and models as given, and counts each models call. */
function stub(id: "claude" | "codex", answers: { problem?: string; versionProblem?: string; models?: string[] }, counts: Record<string, number>): Harness {
  return {
    id,
    find: () => (answers.problem === undefined ? { path: `/bin/${id}`, skipped: [] } : { problem: answers.problem, skipped: [] }),
    version: async () => (answers.versionProblem === undefined ? { version: "1.0.0" } : { problem: answers.versionProblem }),
    async models() {
      counts[id] = (counts[id] ?? 0) + 1;
      if (answers.models === undefined) throw new Error("The list did not come.");
      return answers.models;
    },
  } as unknown as Harness;
}

test("programsAsked asks no program for an effort, whether each is ready for a harness, and the list for a model", () => {
  const { team, agents } = pair();
  assert.deepEqual(programsAsked(["builder.effort=low"], team, agents, { by: "start" }), {});
  assert.deepEqual(programsAsked(["builder.harness=codex"], team, agents, { by: "start" }), { claude: "ready", codex: "ready" });
  assert.deepEqual(programsAsked(["builder.model=opus"], team, agents, { by: "start" }), { claude: "models" });
  assert.deepEqual(programsAsked(["builder.model=gpt-6", "builder.harness=codex"], team, agents, { by: "start" }), { claude: "ready", codex: "models" });
  assert.equal(
    refusal(() => programsAsked(["builder.temperature=1"], team, agents, { by: "start" })),
    "set builder.temperature=1: temperature is not a setting. Set model, effort or harness.",
  );
});

test("offerReader reads no program when none is asked", async () => {
  const counts: Record<string, number> = {};
  let made = 0;
  const offers = offerReader((program) => {
    made++;
    return stub(program, { models: ["m"] }, counts);
  });
  assert.deepEqual(await offers({}), {});
  assert.equal(made, 0);
});

test("offerReader gives each asked program's problem or list, an empty offer for a list it cannot read, and reads a list once", async () => {
  const counts: Record<string, number> = {};
  const ready = offerReader((program) => stub(program, program === "claude" ? { models: ["opus", "haiku"] } : { problem: "Codex is not installed." }, counts));
  assert.deepEqual(await ready({ claude: "models", codex: "models" }), { claude: { models: ["opus", "haiku"] }, codex: { problem: "Codex is not installed." } });
  assert.deepEqual(await ready({ claude: "models", codex: "ready" }), { claude: { models: ["opus", "haiku"] }, codex: { problem: "Codex is not installed." } });
  assert.deepEqual(await ready({ claude: "ready" }), { claude: {} });
  assert.deepEqual({ ...counts }, { claude: 1 }, "the claude list was read once, and codex, not ready, never");

  const unreadable = offerReader((program) => stub(program, program === "claude" ? { versionProblem: "Claude Code 1.0.0 is too old." } : {}, counts));
  assert.deepEqual(await unreadable({ claude: "models", codex: "models" }), { claude: { problem: "Claude Code 1.0.0 is too old." }, codex: {} });
  assert.deepEqual(await unreadable({ claude: "models", codex: "models" }), { claude: { problem: "Claude Code 1.0.0 is too old." }, codex: {} });
  assert.equal(counts.codex, 2, "a list that did not come is read again the next time");
});
