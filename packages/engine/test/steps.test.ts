// The steps module. The first part runs the real adapters against the fake programs in
// test/fakes. The second part gives a runner of its own, as a test or the dry run does, and
// checks what the module plans before a step runs. Some tests moved here from sous's runner and
// programs tests.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Type } from "typebox";
import type { Account } from "@sous-run/harnesses";
import type { AgentResultProvenance, AgentUsage, StepRequest } from "../src/steps/agent-run.js";
import type { StepAsk } from "../src/steps/agent-runner.js";
import type { AgentSessionRef } from "../src/workflow-result.js";
import { lookupAgents, lookupMcpServers } from "../src/agents.js";
import { WorkflowError, WorkflowErrorCode } from "../src/errors.js";
import { createSteps, type StepsOptions } from "../src/steps/steps.js";
import { CONTINUE_PROMPT } from "../src/turns/status.js";
import { runWorkflow } from "../src/workflow.js";
import { waitUntil } from "./helpers/async.js";
import { write } from "./helpers/files.js";
import { wentOn } from "./helpers/fake-steps.js";

const FAKES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fakes");
const temp = (name: string) => mkdtempSync(join(tmpdir(), `engine-${name}-`));
delete process.env.FAKE_VERSION;
// The fakes log which login variables a step got. Start from none, whatever the shell sets.
for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[name];

/** One line of the fakes' request log. */
interface LogLine {
  program: string;
  model: string | null;
  effort: string | null;
  /** The program's process id. Turns with the same pid ran in one program. */
  pid: number;
  sessionId: string;
  resume: boolean;
  prompt: string;
  /** The text blocks or items of the user message, when it had more than one. */
  texts?: string[];
  schema?: unknown;
  login: string[];
  appendSystemPrompt?: string | null;
  developerInstructions?: string | null;
  allowedTools?: string[];
  disallowedTools?: string[];
  tools?: string[] | null;
  mcpServers: Array<{ name: string }>;
  images?: Array<{ mimeType: string | null; data: string | null }>;
}

/** A folder with the fakes' log and rules, a project and an account folder per program. */
function fakePlace(rules: object[] = []) {
  const dir = temp("steps");
  const cwd = join(dir, "project");
  mkdirSync(cwd);
  const accounts: Record<"claude" | "codex", Account> = { claude: { folder: join(dir, "claude-home") }, codex: { folder: join(dir, "codex-home") } };
  for (const account of Object.values(accounts)) mkdirSync(account.folder!);
  const log = join(dir, "fake.log");
  const rulesFile = join(dir, "rules.json");
  writeFileSync(rulesFile, JSON.stringify(rules));
  // The adapters pass the caller's environment on, so the fakes read these.
  process.env.FAKE_LOG = log;
  process.env.FAKE_RULES = rulesFile;
  return {
    dir,
    cwd,
    accounts,
    gate: (name: string) => writeFileSync(join(dir, name), ""),
    lines: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as LogLine) : []),
  };
}

const onFakes = (place: ReturnType<typeof fakePlace>, extra: Partial<StepsOptions> = {}): StepsOptions => ({
  cwd: place.cwd,
  programs: (harness) => ({ path: join(FAKES, harness), env: {} }),
  accounts: place.accounts,
  ...extra,
});

/** The request the engine sends: it asks the steps module for the step's route first. */
function routed(steps: ReturnType<typeof createSteps>, ask: StepAsk, fields: Omit<StepRequest, "route"> = {}): StepRequest {
  const route = steps.route(ask);
  return { label: ask.label, ...fields, ...(route.requested === undefined ? {} : { model: route.requested }), route };
}

const RESETS_AT = 1_900_000_000;
const RESET_ISO = new Date(RESETS_AT * 1000).toISOString();

describe("steps on the fake programs", () => {
  it("runs a Claude Code step and a Codex step, each on its program, found once", async () => {
    const place = fakePlace();
    const found: string[] = [];
    const models: string[] = [];
    const sessions: AgentSessionRef[] = [];
    const usage: AgentUsage[] = [];
    const steps = createSteps(onFakes(place, { onProgram: ({ program, path, version }) => found.push(`${program} ${path} ${version}`) }));
    try {
      const common = { onModelResolved: (id: string) => models.push(id), onSessionOpen: (ref: AgentSessionRef) => sessions.push(ref), onUsage: (u: AgentUsage) => usage.push(u) };
      assert.equal(await steps.run("hello", routed(steps, { label: "a", model: "claude/haiku" }, { instructions: "Answer CLAUDE.", ...common })), "Fake claude answer.");
      assert.equal(await steps.run("again", routed(steps, { label: "b", model: "claude/haiku" }, common)), "Fake claude answer.");
      assert.equal(await steps.run("hi", routed(steps, { label: "c", model: "codex/gpt-6.1-sol", effort: "low" }, { instructions: "Answer CODEX.", ...common })), "Fake codex answer.");
    } finally {
      await steps.dispose();
    }
    assert.deepEqual(found, [`claude ${join(FAKES, "claude")} 2.1.330`, `codex ${join(FAKES, "codex")} 0.169.0`]);
    assert.deepEqual(models, ["claude/haiku", "claude/haiku", "codex/gpt-6.1-sol"]);
    // Each step reports its session at open, marked not delivered, and again once the program has the prompt.
    assert.deepEqual(sessions.map((ref) => [ref.backendId, ref.cwd, ref.model, ref.delivered]), [
      ["claude", place.cwd, "claude/haiku", false],
      ["claude", place.cwd, "claude/haiku", undefined],
      ["claude", place.cwd, "claude/haiku", false],
      ["claude", place.cwd, "claude/haiku", undefined],
      ["codex", place.cwd, "codex/gpt-6.1-sol", false],
      ["codex", place.cwd, "codex/gpt-6.1-sol", undefined],
    ]);
    assert.equal(usage.length, 3);
    assert.ok(usage.every((u) => u.total > 0));
    const [claude, , codex] = place.lines();
    assert.deepEqual([claude?.program, claude?.model], ["claude", "haiku"]);
    assert.deepEqual([codex?.program, codex?.model, codex?.effort], ["codex", "gpt-6.1-sol", "low"]);
    // Instructions go to the system prompt on Claude Code and to developerInstructions on Codex.
    assert.match(claude?.appendSystemPrompt ?? "", /Answer CLAUDE\./);
    assert.doesNotMatch(claude?.prompt ?? "", /Answer CLAUDE\./);
    assert.match(codex?.developerInstructions ?? "", /Answer CODEX\./);
    // Each step runs as its account, and the caller's own environment stays as it was.
    assert.deepEqual(claude?.login, ["CLAUDE_CONFIG_DIR"]);
    assert.deepEqual(codex?.login, ["CODEX_HOME"]);
  });

  it("runs a step as a named login, by variable name only", async () => {
    const place = fakePlace();
    const steps = createSteps(onFakes(place, { accounts: { claude: { ...place.accounts.claude, token: "token-value", named: true } } }));
    try {
      await steps.run("hello", routed(steps, { label: "a", model: "claude/haiku" }));
    } finally {
      await steps.dispose();
    }
    assert.deepEqual(place.lines()[0]?.login, ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"]);
    assert.equal(process.env.CLAUDE_CODE_OAUTH_TOKEN === "token-value", false, "the worker's environment is left alone");
  });

  it("hands the agent's tool lists to Claude Code", async () => {
    const place = fakePlace();
    write(
      join(place.cwd, ".rulesync", "subagents", "tester.md"),
      '---\nname: tester\ndescription: tests\nclaudecode:\n  tools: ["Read", "Bash(npm test)", "mcp__linear__list_issues"]\n  disallowedTools: ["Edit", "Write"]\n---\nTest it.\n',
    );
    const home = join(place.dir, "home");
    const env = { CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex"), XDG_CONFIG_HOME: join(home, ".config") };
    const agents = lookupAgents({ projectDir: place.cwd, rulesyncGlobal: join(place.dir, "aiglobal"), defaultHarness: "claude", env });
    const steps = createSteps(onFakes(place, { agents }));
    try {
      await steps.run("hello", routed(steps, { label: "a", model: "claude/haiku", agentType: "tester" }, { ask: false }));
      // Every step may ask the person, so the program's own question tool joins its list.
      await steps.run("hello", routed(steps, { label: "b", model: "claude/haiku", agentType: "tester" }));
    } finally {
      await steps.dispose();
    }
    const [line, asking] = place.lines();
    assert.deepEqual(line?.tools, ["Read", "Bash"]);
    assert.deepEqual(line?.allowedTools, ["Read", "Bash(npm test)", "mcp__linear__list_issues"]);
    assert.ok(["Edit", "Write"].every((tool) => line?.disallowedTools?.includes(tool)));
    assert.deepEqual(asking?.tools, ["Read", "Bash", "AskUserQuestion"]);
    assert.ok(["Edit", "Write"].every((tool) => asking?.disallowedTools?.includes(tool)));
    assert.equal(asking?.disallowedTools?.includes("AskUserQuestion"), false);
  });

  it("counts only what a resumed Claude Code session adds to its cost", async () => {
    // Each fake turn costs 0.0012, and a resumed session reports its whole total so far: 0.0024 on
    // the first resume, 0.0036 on the second and 0.0048 on the third.
    const place = fakePlace([{ match: "city", times: 1, answer: { town: 1 } }]);
    const steps = createSteps(onFakes(place));
    const costs: number[] = [];
    const gauges: number[] = [];
    const counted = { onUsage: (u: AgentUsage) => costs.push(u.cost), onSessionCostGauge: (g: number) => gauges.push(g) };
    let first: AgentSessionRef | undefined;
    try {
      await steps.run("first", routed(steps, { label: "a", model: "claude/haiku" }, { onSessionOpen: (ref: AgentSessionRef) => (first ??= ref), ...counted }));
      const recorded = (costGauge: number) => ({ ...first!, costGauge });
      // A recorded total equal to the reading, a lower one, and a higher one, which means Claude Code
      // started the total over.
      for (const gauge of [0.0024, 0.0029, 0.005]) await steps.run("next", routed(steps, { label: "a", model: "claude/haiku" }, { continueFromSession: recorded(gauge), ...counted }));
      // A schema repair resumes the step's own session, so its reading holds the first turn's cost,
      // and the step counts each of its two turns once.
      await steps.run("name a city", routed(steps, { label: "b", model: "claude/haiku" }, { schema: Type.Object({ city: Type.String() }, { additionalProperties: false }), ...counted }));
    } finally {
      await steps.dispose();
    }
    assert.deepEqual(costs.map((cost) => Number(cost.toFixed(6))), [0.0012, 0, 0.0007, 0.0048, 0.0024]);
    assert.deepEqual(gauges.map((gauge) => Number(gauge.toFixed(6))), [0.0012, 0.0024, 0.0036, 0.0048, 0.0024]);
  });

  it("gives the program the model of an agent file that names its harness, without the harness", async () => {
    const place = fakePlace();
    write(join(place.cwd, ".claude", "agents", "nobash.md"), "---\nname: nobash\nmodel: claude/haiku\n---\n");
    write(join(place.cwd, ".codex", "agents", "fixer.toml"), 'name = "fixer"\ndescription = "Fixes"\ndeveloper_instructions = "Fix."\nmodel = "codex/gpt-6.1-sol"\n');
    const home = join(place.dir, "home");
    const env = { CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex"), XDG_CONFIG_HOME: join(home, ".config") };
    const agents = lookupAgents({ projectDir: place.cwd, rulesyncGlobal: join(place.dir, "aiglobal"), defaultHarness: "claude", env });
    const steps = createSteps(onFakes(place, { agents }));
    try {
      await steps.run("hi", routed(steps, { label: "a", agentType: "nobash" }));
      await steps.run("hi", routed(steps, { label: "b", agentType: "fixer" }));
    } finally {
      await steps.dispose();
    }
    assert.deepEqual(place.lines().map((line) => [line.program, line.model]), [["claude", "haiku"], ["codex", "gpt-6.1-sol"]]);
  });

  it("records the harness alone as the model of an agent that picks none", async () => {
    const place = fakePlace();
    write(join(place.cwd, ".rulesync", "subagents", "reviewer.md"), "---\nname: reviewer\ndescription: reviews\ntargets: [\"*\"]\n---\nAnswer CODEX.\n");
    const home = join(place.dir, "home");
    const env = { CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex"), XDG_CONFIG_HOME: join(home, ".config") };
    const agents = lookupAgents({ projectDir: place.cwd, rulesyncGlobal: join(place.dir, "aiglobal"), defaultHarness: "codex", env });
    const models: string[] = [];
    const sessions: AgentSessionRef[] = [];
    const steps = createSteps(onFakes(place, { agents }));
    try {
      await steps.run("hi", routed(steps, { label: "codex agent", agentType: "reviewer" }, { onModelResolved: (id: string) => models.push(id), onSessionOpen: (ref: AgentSessionRef) => sessions.push(ref) }));
    } finally {
      await steps.dispose();
    }
    assert.deepEqual(models, ["codex"]);
    assert.deepEqual([sessions[0]?.backendId, sessions[0]?.model], ["codex", undefined]);
    assert.equal(place.lines()[0]?.program, "codex");
  });

  it("reports once per step what its program could not do as asked, also when the step fails", async () => {
    const place = fakePlace([
      { match: "city", times: 1, answer: { town: 1 } },
      { match: "broken", fail: "server fell over" },
    ]);
    const reported: Array<{ label?: string; notes: string[] }> = [];
    const steps = createSteps(onFakes(place, { onNotes: (event) => reported.push(event) }));
    const schema = Type.Object({ city: Type.String() }, { additionalProperties: false });
    try {
      await steps.run("name a city", routed(steps, { label: "codex", model: "codex/gpt-6.1-sol", skills: ["review"] }, { schema }));
      await assert.rejects(steps.run("broken", routed(steps, { label: "claude", model: "claude/haiku" }, { mode: "careful" })));
      await steps.run("hello", routed(steps, { label: "plain", model: "claude/haiku" }));
    } finally {
      await steps.dispose();
    }
    // The Codex step took a repair turn, and both its turns said the same.
    assert.equal(place.lines().filter((line) => line.program === "codex").length, 2);
    assert.deepEqual(reported, [
      { label: "codex", notes: ["Codex gets no skills from a step, so review did not reach it."] },
      { label: "claude", notes: ["Claude Code has no permission mode careful, so the user's default stays."] },
    ]);
  });

  for (const harness of ["claude", "codex"] as const) {
    const model = harness === "claude" ? "claude/haiku" : "codex/gpt-6.1-sol";

    it(`repairs a ${harness} schema answer that does not fit, in the same session`, async () => {
      const place = fakePlace([{ match: "city", times: 1, answer: { town: 1 } }]);
      const steps = createSteps(onFakes(place));
      const schema = Type.Object({ city: Type.String() }, { additionalProperties: false });
      let value: unknown;
      try {
        value = await steps.run("name a city", routed(steps, { label: "a", model }, { schema }));
      } finally {
        await steps.dispose();
      }
      assert.equal(typeof (value as { city?: unknown }).city, "string");
      const [first, repair] = place.lines();
      assert.equal(place.lines().length, 2);
      // The repair turn goes on in the step's open program.
      assert.equal(wentOn(first, repair), "held");
      assert.equal(repair?.sessionId, first?.sessionId);
      // The repair turn asks with the report turn's words, and the schema again.
      assert.equal(repair?.prompt, "Report on the task you were given.");
      assert.ok(repair?.schema, "the repair turn carries the schema");
    });

    // Repair turns have no cap unless the step sets maxRepairs. This step sets 2.
    it(`gives up on a ${harness} schema answer that never fits after its maxRepairs repair turns`, async () => {
      const schema = Type.Object({ city: Type.String() }, { additionalProperties: false });
      const place = fakePlace([{ answer: { town: 1 } }]);
      const steps = createSteps(onFakes(place));
      try {
        await assert.rejects(steps.run("name a city", routed(steps, { label: "lbl", model }, { schema, limits: { maxRepairs: 2 } })), (error: unknown) => {
          assert.ok(error instanceof WorkflowError);
          assert.equal(error.code, WorkflowErrorCode.STEP_LIMIT);
          assert.match(error.message, /maxRepairs/);
          assert.equal(error.recoverable, false);
          assert.equal(error.agentLabel, "lbl");
          return true;
        });
      } finally {
        await steps.dispose();
      }
      // The first answer, then two repair turns, all in one session.
      assert.equal(place.lines().length, 3);
      assert.ok(place.lines().every((line) => line.sessionId === place.lines()[0]?.sessionId));
    });

    it(`sends a ${harness} step's images with its prompt, and refuses a bad one before it starts`, async () => {
      const place = fakePlace();
      const steps = createSteps(onFakes(place));
      const image = { data: "aGVsbG8=", mimeType: "image/png" };
      try {
        await steps.run("look", routed(steps, { label: "a", model }, { images: [image] }));
        await assert.rejects(steps.run("look", routed(steps, { label: "b", model }, { images: [{ data: "", mimeType: "image/png" }] })), (error: unknown) => {
          assert.ok(error instanceof WorkflowError);
          assert.equal(error.code, WorkflowErrorCode.SCRIPT_VALIDATION_ERROR);
          assert.match(error.message, /images\[0\]\.data must be a non-empty string/);
          return true;
        });
      } finally {
        await steps.dispose();
      }
      assert.equal(place.lines().length, 1, "the bad image never reaches the program");
      assert.equal(place.lines()[0]?.prompt, "look", "the prompt goes as written, with the images beside it");
      assert.deepEqual(place.lines()[0]?.images, [image]);
    });

    it(`pauses a ${harness} step at the usage limit, with its reset time`, async () => {
      const place = fakePlace([{ limit: { resetsAt: RESETS_AT } }]);
      const limits: string[] = [];
      const steps = createSteps(onFakes(place, { onLimit: ({ program, label }) => limits.push(`${program} ${label}`) }));
      try {
        await assert.rejects(steps.run("hello", routed(steps, { label: "a", model })), (error: unknown) => {
          assert.ok(error instanceof WorkflowError);
          assert.equal(error.code, WorkflowErrorCode.PROVIDER_USAGE_LIMIT);
          assert.equal(error.resetHint, `Resets at ${RESET_ISO}`);
          return true;
        });
      } finally {
        await steps.dispose();
      }
      assert.deepEqual(limits, [`${harness} a`]);
    });

    it(`fails a ${harness} step whose login is gone as AUTH_REQUIRED, so the run pauses for a login`, async () => {
      const place = fakePlace([{ auth: true }]);
      const steps = createSteps(onFakes(place));
      try {
        await assert.rejects(steps.run("hello", routed(steps, { label: "a", model })), (error: unknown) => {
          assert.ok(error instanceof WorkflowError);
          assert.equal(error.code, WorkflowErrorCode.AUTH_REQUIRED);
          assert.equal(error.recoverable, false);
          assert.equal(error.authContext?.backendId, harness);
          return true;
        });
      } finally {
        await steps.dispose();
      }
    });

    it(`stops a ${harness} step the engine aborts, after it reported its session`, async () => {
      const place = fakePlace([{ hold: "never" }]);
      const steps = createSteps(onFakes(place));
      const controller = new AbortController();
      const sessions: AgentSessionRef[] = [];
      try {
        const running = steps.run("hello", routed(steps, { label: "a", model }, { signal: controller.signal, onSessionOpen: (ref: AgentSessionRef) => sessions.push(ref) }));
        await waitUntil(() => place.lines().length === 1, "the program should receive the step", 10_000);
        controller.abort();
        await assert.rejects(running);
      } finally {
        await steps.dispose();
      }
      // The program had the prompt before the stop, so the second report drops the mark.
      const id = place.lines()[0]?.sessionId;
      assert.deepEqual(sessions.map((ref) => [ref.sessionId, ref.delivered]), [[id, false], [id, undefined]]);
    });

    it(`times out a ${harness} step as a failure a retry can fix`, async () => {
      const place = fakePlace([{ hold: "never" }]);
      const steps = createSteps(onFakes(place));
      try {
        await assert.rejects(steps.run("hello", routed(steps, { label: "slow", model, timeout: "500ms" })), (error: unknown) => {
          assert.ok(error instanceof WorkflowError);
          assert.match(error.message, /timed out after 1s/);
          assert.equal(error.recoverable, true);
          return true;
        });
      } finally {
        await steps.dispose();
      }
    });

    it(`fails a ${harness} step with an empty answer as a failure a retry can fix`, async () => {
      const place = fakePlace([{ answer: "  " }]);
      const steps = createSteps(onFakes(place));
      try {
        await assert.rejects(steps.run("hello", routed(steps, { label: "a", model })), (error: unknown) => {
          assert.ok(error instanceof WorkflowError);
          assert.equal(error.code, WorkflowErrorCode.AGENT_EMPTY_OUTPUT);
          assert.equal(error.recoverable, true);
          assert.equal(error.agentLabel, "a");
          return true;
        });
      } finally {
        await steps.dispose();
      }
    });

    it(`fails a ${harness} step its program failed, or that crashed, as a failure a retry can fix`, async () => {
      for (const rule of [{ fail: "server fell over" }, { exit: 3 }]) {
        const place = fakePlace([rule]);
        const steps = createSteps(onFakes(place));
        try {
          await assert.rejects(steps.run("hello", routed(steps, { label: "a", model })), (error: unknown) => {
            assert.ok(error instanceof WorkflowError);
            assert.equal(error.code, WorkflowErrorCode.AGENT_EXECUTION_ERROR);
            assert.equal(error.recoverable, true);
            assert.equal(error.agentLabel, "a");
            assert.match(error.message, "fail" in rule ? /server fell over/ : /fake crash/);
            return true;
          });
        } finally {
          await steps.dispose();
        }
      }
    });

    it(`fails a ${harness} step the model refused or cut off as a failure no retry fixes`, async () => {
      // Claude Code says so in its stop reason, Codex in the error of its failed turn.
      const cases =
        harness === "claude"
          ? [
              { rule: { stop: "refusal" }, message: /refused to answer/ },
              { rule: { stop: "max_tokens" }, message: /cut off/ },
            ]
          : [{ rule: { fail: "The input is too long.", errorInfo: "contextWindowExceeded" }, message: /too long/ }];
      for (const { rule, message } of cases) {
        const place = fakePlace([rule]);
        const steps = createSteps(onFakes(place));
        try {
          await assert.rejects(steps.run("hello", routed(steps, { label: "a", model })), (error: unknown) => {
            assert.ok(error instanceof WorkflowError);
            assert.equal(error.code, WorkflowErrorCode.AGENT_EXECUTION_ERROR);
            assert.equal(error.recoverable, false);
            assert.equal(error.agentLabel, "a");
            assert.match(error.message, message);
            return true;
          });
        } finally {
          await steps.dispose();
        }
        assert.equal(place.lines().length, 1);
      }
    });

    it(`continues a recorded ${harness} session, and runs fresh when it is gone`, async () => {
      const place = fakePlace();
      const steps = createSteps(onFakes(place));
      const provenance: AgentResultProvenance[] = [];
      let first: AgentSessionRef | undefined;
      const reports: Record<"second" | "third", AgentSessionRef[]> = { second: [], third: [] };
      try {
        await steps.run("first", routed(steps, { label: "a", model }, { onSessionOpen: (ref: AgentSessionRef) => (first ??= ref) }));
        assert.ok(first);
        // A journal from before the harnesses records only these three fields.
        const old = { sessionId: first.sessionId, backendId: first.backendId, cwd: first.cwd } as AgentSessionRef;
        await steps.run("second", routed(steps, { label: "a", model }, { continueFromSession: old, onResultProvenance: (p: AgentResultProvenance) => provenance.push(p), onSessionOpen: (ref: AgentSessionRef) => reports.second.push(ref) }));
        const gone = { ...old, sessionId: "00000000-0000-4000-8000-000000000000" };
        assert.equal(
          await steps.run("third", routed(steps, { label: "a", model }, { continueFromSession: gone, onResultProvenance: (p: AgentResultProvenance) => provenance.push(p), onSessionOpen: (ref: AgentSessionRef) => reports.third.push(ref) })),
          `Fake ${harness} answer.`,
        );
      } finally {
        await steps.dispose();
      }
      // The recorded session already holds the task. The fresh one holds it once the program has the prompt.
      assert.deepEqual(reports.second.map((ref) => [ref.sessionId, ref.delivered]), [[first!.sessionId, undefined]]);
      assert.deepEqual(reports.third.map((ref) => ref.delivered), [false, undefined]);
      assert.deepEqual(provenance, [
        { source: "live", continuation: { reattached: true, method: "resume" } },
        { source: "live", continuation: { reattached: false, reason: "reattach-failed" } },
      ]);
      const lines = place.lines();
      assert.deepEqual([lines[1]?.resume, lines[1]?.sessionId], [true, first!.sessionId]);
      assert.equal(lines.at(-1)?.resume, false);
      assert.notEqual(lines.at(-1)?.sessionId, first!.sessionId);
    });

    it(`stops a resumed later turn of a ${harness} session that is gone, and never runs it fresh`, async () => {
      const place = fakePlace();
      const steps = createSteps(onFakes(place));
      let first: AgentSessionRef | undefined;
      try {
        await steps.run("first", routed(steps, { label: "a", model }, { onSessionOpen: (ref: AgentSessionRef) => (first ??= ref) }));
        assert.ok(first);
        const gone = { ...first, sessionId: "00000000-0000-4000-8000-000000000000" };
        await assert.rejects(steps.run("later", routed(steps, { label: "a", model }, { continueFromSession: gone, inSession: true })), (error: unknown) => {
          assert.ok(error instanceof WorkflowError);
          assert.equal(error.recoverable, false);
          assert.match(error.message, /could not find session 00000000-0000-4000-8000-000000000000 to go on in/);
          return true;
        });
      } finally {
        await steps.dispose();
      }
      assert.deepEqual(place.lines().map((line) => line.prompt), ["first"], "no fresh session got the later turn");
    });
  }

  it("keeps the not-delivered mark on a codex step stopped before its turn started", async () => {
    const place = fakePlace();
    const steps = createSteps(onFakes(place));
    const controller = new AbortController();
    const sessions: AgentSessionRef[] = [];
    const onSessionOpen = (ref: AgentSessionRef) => {
      sessions.push(ref);
      controller.abort();
    };
    try {
      await assert.rejects(steps.run("hello", routed(steps, { label: "a", model: "codex/gpt-6.1-sol" }, { signal: controller.signal, onSessionOpen })));
    } finally {
      await steps.dispose();
    }
    assert.equal(place.lines().length, 0, "the program got no turn");
    assert.deepEqual(sessions.map((ref) => ref.delivered), [false]);
  });
});

describe("steps with a runner of their own", () => {
  it("passes agent steps on with effort, skills and listed MCP servers", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const root = temp("steps-mcp");
    const projectDir = join(root, "project");
    mkdirSync(join(projectDir, ".rulesync"), { recursive: true });
    writeFileSync(join(projectDir, ".rulesync", "mcp.jsonc"), `{ "mcpServers": { "linear": { "command": "npx", "args": [] } } }`);
    const env = { CLAUDE_CONFIG_DIR: join(root, "claude"), CODEX_HOME: join(root, "codex"), XDG_CONFIG_HOME: join(root, "config") };
    const steps = createSteps({
      cwd: temp("runner"),
      inner: { run: async (_prompt: string, options: unknown) => { seen.push(options as Record<string, unknown>); return "ok"; } },
      mcp: lookupMcpServers({ projectDir, rulesyncGlobal: join(root, "aiglobal"), defaultHarness: "claude", env }, {}),
    });
    assert.equal(await steps.run("go", routed(steps, { label: "a", effort: "high", skills: ["tdd"], mcp: ["linear"] })), "ok");
    assert.deepEqual([seen[0]!.effort, seen[0]!.skills], ["high", ["tdd"]]);
    assert.equal((seen[0]!.mcpServers as Array<{ name: string }>)[0]!.name, "linear");
    assert.equal(seen[0]!.mcpNames, undefined);
    await assert.rejects(steps.run("go", routed(steps, { label: "b", mcp: ["gmail"] })), /step "b": no MCP server "gmail" for Claude Code\. sous looks in .*Add it to \.rulesync\/mcp\.jsonc\./);
  });

  it("times out an agent step as a failure a retry can fix", async () => {
    const steps = createSteps({
      cwd: temp("runner-timeout"),
      inner: {
        run: (_prompt: string, options: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => options.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
      },
    });
    await assert.rejects(steps.run("slow", routed(steps, { label: "slow", timeout: "100ms" })), (error: unknown) => {
      assert.ok(error instanceof WorkflowError);
      assert.match(error.message, /timed out after 0s/);
      assert.equal(error.recoverable, true);
      return true;
    });
  });

  it("refuses a step whose model names Pi or OpenCode instead of running it on Claude Code", async () => {
    let calls = 0;
    const steps = createSteps({ cwd: temp("runner-removed"), inner: { run: async () => { calls += 1; return "ok"; } } });
    for (const model of ["pi/gpt-test", "opencode/big", "OpenCode"]) {
      await assert.rejects(steps.run("go", routed(steps, { label: "old", model })), (error: unknown) => {
        assert.ok(error instanceof WorkflowError);
        assert.match(error.message, /^step "old": model "[^"]+" names the harness "(pi|opencode)", which sous no longer runs\. Use one of claude, codex\.$/);
        assert.equal(error.recoverable, false);
        return true;
      });
    }
    assert.equal(calls, 0, "no agent session starts");
  });

  it("stops a step whose program is missing, before the agent runner sees it", async () => {
    let calls = 0;
    const empty = temp("no-programs");
    const steps = createSteps({
      cwd: temp("runner-missing"),
      inner: { run: async () => { calls++; return "ok"; } },
      programs: () => ({ env: { PATH: empty }, usualDirs: [] }),
    });
    await assert.rejects(steps.run("go", routed(steps, { label: "writer", model: "codex/gpt-6.1-sol" })), (error: unknown) => {
      assert.ok(error instanceof WorkflowError);
      assert.match(error.message, /^step "writer": Codex is not installed: no codex program on PATH/);
      assert.equal(error.recoverable, false);
      return true;
    });
    assert.equal(calls, 0);
    // A Claude Code step needs Claude Code.
    await assert.rejects(steps.run("go", routed(steps, { label: "other", model: "claude/some-model" })), (error: unknown) => {
      assert.ok(error instanceof WorkflowError);
      assert.match(error.message, /^step "other": Claude Code is not installed: no claude program on PATH/);
      return true;
    });
    assert.equal(calls, 0);
  });

  it("finds each program once per run and reports it, without changing the environment", async () => {
    const saved = { claude: process.env.CLAUDE_CODE_EXECUTABLE, codex: process.env.CODEX_PATH };
    const looked: string[] = [];
    const reported: string[] = [];
    const steps = createSteps({
      cwd: temp("runner-programs"),
      inner: { run: async () => "ok" },
      programs: (harness) => {
        looked.push(harness);
        return { path: join(FAKES, harness), env: {} };
      },
      onProgram: ({ program, path }) => reported.push(`${program} ${path}`),
    });
    await steps.run("one", routed(steps, { label: "a", model: "claude/haiku" }));
    await steps.run("two", routed(steps, { label: "b", model: "claude/opus" }));
    await steps.run("three", routed(steps, { label: "c", model: "codex/gpt-6.1-sol" }));
    await steps.dispose();
    assert.deepEqual(looked, ["claude", "codex"]);
    assert.deepEqual(reported, [`claude ${join(FAKES, "claude")}`, `codex ${join(FAKES, "codex")}`]);
    assert.deepEqual({ claude: process.env.CLAUDE_CODE_EXECUTABLE, codex: process.env.CODEX_PATH }, saved);
  });

  it("gives the runner the account of the step's harness", async () => {
    const seen: unknown[] = [];
    const steps = createSteps({
      cwd: temp("runner-account"),
      inner: { run: async (_prompt: string, options: { account?: unknown }) => { seen.push(options.account); return "ok"; } },
      accounts: { claude: { token: "t", named: true }, codex: { folder: "/codex" } },
    });
    await steps.run("one", routed(steps, { label: "a", model: "claude/haiku" }));
    await steps.run("two", routed(steps, { label: "b", model: "codex/gpt-6.1-sol" }));
    assert.deepEqual(seen, [{ token: "t", named: true }, { folder: "/codex" }]);
  });
});

// Piece 5. The steps module reports what happens inside a step through onActivity, so the
// worker can save it. StepsOptions has no onActivity yet, so the cast keeps the types right.
interface ActivityStep {
  scope: string;
  callIndex: number;
  label?: string;
}
interface ActivityEntry {
  kind: string;
  tool?: string;
  text: string;
}
type WithActivity = Partial<StepsOptions> & { onActivity: (step: ActivityStep, entry: ActivityEntry) => void };

describe("piece 5: step activity", () => {
  for (const [harness, model] of [
    ["claude", "claude/haiku"],
    ["codex", "codex/gpt-6.1-sol"],
  ] as const) {
    it(`reports a ${harness} step's prompt first, then one entry per history item`, async () => {
      const place = fakePlace([{ match: "List the files", tool: "echo hi", answer: "Two files." }]);
      const seen: Array<{ step: ActivityStep; entry: ActivityEntry }> = [];
      const extra: WithActivity = { onActivity: (step, entry) => seen.push({ step, entry }) };
      const steps = createSteps(onFakes(place, extra as Partial<StepsOptions>));
      try {
        const answer = await steps.run("List the files here.", routed(steps, { label: "look", model }, { runId: "run-activity", callIndex: 4 }));
        assert.equal(answer, "Two files.");
      } finally {
        await steps.dispose();
      }
      assert.deepEqual(
        seen.map(({ entry }) => entry.kind),
        ["prompt", "tool", "tool-result", "text"],
      );
      const [prompt, tool, result, text] = seen.map(({ entry }) => entry);
      assert.match(prompt!.text, /List the files here\./);
      // The prompt is reported once, by the steps module, not again from the harness's own copy.
      assert.equal(seen.filter(({ entry }) => /List the files here\./.test(entry.text)).length, 1);
      assert.equal(tool!.tool, "Bash");
      assert.match(tool!.text, /echo hi/);
      assert.equal(result!.text, "ok");
      assert.equal(text!.text, "Two files.");
      // Every entry names the step it belongs to.
      for (const { step } of seen) assert.deepEqual(step, { scope: "run-activity", callIndex: 4, label: "look" });
    });
  }
});

// Piece 14. The budget and the time limit stop a step through a gate the steps module asks
// before each agent step, and the worker counts a step's tokens while it runs through onUsage.
// The fake codex sends its token count only when the turn ends, so the mid-step test runs on the
// fake claude alone.
type GateStop = ReturnType<NonNullable<StepsOptions["gate"]>>;
type UsageStep = Parameters<NonNullable<StepsOptions["onUsage"]>>[0];

describe("piece 14: budget", () => {
  for (const stop of [
    { pauseReason: "budget", message: "the run reached its budget of 1500 tokens" },
    { pauseReason: "time_limit", message: "the run reached its time limit of 1s" },
  ] as const) {
    it(`a gate that returns ${stop.pauseReason} stops the next agent step before it starts`, async () => {
      const ran: string[] = [];
      let closed: GateStop | undefined;
      const options: StepsOptions = {
        cwd: temp("gate"),
        inner: { run: async (prompt: string) => { ran.push(prompt); return `${prompt} done`; } },
        gate: () => closed,
      };
      const steps = createSteps(options);
      assert.equal(await steps.run("first", routed(steps, { label: "a" })), "first done", "an open gate lets the step run");
      closed = stop;
      await assert.rejects(steps.run("second", routed(steps, { label: "b" })), (error: unknown) => {
        assert.ok(error instanceof WorkflowError, String(error));
        assert.equal(error.code, WorkflowErrorCode.AGENT_CANCELLED);
        assert.equal((error.details as { pauseReason?: unknown } | undefined)?.pauseReason, stop.pauseReason);
        assert.match(error.message, new RegExp(stop.message));
        return true;
      });
      assert.deepEqual(ran, ["first"], "the stopped step never reached the agent");
    });
  }

  it("reports a claude step's usage while the step still runs", async () => {
    // The fake writes its tool call, with the tokens of that message, then holds until "release".
    const place = fakePlace([{ match: "Work long", tool: "echo hi", hold: "release", answer: "Done." }]);
    const seen: Array<{ step: UsageStep; usage: AgentUsage }> = [];
    const steps = createSteps(onFakes(place, { onUsage: (step, usage) => seen.push({ step, usage }) }));
    const answer = steps.run("Work long.", routed(steps, { label: "long", model: "claude/haiku" }, { runId: "run-usage", callIndex: 2 }));
    try {
      await waitUntil(() => seen.length > 0, "no usage came while the step ran");
      const [first] = seen;
      assert.deepEqual(first!.step, { scope: "run-usage", callIndex: 2, label: "long" });
      assert.equal(first!.usage.total, 150, "the tool call's message spent 120 input and 30 output tokens");
    } finally {
      // Let the held turn end either way, so a failure does not leave the fake waiting.
      place.gate("release");
      const ended = await answer.catch((error: unknown) => error);
      await steps.dispose();
      assert.equal(ended, "Done.");
    }
  });

  it("gives a running count the cost Claude Code's result reports, as only the session's new spend on a resumed turn", async () => {
    // The fake's result reports a total of 0.0012. A stop that lands after it reports the running count.
    const place = fakePlace();
    const running: number[] = [];
    const steps = createSteps(onFakes(place, { onUsage: (_step, usage, ended) => void (ended || running.push(usage.cost)) }));
    let first: AgentSessionRef | undefined;
    try {
      await steps.run("first", routed(steps, { label: "a", model: "claude/haiku" }, { runId: "run-cost", callIndex: 0, onSessionOpen: (ref: AgentSessionRef) => (first ??= ref) }));
      const fresh = running.splice(0);
      // A resumed session restores its total, so a reading equal to the recorded one adds nothing.
      // The fake's resume reads 0.0024: the first turn's 0.0012 and its own.
      await steps.run("next", routed(steps, { label: "a", model: "claude/haiku" }, { runId: "run-cost", callIndex: 1, continueFromSession: { ...first!, costGauge: 0.0024 } }));
      assert.equal(fresh.at(-1), 0.0012, `the count at the result keeps its cost: ${fresh}`);
      assert.equal(running.at(-1), 0, `a resumed turn adds only what it spent: ${running}`);
    } finally {
      await steps.dispose();
    }
  });
});

// Piece 13, resume with a note. `sous resume <run> --note "..." [--step <step>]` hands the worker
// a note, and the worker passes it to createSteps as StepsOptions.note (design, "Resume with a
// note"). The steps module adds it to the first agent call that runs in this go, or to the first
// with that label when `step` is given: as a text of its own before the fresh prompt, or before
// the continuation instruction. An activity line of kind note records its use. The note stays outside the call
// hash. StepsOptions has no note yet, so the cast keeps the types right.
type WithNote = Partial<StepsOptions> & { note: { text: string; step?: string }; onActivity?: (step: ActivityStep, entry: ActivityEntry) => void };
const withNote = (extra: WithNote) => extra as Partial<StepsOptions>;

const NOTE = "Use the v2 API this time.";
/** The prompt each request the fakes logged got, in order. */
const prompts = (place: ReturnType<typeof fakePlace>) => place.lines().map((line) => line.prompt);
/** The texts of each request the fakes logged, in order: the one prompt when it had one text. */
const texts = (place: ReturnType<typeof fakePlace>) => place.lines().map((line) => line.texts ?? [line.prompt]);

describe("piece 13: resume with a note", () => {
  it("with a note, the first agent call gets it as its first text and says so in its activity, and the second has none", async () => {
    const place = fakePlace();
    const seen: Array<{ step: ActivityStep; entry: ActivityEntry }> = [];
    const steps = createSteps(onFakes(place, withNote({ note: { text: NOTE }, onActivity: (step, entry) => seen.push({ step, entry }) })));
    try {
      await steps.run("Build part A.", routed(steps, { label: "a", model: "claude/haiku" }, { runId: "run-note", callIndex: 0 }));
      await steps.run("Build part B.", routed(steps, { label: "b", model: "claude/haiku" }, { runId: "run-note", callIndex: 1 }));
    } finally {
      await steps.dispose();
    }
    const [first, second] = prompts(place);
    assert.deepEqual(texts(place)[0], [NOTE, "Build part A."], "the first call gets the note apart, before its prompt");
    assert.match(second ?? "", /Build part B\./);
    assert.ok(!(second ?? "").includes(NOTE), `the second call's prompt has no note:\n${second}`);
    const notes = seen.filter(({ entry }) => entry.kind === "note");
    assert.equal(notes.length, 1, `one note line in the activity: ${JSON.stringify(notes)}`);
    assert.deepEqual(notes[0]!.step, { scope: "run-note", callIndex: 0, label: "a" }, "the note line belongs to the first call");
    assert.ok(notes[0]!.entry.text.includes(NOTE), `the note line holds the note: ${notes[0]!.entry.text}`);
  });

  it("with step b, only the first call labeled b gets the note", async () => {
    const place = fakePlace();
    const steps = createSteps(onFakes(place, withNote({ note: { text: NOTE, step: "b" } })));
    try {
      await steps.run("Build part A.", routed(steps, { label: "a", model: "claude/haiku" }, { runId: "run-note", callIndex: 0 }));
      await steps.run("Build part B.", routed(steps, { label: "b", model: "claude/haiku" }, { runId: "run-note", callIndex: 1 }));
      await steps.run("Build part B again.", routed(steps, { label: "b", model: "claude/haiku" }, { runId: "run-note", callIndex: 2 }));
      await steps.run("Build part C.", routed(steps, { label: "c", model: "claude/haiku" }, { runId: "run-note", callIndex: 3 }));
    } finally {
      await steps.dispose();
    }
    const [a, b, again, c] = prompts(place);
    assert.ok(!(a ?? "").includes(NOTE), `a has no note:\n${a}`);
    assert.deepEqual(texts(place)[1], [NOTE, "Build part B."], `the first call of b gets the note apart:\n${b}`);
    assert.ok(!(again ?? "").includes(NOTE), `the second call of b has no note:\n${again}`);
    assert.ok(!(c ?? "").includes(NOTE), `c has no note:\n${c}`);
  });

  it("in a continued session, the note goes apart before the continuation instruction", async () => {
    const place = fakePlace();
    let first: AgentSessionRef | undefined;
    const before = createSteps(onFakes(place));
    try {
      await before.run("Build part A.", routed(before, { label: "a", model: "claude/haiku" }, { onSessionOpen: (ref: AgentSessionRef) => (first ??= ref) }));
    } finally {
      await before.dispose();
    }
    assert.ok(first);
    // The resumed go: the same call continues its recorded session, with the note.
    const steps = createSteps(onFakes(place, withNote({ note: { text: NOTE } })));
    try {
      await steps.run("Build part A.", routed(steps, { label: "a", model: "claude/haiku" }, { continueFromSession: first }));
    } finally {
      await steps.dispose();
    }
    const lines = place.lines();
    assert.deepEqual([lines[1]?.resume, lines[1]?.sessionId], [true, first!.sessionId], "the second request continues the session");
    assert.deepEqual(lines[1]?.texts, [NOTE, CONTINUE_PROMPT], "the note is a text of its own, before the continuation instruction");
  });

  it("the call hash is the same with and without the note, while the note reaches the program", async () => {
    const script = `export const meta = { name: 'hash', description: 'one step' }
return await agent('Build it.', { label: 'impl', model: 'claude/haiku' })`;
    const hashes: string[][] = [];
    for (const note of [undefined, { text: NOTE }]) {
      const place = fakePlace();
      const agent = createSteps(onFakes(place, note ? withNote({ note }) : {}));
      try {
        const result = await runWorkflow(script, { agent, persistLogs: false });
        hashes.push((result.calls ?? []).map((call) => call.hash));
      } finally {
        await agent.dispose();
      }
      const prompt = prompts(place)[0] ?? "";
      if (note) assert.deepEqual(texts(place)[0], [NOTE, "Build it."], `the run with a note sent it apart:\n${prompt}`);
      else assert.ok(!prompt.includes(NOTE), `the run without a note sent none:\n${prompt}`);
    }
    assert.equal(hashes[0]?.length, 1, `one call: ${JSON.stringify(hashes)}`);
    assert.deepEqual(hashes[1], hashes[0], "the note stays outside the call hash");
  });
});
