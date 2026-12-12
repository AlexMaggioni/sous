// The fake claude's rules for the scenario tests: recall, fork, slash, status, system, session,
// goal, a person who steps in by hand, the native question tool, the program's own subagent, and the uuid fields of a result. Each test drives the fake
// through the Claude adapter where the adapter can, and through the SDK or a plain spawn where it
// cannot yet (fork, ask, by hand). test/fakes/lib.mjs documents each rule.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { query, type CanUseTool, type HookCallback, type HookInput, type Options, type SDKMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { createHarness } from "../src/index.js";
import type { HistoryEntry, Step } from "../src/index.js";

const FAKES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fakes");
const CLAUDE = join(FAKES, "claude");

if (!process.env.HOME || process.env.HOME === userInfo().homedir || !existsSync(process.env.HOME)) process.env.HOME = mkdtempSync(join(tmpdir(), "fake-rules-home-"));
const ROOT = mkdtempSync(join(process.env.HOME, "fake-rules-"));
delete process.env.FAKE_VERSION;

/** One line of the fake's request log. */
interface LogLine {
  program?: string;
  pid?: number;
  cwd?: string;
  args?: string[];
  person?: string;
  sessionId: string;
  prompt?: string;
  rule?: number | null;
  goal?: { turn: number; of: number };
  ask?: { behavior?: string; message?: string; interrupt?: boolean; error?: string; skipped?: string };
  byHand?: boolean;
}

/** The line Claude Code 2.1.332 writes as the tool result of a tool the client denied with interrupt. */
const REJECTED =
  "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";

const STATUS_SCHEMA = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["done", "working", "question"] },
    result: { type: ["string", "null"] },
    message: { type: ["string", "null"] },
  },
  required: ["status", "result", "message"],
  additionalProperties: false,
};

/** A folder with the fake's log, rules and sessions, and the adapter on it. */
function newCase() {
  const dir = mkdtempSync(join(ROOT, "case-"));
  const cwd = join(dir, "project");
  mkdirSync(cwd);
  mkdirSync(join(dir, "account"));
  const log = join(dir, "fake.log");
  const rules = join(dir, "rules.json");
  writeFileSync(rules, "[]");
  process.env.FAKE_LOG = log;
  process.env.FAKE_RULES = rules;
  const harness = createHarness("claude", { path: CLAUDE, env: {} });
  return {
    dir,
    cwd,
    rules: (list: object[]) => writeFileSync(rules, JSON.stringify(list)),
    lines: (): LogLine[] => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as LogLine) : []),
    transcript: (id: string) => readFileSync(join(dir, "claude-sessions", id), "utf8"),
    run: (fields: Partial<Step> & { prompt: string }, history?: (entry: HistoryEntry) => void) =>
      harness.run({ cwd, account: { folder: join(dir, "account") }, ...fields }, history ? { history } : {}),
  };
}

/** One query() of the SDK on the fake, with an open prompt stream that closes at the first result. */
async function sdkTurn(cwd: string, prompt: string, options: Partial<Options> = {}): Promise<SDKMessage[]> {
  let ended!: () => void;
  const done = new Promise<void>((resolve) => (ended = resolve));
  async function* input(): AsyncGenerator<SDKUserMessage> {
    yield { type: "user", message: { role: "user", content: [{ type: "text", text: prompt }] }, parent_tool_use_id: null };
    await done;
  }
  const messages: SDKMessage[] = [];
  const q = query({ prompt: input(), options: { pathToClaudeCodeExecutable: CLAUDE, cwd, ...options } });
  try {
    for await (const message of q) {
      messages.push(message);
      if (message.type === "result") ended();
    }
  } finally {
    ended();
    q.close();
  }
  return messages;
}

/**
 * The fake started as a person starts it in a terminal. stdin stays open, as a terminal's does, and
 * no member's marker is set, as in a terminal sous did not start.
 */
function byHand(args: string[], person: string | undefined, cwd?: string): Promise<{ code: number | null; stderr: string }> {
  const env = { ...process.env };
  delete env.SOUS_MEMBER;
  delete env.SOUS_RUN_ID;
  if (person === undefined) delete env.FAKE_PERSON;
  else env.FAKE_PERSON = person;
  const child = spawn(CLAUDE, args, { env, stdio: ["pipe", "pipe", "pipe"], ...(cwd ? { cwd } : {}) });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += String(chunk)));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("the fake waited on stdin"));
    }, 5000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

const text = (message: SDKMessage): string => {
  if (message.type !== "user" && message.type !== "assistant") return "";
  const content = message.message.content;
  if (typeof content === "string") return content;
  return (content as Array<{ type: string; text?: string }>).map((block) => (block.type === "text" ? (block.text ?? "") : "")).join("\n");
};

/** A frame of the program or the input of one of the client's hooks, in the order they came. */
type Seen = { message: SDKMessage } | { hook: HookInput & Record<string, unknown> };

/**
 * One query() of the SDK on the fake with PreToolUse, SubagentStart, SubagentStop and Stop hooks
 * that let everything pass. It keeps each frame and each hook input in the order they came, and
 * closes its prompt stream after `results` results, or after ten seconds when fewer come. A hook
 * keeps its input after the frames before it, since the fake writes nothing more until the hook
 * answers.
 */
async function hookedTurn(cwd: string, prompt: string, { results = 1, uuid }: { results?: number; uuid?: string } = {}): Promise<Seen[]> {
  const seen: Seen[] = [];
  const keep: HookCallback = async (input) => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    seen.push({ hook: input as HookInput & Record<string, unknown> });
    return {};
  };
  const hooks = Object.fromEntries(["PreToolUse", "SubagentStart", "SubagentStop", "Stop"].map((event) => [event, [{ hooks: [keep] }]]));
  let ended!: () => void;
  const done = new Promise<void>((resolve) => (ended = resolve));
  async function* input(): AsyncGenerator<SDKUserMessage> {
    yield { type: "user", message: { role: "user", content: [{ type: "text", text: prompt }] }, parent_tool_use_id: null, ...(uuid ? { uuid: uuid as SDKUserMessage["uuid"] } : {}) };
    await done;
  }
  let count = 0;
  const deadline = setTimeout(ended, 10_000);
  const q = query({ prompt: input(), options: { pathToClaudeCodeExecutable: CLAUDE, cwd, hooks } });
  try {
    for await (const message of q) {
      seen.push({ message });
      if (message.type === "result" && ++count === results) ended();
    }
  } finally {
    clearTimeout(deadline);
    ended();
    q.close();
  }
  return seen;
}

/** What a driven test does while the query runs. */
interface Driver {
  /** Resolves once the frames and hooks so far pass the check. Fails after `ms`, or when the program exits first. */
  until(check: (seen: Seen[]) => boolean, what: string, ms?: number): Promise<void>;
  /** Sends the SDK's interrupt control request and waits for its answer. */
  interrupt(): Promise<void>;
  /** Closes the prompt stream, as the SDK's caller does when it is done. */
  end(): void;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One query() of the SDK on the fake with the hooks of hookedTurn, while `script` drives it. When
 * the script is done the prompt stream closes, and the query gets five seconds to end before it
 * is closed.
 */
async function drivenTurn(cwd: string, prompt: string, script: (driver: Driver) => Promise<void>): Promise<Seen[]> {
  const seen: Seen[] = [];
  const keep: HookCallback = async (input) => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    seen.push({ hook: input as HookInput & Record<string, unknown> });
    return {};
  };
  const hooks = Object.fromEntries(["PreToolUse", "SubagentStart", "SubagentStop", "Stop"].map((event) => [event, [{ hooks: [keep] }]]));
  let ended!: () => void;
  const done = new Promise<void>((resolve) => (ended = resolve));
  async function* input(): AsyncGenerator<SDKUserMessage> {
    yield { type: "user", message: { role: "user", content: [{ type: "text", text: prompt }] }, parent_tool_use_id: null };
    await done;
  }
  let closed = false;
  const q = query({ prompt: input(), options: { pathToClaudeCodeExecutable: CLAUDE, cwd, hooks } });
  const reading = (async () => {
    try {
      for await (const message of q) seen.push({ message });
    } finally {
      closed = true;
    }
  })();
  const driver: Driver = {
    async until(check, what, ms = 10_000) {
      const end = Date.now() + ms;
      while (!check(seen)) {
        if (closed) assert.fail(`the program exited before ${what}`);
        if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
        await sleep(10);
      }
    },
    interrupt: async () => {
      await q.interrupt();
    },
    end: ended,
  };
  try {
    await script(driver);
    ended();
    await Promise.race([reading, sleep(5000)]);
  } finally {
    ended();
    q.close();
    await reading.catch(() => undefined);
  }
  return seen;
}

const SHOWN = new Set(["init", "background_tasks_changed", "task_started", "task_progress", "task_updated", "task_notification"]);

/**
 * The frames and hooks a subagent test reads, one short line each. A frame's parent is "step" for
 * null, "agent" for the Agent call's id, and "other" for any other id.
 */
function labels(seen: Seen[]): string[] {
  const blocks = (message: SDKMessage) => (message.type === "assistant" || message.type === "user") && typeof message.message.content !== "string" ? (message.message.content as Array<{ type: string; name?: string; id?: string; text?: string }>) : [];
  const agent = seen.flatMap((entry) => ("message" in entry ? blocks(entry.message) : [])).find((block) => block.type === "tool_use" && block.name === "Agent")?.id;
  const who = (parent: string | null | undefined) => (parent === null ? "step" : parent === agent ? "agent" : "other");
  return seen.flatMap((entry) => {
    if ("hook" in entry) return [`hook ${entry.hook.hook_event_name}${entry.hook.hook_event_name === "PreToolUse" ? ` ${String(entry.hook.tool_name)}` : ""}`];
    const message = entry.message;
    if (message.type === "result") return ["result"];
    if (message.type === "system") return SHOWN.has(message.subtype) ? [`system ${message.subtype}`] : [];
    if (message.type !== "assistant" && message.type !== "user") return [];
    if (message.type === "user" && "isReplay" in message && message.isReplay) return [];
    return blocks(message).flatMap((block) => {
      if (block.type === "tool_use") return [`tool_use ${block.name} ${who(message.parent_tool_use_id)}`];
      if (block.type === "tool_result") return [`tool_result ${who(message.parent_tool_use_id)}`];
      if (block.type === "text" && message.type === "assistant") return [`text ${who(message.parent_tool_use_id)}: ${block.text}`];
      return [];
    });
  });
}

/** The frames of one system subtype, in order. */
const systemFrames = (seen: Seen[], subtype: string) =>
  seen.flatMap((entry) => ("message" in entry && entry.message.type === "system" && entry.message.subtype === subtype ? [entry.message as unknown as Record<string, unknown>] : []));
/** The inputs of one hook event, in order. */
const hookInputs = (seen: Seen[], event: string) => seen.flatMap((entry) => ("hook" in entry && entry.hook.hook_event_name === event ? [entry.hook] : []));
/** The tool_use blocks of the assistant frames, with their parent. */
const toolUseBlocks = (seen: Seen[]) =>
  seen.flatMap((entry) =>
    "message" in entry && entry.message.type === "assistant"
      ? (entry.message.message.content as Array<{ type: string; id?: string; name?: string; input?: unknown }>).filter((block) => block.type === "tool_use").map((block) => ({ ...block, parent: (entry.message as { parent_tool_use_id: string | null }).parent_tool_use_id }))
      : [],
  );
/** The tool_result blocks of the user frames, with their parent. */
const toolResultBlocks = (seen: Seen[]) =>
  seen.flatMap((entry) =>
    "message" in entry && entry.message.type === "user" && typeof entry.message.message.content !== "string"
      ? (entry.message.message.content as Array<{ type: string; tool_use_id?: string; content?: unknown; is_error?: boolean }>).filter((block) => block.type === "tool_result").map((block) => ({ ...block, parent: (entry.message as { parent_tool_use_id: string | null }).parent_tool_use_id }))
      : [],
  );
const resultFrames = (seen: Seen[]) => seen.flatMap((entry) => ("message" in entry && entry.message.type === "result" ? [entry.message] : []));

describe("the fake claude's rules", () => {
  test("recall answers with the canary words of the same session only", async () => {
    const c = newCase();
    c.rules([{ match: "^Recall", recall: true }]);
    const plum = await c.run({ prompt: "Remember the word PLUM." });
    const pelican = await c.run({ prompt: "Remember PELICAN-4417 for later." });
    const first = await c.run({ prompt: "Recall your words.", resume: plum.sessionId });
    const second = await c.run({ prompt: "Recall your words.", resume: pelican.sessionId });
    assert.equal(first.text, "PLUM");
    assert.equal(second.text, "PELICAN-4417");
    const fresh = await c.run({ prompt: "Recall your words." });
    assert.doesNotMatch(fresh.text, /PLUM|PELICAN/);
  });

  test("a resume reports the session's whole cost so far, as Claude Code does, and a new session starts at its own", async () => {
    const c = newCase();
    const first = await c.run({ prompt: "Remember the word PLUM." });
    const turn = first.usage.costUsd;
    assert.ok(turn !== undefined && turn > 0, "a turn reports a cost");
    const second = await c.run({ prompt: "Go on.", resume: first.sessionId });
    const third = await c.run({ prompt: "Go on.", resume: first.sessionId });
    const other = await c.run({ prompt: "Remember the word KIWI." });
    const near = (actual: number | undefined, expected: number) => assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
    near(second.usage.costUsd, turn * 2);
    near(third.usage.costUsd, turn * 3);
    near(other.usage.costUsd, turn);
  });

  test("a fork starts with its parent's transcript, and the parent never learns the fork's words", async () => {
    const c = newCase();
    c.rules([{ match: "^Recall", recall: true }]);
    const parent = await c.run({ prompt: "Remember the word PLUM." });
    const before = c.transcript(parent.sessionId);
    const forkId = randomUUID();
    const forked = await sdkTurn(c.cwd, "Remember KIWI too.", { resume: parent.sessionId, forkSession: true, sessionId: forkId });
    assert.ok(forked.some((message) => message.type === "result" && message.session_id === forkId));
    assert.equal(c.transcript(parent.sessionId), before);
    const fork = await c.run({ prompt: "Recall your words.", resume: forkId });
    assert.equal(fork.text, "PLUM KIWI");
    const again = await c.run({ prompt: "Recall your words.", resume: parent.sessionId });
    assert.equal(again.text, "PLUM");
  });

  test("files and run make a turn's edits in its folder before it answers, and a failed command does not stop the turn", async () => {
    const c = newCase();
    c.rules([
      { match: "^Edit", files: { "src/a.txt": "one\n" }, run: "cp src/a.txt b.txt && printf two >> b.txt", answer: "Edited." },
      { match: "^Break", run: "exit 3", answer: "Tried." },
    ]);
    assert.equal((await c.run({ prompt: "Edit the files." })).text, "Edited.");
    assert.equal(readFileSync(join(c.cwd, "src", "a.txt"), "utf8"), "one\n");
    assert.equal(readFileSync(join(c.cwd, "b.txt"), "utf8"), "one\ntwo");
    assert.equal((await c.run({ prompt: "Break it." })).text, "Tried.");
  });

  test("slash matches a prompt that starts with / only", async () => {
    const c = newCase();
    c.rules([{ slash: true, answer: "ran a command" }]);
    assert.equal((await c.run({ prompt: "/x" })).text, "ran a command");
    assert.equal((await c.run({ prompt: " /x" })).text, "Fake claude answer.");
    assert.equal((await c.run({ prompt: "x /y" })).text, "Fake claude answer.");
  });

  test("status answers the status schema with the given statuses in turn", async () => {
    const c = newCase();
    c.rules([{ status: ["working", "working", { status: "done", result: "ok", message: "All tests pass." }] }]);
    // The adapter sends no output schema, so the SDK sends the turns with one, as Claude Code takes it.
    const outputFormat = { type: "json_schema", schema: STATUS_SCHEMA } as const;
    const values: { status: string; result: unknown; message: unknown }[] = [];
    let resume: string | undefined;
    for (const prompt of ["Do the task.", "Continue the task.", "Continue the task."]) {
      const end = (await sdkTurn(c.cwd, prompt, { outputFormat, ...(resume ? { resume } : {}) })).find((message) => message.type === "result");
      resume = end?.session_id;
      values.push((end as { structured_output?: unknown } | undefined)?.structured_output as { status: string; result: unknown; message: unknown });
    }
    assert.deepEqual(
      values.map((value) => value.status),
      ["working", "working", "done"],
    );
    assert.equal(values[0]?.result, null);
    assert.equal(typeof values[0]?.message, "string");
    assert.deepEqual(values[2], { status: "done", result: "ok", message: "All tests pass." });
  });

  test("system and session matchers pick the rule for one session", async () => {
    const c = newCase();
    const plain = await c.run({ prompt: "Start." });
    c.rules([
      { system: "Task label: reviewer", answer: "reviewer rule" },
      { session: plain.sessionId, answer: "session rule" },
      { session: { match: "^no-such-" }, answer: "never" },
      { answer: "default rule" },
    ]);
    assert.equal((await c.run({ prompt: "Continue the task.", instructions: "Task label: reviewer" })).text, "reviewer rule");
    assert.equal((await c.run({ prompt: "Continue the task.", instructions: "Task label: implementer" })).text, "default rule");
    assert.equal((await c.run({ prompt: "Continue the task.", resume: plain.sessionId })).text, "session rule");
    assert.equal((await c.run({ prompt: "Continue the task." })).text, "default rule");
  });

  test("a session matcher takes a regex on the id", async () => {
    const c = newCase();
    const plain = await c.run({ prompt: "Start." });
    c.rules([{ session: { match: `^${plain.sessionId.slice(0, 8)}` }, answer: "regex rule" }]);
    assert.equal((await c.run({ prompt: "Continue the task.", resume: plain.sessionId })).text, "regex rule");
    assert.equal((await c.run({ prompt: "Continue the task." })).text, "Fake claude answer.");
  });

  test("goal plays its model turns with Stop hook feedback between them, and sends one result", async () => {
    const c = newCase();
    c.rules([{ goal: 3, answer: "The goal is met." }]);
    const messages = await sdkTurn(c.cwd, "/goal the tests pass");
    const results = messages.filter((message) => message.type === "result");
    assert.equal(results.length, 1);
    assert.equal(results[0]?.type === "result" && results[0].subtype === "success" ? results[0].result : undefined, "The goal is met.");
    assert.equal(messages.filter((message) => message.type === "assistant").length, 3);
    const feedback = messages.filter((message) => message.type === "user" && !("isReplay" in message && message.isReplay) && text(message).startsWith("Stop hook feedback:"));
    assert.equal(feedback.length, 2);
    const turns = c.lines().filter((line) => line.goal);
    assert.deepEqual(
      turns.map((line) => line.goal),
      [1, 2, 3].map((turn) => ({ turn, of: 3 })),
    );
    // The transcript keeps the feedback lines, as the real one does.
    const id = turns[0]?.sessionId ?? "";
    assert.equal(c.transcript(id).split("\n").filter((line) => line.includes("Stop hook feedback:")).length, 2);
  });

  test("goal shows its turns in the step's history, and a prompt that is not /goal plays one turn", async () => {
    const c = newCase();
    c.rules([{ goal: 3, answer: "The goal is met." }]);
    const history: HistoryEntry[] = [];
    const answer = await c.run({ prompt: "/goal the tests pass" }, (entry) => history.push(entry));
    assert.equal(answer.text, "The goal is met.");
    assert.equal(history.filter((entry) => entry.role === "assistant" && entry.kind === "text").length, 3);
    const plain = await c.run({ prompt: "the tests pass /goal" });
    assert.equal(plain.text, "Fake claude answer.");
    assert.equal(c.lines().filter((line) => line.goal).length, 3);
  });

  test("goal with a schema ends after one model turn and answers working", async () => {
    const c = newCase();
    c.rules([{ goal: 3, answer: "The goal is met." }]);
    const outputFormat = { type: "json_schema", schema: STATUS_SCHEMA } as const;
    const end = (await sdkTurn(c.cwd, "/goal the tests pass", { outputFormat })).find((message) => message.type === "result");
    assert.equal(((end as { structured_output?: unknown } | undefined)?.structured_output as { status: string } | undefined)?.status, "working");
    assert.deepEqual(
      c.lines().filter((line) => line.goal).map((line) => line.goal),
      [{ turn: 1, of: 3 }],
    );
  });

  test("by hand appends the person's line, exits 0 without reading stdin, and recall sees it", async () => {
    const c = newCase();
    c.rules([{ match: "^Recall", recall: true }]);
    const step = await c.run({ prompt: "Remember the word PLUM." });
    const args = ["--resume", step.sessionId, "--model", "haiku", "--append-system-prompt", "Be brief."];
    const ran = await byHand(args, "Also keep KIWI in mind.", c.cwd);
    assert.equal(ran.code, 0, ran.stderr);
    const last = c.transcript(step.sessionId).trim().split("\n").at(-1) ?? "";
    assert.deepEqual(JSON.parse(last), { role: "user", text: "Also keep KIWI in mind." });
    const logged = c.lines().filter((line) => line.byHand !== undefined);
    assert.equal(logged.length, 1);
    const { pid, ...rest } = logged[0]!;
    assert.equal(typeof pid, "number");
    assert.deepEqual(rest, { program: "claude", byHand: true, sessionId: step.sessionId, cwd: realpathSync(c.cwd), args, person: "Also keep KIWI in mind.", sousMember: null, sousRunId: null });
    const recalled = await c.run({ prompt: "Recall your words.", resume: step.sessionId });
    assert.equal(recalled.text, "PLUM KIWI");
  });

  test("by hand without FAKE_PERSON types a line with KESTREL-5150, which recall sees", async () => {
    const c = newCase();
    c.rules([{ match: "^Recall", recall: true }]);
    const step = await c.run({ prompt: "Remember the word PLUM." });
    const ran = await byHand(["--resume", step.sessionId], undefined, c.cwd);
    assert.equal(ran.code, 0, ran.stderr);
    const person = "I stepped in. Keep this word in mind: KESTREL-5150.";
    assert.deepEqual(
      c.lines().filter((line) => line.byHand).map((line) => line.person),
      [person],
    );
    const recalled = await c.run({ prompt: "Recall your words.", resume: step.sessionId });
    assert.equal(recalled.text, "PLUM KESTREL-5150");
  });

  test("by hand on an unknown session fails as a real resume does", async () => {
    newCase();
    const ran = await byHand(["--resume", randomUUID()], "Hello.");
    assert.notEqual(ran.code, 0);
    assert.match(ran.stderr, /No conversation found/);
  });

  test("ask sends a can_use_tool request for AskUserQuestion and ends a deny with interrupt as Claude Code 2.1.332 does", async () => {
    const c = newCase();
    c.rules([{ ask: "Which color do you want?", answer: "I went on." }]);
    const asked: Array<{ tool: string; input: Record<string, unknown> }> = [];
    const canUseTool: CanUseTool = async (tool, input) => {
      asked.push({ tool, input });
      return { behavior: "deny", message: "Put the question in your answer.", interrupt: true };
    };
    const messages = await sdkTurn(c.cwd, "Do the task.", { canUseTool });
    const input = { questions: [{ question: "Which color do you want?", header: "Question", options: [], multiSelect: false }] };
    assert.deepEqual(asked, [{ tool: "AskUserQuestion", input }]);
    const replies = c.lines().filter((line) => line.ask);
    assert.deepEqual(
      replies.map((line) => line.ask),
      [{ behavior: "deny", message: "Put the question in your answer.", interrupt: true }],
    );
    // The model reads Claude Code's own rejection, then the interrupt line.
    const call = messages.findIndex((message) => message.type === "assistant");
    const after = messages.slice(call).filter((message) => message.type === "user").map((message) => (message.type === "user" ? message.message.content : undefined));
    assert.deepEqual(
      after.map((content) => (Array.isArray(content) ? content.map((block: { type: string; content?: unknown; text?: string; is_error?: boolean }) => (block.type === "tool_result" ? { result: block.content, is_error: block.is_error } : { text: block.text })) : content)),
      [[{ result: REJECTED, is_error: true }], [{ text: "[Request interrupted by user for tool use]" }]],
    );
    const results = messages.filter((message) => message.type === "result");
    assert.equal(results.length, 1);
    const result = results[0]!;
    assert.ok(result.type === "result" && result.subtype === "error_during_execution");
    assert.equal(result.is_error, true);
    assert.equal(result.stop_reason, "tool_use");
    assert.deepEqual(result.errors, ["[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=tool_use"]);
    assert.deepEqual(
      result.permission_denials.map((denial) => ({ tool: denial.tool_name, input: denial.tool_input })),
      [{ tool: "AskUserQuestion", input }],
    );
    assert.doesNotMatch(messages.map(text).join("\n"), /I went on/);
  });

  test("ask goes on to its answer after a deny without interrupt", async () => {
    const c = newCase();
    c.rules([{ ask: true, answer: "I went on." }]);
    const canUseTool: CanUseTool = async () => ({ behavior: "deny", message: "Ask in your answer instead." });
    const messages = await sdkTurn(c.cwd, "Do the task.", { canUseTool });
    const result = messages.find((message) => message.type === "result");
    assert.ok(result?.type === "result" && result.subtype === "success" && !result.is_error);
    assert.equal(result.result, "I went on.");
    assert.deepEqual(
      c.lines().filter((line) => line.ask).map((line) => line.ask),
      [{ behavior: "deny", message: "Ask in your answer instead.", interrupt: false }],
    );
  });

  test("ask does not ask when the tool is disallowed, as the model never sees it", async () => {
    const c = newCase();
    c.rules([{ ask: true, answer: "I went on." }]);
    const answer = await c.run({ prompt: "Do the task." });
    assert.equal(answer.text, "I went on.");
    assert.deepEqual(
      c.lines().filter((line) => line.ask).map((line) => line.ask),
      [{ skipped: "disallowed" }],
    );
  });

  test("uuids names the prompt in user_message_uuid alone, or in neither field, and the init lists no uuids", async () => {
    for (const uuids of ["older", "none"]) {
      const c = newCase();
      c.rules([{ answer: "Done.", uuids }]);
      const uuid = randomUUID();
      const seen = await hookedTurn(c.cwd, "Do the task.", { results: 1, uuid });
      const [result] = resultFrames(seen);
      const [init] = systemFrames(seen, "init");
      assert.ok(result?.type === "result" && result.subtype === "success" && result.result === "Done.", `${uuids}: the turn did not answer`);
      assert.deepEqual([result.user_message_uuid, "user_message_uuids" in result, init && "user_message_uuids" in init], [uuids === "older" ? uuid : undefined, false, false], uuids);
    }
  });

  test("once stdin ends, a call's PreToolUse hook is cancelled, and the call gets Claude Code 2.1.346's cancel words and does not run", async () => {
    // As in gate 3's first try of slice 4: a message queued during a turn that makes no call runs
    // as a turn of its own after the result. The client closes its input at that result, so the
    // queued turn's call can no longer be checked, and Claude Code cancels it. initDelayMs stands
    // for the model's time before the call. The fake is driven by hand, so stdin ends at the first
    // result, as the SDK's close() ends it.
    const c = newCase();
    c.rules([{ match: "^Say", hold: "go", answer: "Done." }, { match: "^Stop", initDelayMs: 300, tool: "echo five", answer: "Stopped at five.", mark: "tell-turn-ended" }]);
    const child = spawn(CLAUDE, ["--output-format", "stream-json", "--input-format", "stream-json", "--verbose"], { cwd: c.cwd, stdio: ["pipe", "pipe", "inherit"] });
    const frames: Array<Record<string, any>> = [];
    const send = (frame: object) => child.stdin.write(`${JSON.stringify(frame)}\n`);
    let rest = "";
    child.stdout.on("data", (chunk) => {
      const lines = (rest + String(chunk)).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines.filter(Boolean)) {
        const frame = JSON.parse(line) as Record<string, any>;
        frames.push(frame);
        // A hook answered before stdin ends lets the call pass.
        if (frame.type === "control_request") send({ type: "control_response", response: { subtype: "success", request_id: frame.request_id, response: {} } });
        if (frame.type === "result" && frame.result === "Done.") child.stdin.end();
      }
    });
    const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
    send({ type: "control_request", request_id: "init", request: { subtype: "initialize", hooks: { PreToolUse: [{ matcher: null, hookCallbackIds: ["hook_0"] }] } } });
    send({ type: "user", message: { role: "user", content: [{ type: "text", text: "Say done." }] }, parent_tool_use_id: null, uuid: randomUUID() });
    const until = async (check: () => boolean, what: string) => {
      const end = Date.now() + 10_000;
      while (!check()) {
        if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
        await sleep(10);
      }
    };
    const queued = () => frames.filter((frame) => frame.type === "command_lifecycle" && frame.state === "queued").length;
    await until(() => frames.some((frame) => frame.type === "system" && frame.subtype === "init"), "the first turn");
    send({ type: "user", message: { role: "user", content: [{ type: "text", text: "Stop at five." }] }, parent_tool_use_id: null, priority: "next", uuid: randomUUID() });
    await until(() => queued() === 2, "the queued message");
    writeFileSync(join(c.dir, "go"), "");
    const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
    assert.equal(await exited.finally(() => clearTimeout(timer)), 0, "the fake did not exit by itself after the queued turn");
    const CANCELLED = "The user doesn't want to take this action right now. STOP what you are doing and wait for the user to tell you how to proceed.";
    assert.deepEqual(
      frames.filter((frame) => frame.type === "control_request").map((frame) => frame.request?.subtype),
      [],
      "a hook was asked after stdin ended",
    );
    const blocks = frames.flatMap((frame) => (frame.type === "user" && Array.isArray(frame.message?.content) ? frame.message.content : []));
    assert.deepEqual(
      blocks.filter((block: { type: string }) => block.type === "tool_result").map(({ content, is_error }: { content: unknown; is_error: unknown }) => ({ content, is_error })),
      [{ content: CANCELLED, is_error: true }],
    );
    assert.deepEqual(
      frames.filter((frame) => frame.type === "result").map((frame) => frame.result),
      ["Done.", "Stopped at five."],
      "the queued turn did not go on to its answer, as Claude Code's model did",
    );
    const logged = c.lines().flatMap((line) => ((line as { preToolUse?: { tool: string; cancelled?: boolean } }).preToolUse ?? []));
    assert.deepEqual(logged.map(({ tool, cancelled }) => ({ tool, cancelled })), [{ tool: "Bash", cancelled: true }]);
  });
});

describe("the fake claude's subagents", () => {
  const SUBAGENT = { type: "general-purpose", description: "Run sub-hello", calls: [{ tool: "Bash", args: { command: "echo sub-hello" } }], text: "The subagent said hello." };

  test("a subagent rule sends task_started, SubagentStart with the task id, and its calls with the Agent call's id as parent", async () => {
    const c = newCase();
    c.rules([{ answer: "Parent done.", subagent: SUBAGENT }]);
    const seen = await hookedTurn(c.cwd, "Start a subagent.");
    assert.deepEqual(labels(seen), [
      "system init",
      "tool_use Agent step",
      "hook PreToolUse Agent",
      "system task_started",
      "hook SubagentStart",
      "tool_use Bash agent",
      "system task_progress",
      "hook PreToolUse Bash",
      "tool_result agent",
      "text agent: The subagent said hello.",
      "hook SubagentStop",
      "system task_updated",
      "system task_notification",
      "tool_result step",
      "text step: Parent done.",
      "hook Stop",
      "result",
    ]);
    const agent = toolUseBlocks(seen).find((block) => block.name === "Agent")!;
    assert.equal(agent.parent, null);
    assert.deepEqual(agent.input, { description: "Run sub-hello", subagent_type: "general-purpose", prompt: "Run sub-hello" });
    const [started] = systemFrames(seen, "task_started");
    const taskId = String(started?.task_id);
    assert.match(taskId, /^a[0-9a-f]{16}$/);
    assert.equal(started?.tool_use_id, agent.id);
    assert.equal(started?.description, "Run sub-hello");
    assert.equal(started?.subagent_type, "general-purpose");
    assert.equal(started?.task_type, "local_agent");
    assert.equal(started?.is_backgrounded, false);
    const [start] = hookInputs(seen, "SubagentStart");
    assert.equal(start?.agent_id, taskId);
    assert.equal(start?.agent_type, "general-purpose");
    const [progress] = systemFrames(seen, "task_progress");
    assert.equal(progress?.task_id, taskId);
    assert.equal(progress?.tool_use_id, agent.id);
    assert.equal(progress?.last_tool_name, "Bash");
    const results = toolResultBlocks(seen);
    assert.equal(results[0]?.parent, agent.id);
    assert.match(String(results[0]?.content), /sub-hello/);
    assert.deepEqual([results[1]?.tool_use_id, results[1]?.parent, results[1]?.content, results[1]?.is_error], [agent.id, null, "The subagent said hello.", false]);
    const [stop] = hookInputs(seen, "SubagentStop");
    assert.equal(stop?.agent_id, taskId);
    assert.equal(stop?.agent_type, "general-purpose");
    assert.equal(stop?.stop_hook_active, false);
    assert.equal(typeof stop?.agent_transcript_path, "string");
    assert.equal(stop?.last_assistant_message, "The subagent said hello.");
    const [updated] = systemFrames(seen, "task_updated");
    assert.equal(updated?.task_id, taskId);
    assert.equal((updated?.patch as { status?: string } | undefined)?.status, "completed");
    const [notified] = systemFrames(seen, "task_notification");
    assert.equal(notified?.task_id, taskId);
    assert.equal(notified?.tool_use_id, agent.id);
    assert.equal(notified?.status, "completed");
    assert.equal(typeof notified?.summary, "string");
    assert.equal(typeof notified?.output_file, "string");
    assert.deepEqual(hookInputs(seen, "Stop")[0]?.background_tasks, []);
  });

  test("the PreToolUse input of a subagent's call carries agent_id", async () => {
    const c = newCase();
    c.rules([{ answer: "Parent done.", subagent: SUBAGENT }]);
    const seen = await hookedTurn(c.cwd, "Start a subagent.");
    const taskId = systemFrames(seen, "task_started")[0]?.task_id;
    const inputs = hookInputs(seen, "PreToolUse");
    assert.deepEqual(
      inputs.map((input) => [input.tool_name, input.agent_id, input.agent_type]),
      [
        ["Agent", undefined, undefined],
        ["Bash", taskId, "general-purpose"],
      ],
    );
  });

  test("a background subagent ends after the result, then the program starts a turn by itself", async () => {
    const c = newCase();
    const subagent = { ...SUBAGENT, text: "Sub done.", background: true, delayMs: 50, ownTurn: { calls: [{ tool: "ToolSearch", args: { query: "select:mcp__sous__report" } }], answer: "The subagent finished." } };
    c.rules([{ answer: "I started the subagent.", subagent }]);
    const uuid = randomUUID();
    const seen = await hookedTurn(c.cwd, "Start a subagent.", { results: 2, uuid });
    assert.deepEqual(labels(seen), [
      "system init",
      "tool_use Agent step",
      "hook PreToolUse Agent",
      "system background_tasks_changed",
      "system task_started",
      "hook SubagentStart",
      "tool_result step",
      "text step: I started the subagent.",
      "hook Stop",
      "result",
      "tool_use Bash agent",
      "system task_progress",
      "hook PreToolUse Bash",
      "tool_result agent",
      "text agent: Sub done.",
      "hook SubagentStop",
      "system task_updated",
      "system task_notification",
      "system background_tasks_changed",
      "system init",
      "tool_use ToolSearch step",
      "hook PreToolUse ToolSearch",
      "tool_result step",
      "text step: The subagent finished.",
      "hook Stop",
      "result",
    ]);
    const taskId = String(systemFrames(seen, "task_started")[0]?.task_id);
    assert.equal(systemFrames(seen, "task_started")[0]?.is_backgrounded, true);
    const [opened, closed] = systemFrames(seen, "background_tasks_changed");
    assert.deepEqual(
      (opened?.tasks as Array<Record<string, unknown>>).map((task) => [task.task_id, task.task_type, task.subagent_type, task.description]),
      [[taskId, "local_agent", "general-purpose", "Run sub-hello"]],
    );
    assert.deepEqual(closed?.tasks, []);
    const agent = toolUseBlocks(seen).find((block) => block.name === "Agent")!;
    const launched = toolResultBlocks(seen).find((block) => block.tool_use_id === agent.id);
    assert.equal(launched?.is_error, false);
    const [first, second] = hookInputs(seen, "Stop");
    assert.deepEqual(first?.background_tasks, [{ id: taskId, type: "subagent", status: "running", description: "Run sub-hello", agent_type: "general-purpose" }]);
    assert.deepEqual(second?.background_tasks, []);
    const [prompted, own] = resultFrames(seen);
    // As Claude Code 2.1.332 sends them: the prompt's turn names its uuid in init and in the
    // result, and the turn the program starts by itself names none.
    assert.deepEqual([prompted?.user_message_uuid, prompted?.user_message_uuids], [uuid, [uuid]]);
    assert.deepEqual([own && "user_message_uuid" in own, own && "user_message_uuids" in own], [false, false]);
    const [promptInit, ownInit] = systemFrames(seen, "init");
    assert.deepEqual([promptInit?.user_message_uuids, ownInit && "user_message_uuids" in ownInit], [[uuid], false]);
    assert.ok(own?.type === "result" && own.subtype === "success" && own.result === "The subagent finished.");
    const owned = c.lines().filter((line) => (line as { own?: boolean }).own);
    assert.equal(owned.length, 1);
    assert.equal(owned[0]?.rule, 0);
  });

  /** The labels after the first result. */
  const afterResult = (seen: Seen[]) => {
    const all = labels(seen);
    return all.slice(all.indexOf("result") + 1);
  };
  /** The fake's subagent and own-turn log lines. */
  const subagentLines = (c: ReturnType<typeof newCase>) => c.lines().flatMap((line) => ("subagent" in line ? [(line as { subagent: { calls: unknown[]; ended: string } }).subagent] : []));
  const ownLines = (c: ReturnType<typeof newCase>) => c.lines().filter((line) => (line as { own?: boolean }).own);
  const SUBAGENT_END = [
    "tool_use Bash agent",
    "system task_progress",
    "hook PreToolUse Bash",
    "tool_result agent",
    "text agent: Sub done.",
    "hook SubagentStop",
    "system task_updated",
    "system task_notification",
    "system background_tasks_changed",
  ];

  test("a background subagent with no ownTurn ends after the result, and no turn follows", async () => {
    const c = newCase();
    c.rules([{ answer: "I started the subagent.", subagent: { ...SUBAGENT, text: "Sub done.", background: true, delayMs: 50 } }]);
    const seen = await drivenTurn(c.cwd, "Start a subagent.", async (driver) => {
      await driver.until((frames) => systemFrames(frames, "background_tasks_changed").length === 2, "the subagent's end");
      // Long enough for a turn the program starts by itself to play to its result.
      await sleep(300);
    });
    assert.equal(resultFrames(seen).length, 1);
    assert.deepEqual(afterResult(seen), SUBAGENT_END);
    assert.equal(ownLines(c).length, 0);
  });

  test("a background subagent's Agent call carries run_in_background beside its description, type and prompt", async () => {
    const c = newCase();
    c.rules([{ answer: "I started the subagent.", subagent: { ...SUBAGENT, prompt: "Run echo sub-hello, then report.", background: true } }]);
    const seen = await drivenTurn(c.cwd, "Start a subagent.", async (driver) => {
      await driver.until((frames) => systemFrames(frames, "background_tasks_changed").length === 2, "the subagent's end");
    });
    const agent = toolUseBlocks(seen).find((block) => block.name === "Agent");
    assert.deepEqual(agent?.input, { description: "Run sub-hello", subagent_type: "general-purpose", prompt: "Run echo sub-hello, then report.", run_in_background: true });
  });

  test("callsBeforeResult plays that many of a background subagent's calls before the parent's result, and the rest after", async () => {
    const c = newCase();
    const calls = [
      { tool: "Bash", args: { command: "echo first" } },
      { tool: "Bash", args: { command: "echo second" } },
    ];
    c.rules([{ answer: "I started the subagent.", subagent: { ...SUBAGENT, calls, text: "Sub done.", background: true, delayMs: 50, callsBeforeResult: 1 } }]);
    const seen = await drivenTurn(c.cwd, "Start a subagent.", async (driver) => {
      await driver.until((frames) => systemFrames(frames, "background_tasks_changed").length === 2, "the subagent's end");
    });
    assert.deepEqual(labels(seen), [
      "system init",
      "tool_use Agent step",
      "hook PreToolUse Agent",
      "system background_tasks_changed",
      "system task_started",
      "hook SubagentStart",
      "tool_result step",
      "tool_use Bash agent",
      "system task_progress",
      "hook PreToolUse Bash",
      "tool_result agent",
      "text step: I started the subagent.",
      "hook Stop",
      "result",
      ...SUBAGENT_END,
    ]);
    const commands = hookInputs(seen, "PreToolUse").flatMap((input) => (input.tool_name === "Bash" ? [(input.tool_input as { command: string }).command] : []));
    assert.deepEqual(commands, ["echo first", "echo second"]);
    // The task still runs when the parent's turn stops.
    assert.equal((hookInputs(seen, "Stop")[0]?.background_tasks as unknown[] | undefined)?.length, 1);
    assert.deepEqual(
      subagentLines(c).map((line) => [line.calls.length, line.ended]),
      [[2, "completed"]],
    );
  });

  test("an interrupt while a background subagent waits stops it at once: killed, stopped, and no turn follows", async () => {
    const c = newCase();
    c.rules([{ answer: "I started the subagent.", subagent: { ...SUBAGENT, text: "Sub done.", background: true, delayMs: 3000, ownTurn: { answer: "The subagent finished." } } }]);
    const seen = await drivenTurn(c.cwd, "Start a subagent.", async (driver) => {
      await driver.until((frames) => resultFrames(frames).length === 1, "the first result");
      await driver.interrupt();
      // Well before the subagent's three seconds are up.
      await driver.until((frames) => systemFrames(frames, "background_tasks_changed").length === 2, "the stopped subagent's end", 1500);
      await sleep(300);
    });
    assert.deepEqual(afterResult(seen), ["system task_updated", "system task_notification", "system background_tasks_changed"]);
    assert.equal((systemFrames(seen, "task_updated")[0]?.patch as { status?: string } | undefined)?.status, "killed");
    assert.equal(systemFrames(seen, "task_notification")[0]?.status, "stopped");
    assert.equal(resultFrames(seen).length, 1);
    assert.deepEqual(
      subagentLines(c).map((line) => [line.calls.length, line.ended]),
      [[0, "stopped"]],
    );
    assert.equal(ownLines(c).length, 0);
  });

  test("when the prompt stream closes while a background subagent waits, the program plays it and its turn to the end before it exits", async () => {
    const c = newCase();
    c.rules([{ answer: "I started the subagent.", subagent: { ...SUBAGENT, text: "Sub done.", background: true, delayMs: 300, ownTurn: { answer: "The subagent finished." } } }]);
    const seen = await drivenTurn(c.cwd, "Start a subagent.", async (driver) => {
      await driver.until((frames) => resultFrames(frames).length === 1, "the first result");
      driver.end();
      await driver.until((frames) => resultFrames(frames).length === 2, "the turn the program starts by itself");
    });
    assert.deepEqual(afterResult(seen).slice(0, SUBAGENT_END.length), SUBAGENT_END);
    const own = resultFrames(seen)[1];
    assert.ok(own?.type === "result" && own.subtype === "success" && own.result === "The subagent finished.");
  });

  test("a goal rule's background subagent starts in the goal's first model turn, plays after the goal's result, and the program then starts a turn by itself", async () => {
    const c = newCase();
    const subagent = { ...SUBAGENT, text: "Sub done.", background: true, delayMs: 50, ownTurn: { answer: "The subagent finished." } };
    c.rules([{ goal: 2, answer: "The goal is met.", subagent }]);
    const seen = await hookedTurn(c.cwd, "/goal the tests pass", { results: 2 });
    const all = labels(seen);
    const first = all.indexOf("result");
    assert.deepEqual(all.slice(0, all.indexOf("text step: Working on the goal, model turn 1.") + 1), [
      "system init",
      "tool_use Agent step",
      "hook PreToolUse Agent",
      "system background_tasks_changed",
      "system task_started",
      "hook SubagentStart",
      "tool_result step",
      "text step: Working on the goal, model turn 1.",
    ]);
    assert.ok(first > all.indexOf("text step: The goal is met."), all.join("\n"));
    assert.deepEqual(all.slice(first + 1, first + 1 + SUBAGENT_END.length), SUBAGENT_END);
    assert.deepEqual(
      c.lines().filter((line) => line.goal).map((line) => line.goal),
      [
        { turn: 1, of: 2 },
        { turn: 2, of: 2 },
      ],
    );
    assert.equal(systemFrames(seen, "task_started")[0]?.is_backgrounded, true);
    assert.deepEqual(
      subagentLines(c).map((line) => line.ended),
      ["completed"],
    );
    const [goal, own] = resultFrames(seen);
    assert.ok(goal?.type === "result" && goal.subtype === "success" && goal.result === "The goal is met.");
    assert.ok(own?.type === "result" && own.subtype === "success" && own.result === "The subagent finished.");
    assert.equal(ownLines(c).length, 1);
  });
});
