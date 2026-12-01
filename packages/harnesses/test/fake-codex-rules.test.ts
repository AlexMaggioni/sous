// The fake codex's rules for the scenario tests: recall, status, system, session, fork, a person
// who steps in by hand with `codex resume <id>`, a goal set with thread/goal/set, and the
// program's own subagent. Each test
// drives the fake through the Codex adapter where the adapter can, and over JSON-RPC on stdio or a
// plain spawn where it cannot yet (fork, goal, by hand). test/fakes/lib.mjs documents each rule.

import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createHarness } from "../src/index.js";
import type { Step } from "../src/index.js";
import { Client as CallClient, REPORT, mcpServer } from "./helpers/fake-calls.js";

const FAKES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fakes");
const CODEX = join(FAKES, "codex");

if (!process.env.HOME || process.env.HOME === userInfo().homedir || !existsSync(process.env.HOME)) process.env.HOME = mkdtempSync(join(tmpdir(), "fake-codex-rules-home-"));
const ROOT = mkdtempSync(join(process.env.HOME, "fake-codex-rules-"));
delete process.env.FAKE_VERSION;

/** One line of the fake's request log. */
interface LogLine {
  program?: string;
  pid?: number;
  args?: string[];
  person?: string;
  ask?: { answers?: unknown; error?: string };
  sessionId: string;
  cwd?: string;
  prompt?: string;
  rule?: number | null;
  goal?: { turn: number; of: number };
  byHand?: boolean;
}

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

/** A folder with the fake's log, rules and threads, and the adapter on it. */
function newCase() {
  const dir = mkdtempSync(join(ROOT, "case-"));
  const cwd = join(dir, "project");
  const account = join(dir, "account");
  mkdirSync(cwd);
  mkdirSync(account);
  const log = join(dir, "fake.log");
  const rules = join(dir, "rules.json");
  writeFileSync(rules, "[]");
  process.env.FAKE_LOG = log;
  process.env.FAKE_RULES = rules;
  const harness = createHarness("codex", { path: CODEX, env: {} });
  return {
    dir,
    cwd,
    account,
    rules: (list: object[]) => writeFileSync(rules, JSON.stringify(list)),
    lines: (): LogLine[] => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as LogLine) : []),
    transcript: (id: string) => readFileSync(join(dir, "codex-threads", id), "utf8"),
    run: (fields: Partial<Step> & { prompt: string }) => harness.run({ cwd, account: { folder: account }, ...fields }),
  };
}

interface Notification {
  method: string;
  params: Record<string, unknown>;
}

/** A JSON-RPC client on `codex app-server`, for the methods the adapter does not send yet. */
class Client {
  readonly notes: Notification[] = [];
  /** Each message as it came: a notification's method, or "reply" and the request's id. */
  readonly received: string[] = [];
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private nextId = 0;
  private buffer = "";

  constructor(account: string) {
    this.child = spawn(CODEX, ["app-server"], { env: { ...process.env, CODEX_HOME: account }, stdio: ["pipe", "pipe", "pipe"] });
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let at;
      while ((at = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, at).trim();
        this.buffer = this.buffer.slice(at + 1);
        if (line) this.onMessage(JSON.parse(line) as { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string } });
      }
    });
  }

  private onMessage(message: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string } }) {
    this.received.push(message.method ?? `reply ${message.id}`);
    if (message.method) {
      this.notes.push({ method: message.method, params: message.params ?? {} });
      return;
    }
    const waiter = this.waiting.get(message.id ?? -1);
    if (!waiter) return;
    this.waiting.delete(message.id ?? -1);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  }

  static async open(account: string): Promise<Client> {
    const client = new Client(account);
    await client.request("initialize", { clientInfo: { name: "test", title: "test", version: "0" }, capabilities: { experimentalApi: true } });
    return client;
  }

  request<T = Record<string, unknown>>(method: string, params: Record<string, unknown>): Promise<T> {
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  }

  /** Waits until the notifications so far pass the check. */
  async until(check: (notes: Notification[]) => boolean, what: string, ms = 10_000): Promise<void> {
    const end = Date.now() + ms;
    while (!check(this.notes)) {
      if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
      await new Promise((done) => setTimeout(done, 20));
    }
  }

  close() {
    this.child.stdin.end();
  }
}

/** One turn started by the client, waited on to its turn/completed. */
async function clientTurn(client: Client, threadId: string, text: string, extra: Record<string, unknown> = {}): Promise<void> {
  const before = client.notes.filter((note) => note.method === "turn/completed" && note.params.threadId === threadId).length;
  await client.request("turn/start", { threadId, input: [{ type: "text", text, text_elements: [] }], ...extra });
  await client.until((notes) => notes.filter((note) => note.method === "turn/completed" && note.params.threadId === threadId).length > before, "turn/completed");
}

/** The fake started as a person starts `codex resume` in a terminal. stdin stays open, as a terminal's does. */
function byHand(args: string[], person: string | undefined): Promise<{ code: number | null; stderr: string }> {
  const env = { ...process.env };
  if (person === undefined) delete env.FAKE_PERSON;
  else env.FAKE_PERSON = person;
  const child = spawn(CODEX, args, { env, stdio: ["pipe", "pipe", "pipe"] });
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

const goalStatuses = (notes: Notification[]) => notes.filter((note) => note.method === "thread/goal/updated").map((note) => (note.params.goal as { status: string }).status);

describe("the fake codex's rules", () => {
  test("recall answers with the canary words of the same thread only", async () => {
    const c = newCase();
    c.rules([{ match: "^Recall", recall: true }]);
    const plum = await c.run({ prompt: "Remember the word PLUM." });
    const pelican = await c.run({ prompt: "Remember PELICAN-4417 for later." });
    const first = await c.run({ prompt: "Recall your words.", resume: plum.sessionId });
    const second = await c.run({ prompt: "Recall your words.", resume: pelican.sessionId });
    assert.equal(first.text, "PLUM");
    assert.equal(second.text, "PELICAN-4417");
    const fresh = await c.run({ prompt: "Recall your words." });
    assert.equal(fresh.text, "Nothing to recall.");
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

  test("status answers the status schema with the given statuses in turn", async () => {
    const c = newCase();
    c.rules([{ status: ["working", "working", { status: "done", result: "ok", message: "All tests pass." }] }]);
    // The adapter sends no output schema, so the client sends the turns with one, as Codex takes it.
    const client = await Client.open(c.account);
    const values: { status: string; result: unknown; message: unknown }[] = [];
    try {
      const threadId = (await client.request<{ thread: { id: string } }>("thread/start", { cwd: c.cwd })).thread.id;
      for (const text of ["Do the task.", "Continue the task.", "Continue the task."]) {
        await clientTurn(client, threadId, text, { outputSchema: STATUS_SCHEMA });
        const end = client.notes.filter((note) => note.method === "turn/completed").at(-1)!;
        const said = (end.params.turn as { items: { type: string; text?: string }[] }).items.filter((item) => item.type === "agentMessage").at(-1)?.text;
        values.push(JSON.parse(said ?? "null") as { status: string; result: unknown; message: unknown });
      }
    } finally {
      client.close();
    }
    assert.deepEqual(
      values.map((value) => value.status),
      ["working", "working", "done"],
    );
    assert.equal(values[0]?.result, null);
    assert.equal(typeof values[0]?.message, "string");
    assert.deepEqual(values[2], { status: "done", result: "ok", message: "All tests pass." });
  });

  test("system and session matchers pick the rule for one thread", async () => {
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

  test("a session matcher takes a regex on the thread id", async () => {
    const c = newCase();
    const plain = await c.run({ prompt: "Start." });
    c.rules([{ session: { match: `^${plain.sessionId.slice(0, 8)}` }, answer: "regex rule" }]);
    assert.equal((await c.run({ prompt: "Continue the task.", resume: plain.sessionId })).text, "regex rule");
    assert.equal((await c.run({ prompt: "Continue the task." })).text, "Fake codex answer.");
  });

  test("a fork gets a new id and its parent's words, and the parent never learns the fork's", async () => {
    const c = newCase();
    c.rules([{ match: "^Recall", recall: true }]);
    const parent = await c.run({ prompt: "Remember the word PLUM." });
    const before = c.transcript(parent.sessionId);
    const elsewhere = join(c.dir, "elsewhere");
    mkdirSync(elsewhere);
    const client = await Client.open(c.account);
    let forkId: string;
    try {
      const forked = await client.request<{ thread: { id: string; cwd: string }; model: string; cwd: string }>("thread/fork", { threadId: parent.sessionId, cwd: elsewhere });
      forkId = forked.thread.id;
      assert.equal(typeof forkId, "string");
      assert.notEqual(forkId, parent.sessionId);
      assert.equal(forked.thread.cwd, elsewhere);
      assert.equal(forked.cwd, elsewhere);
      assert.equal(typeof forked.model, "string");
      await clientTurn(client, forkId, "Remember KIWI too.");
      await assert.rejects(client.request("thread/fork", { threadId: randomUUID() }), /no rollout found/);
    } finally {
      client.close();
    }
    assert.equal(c.transcript(parent.sessionId), before);
    const turn = c.lines().find((line) => line.sessionId === forkId && line.prompt === "Remember KIWI too.");
    assert.equal(turn?.cwd, elsewhere);
    const fork = await c.run({ prompt: "Recall your words.", resume: forkId });
    assert.equal(fork.text, "PLUM KIWI");
    const again = await c.run({ prompt: "Recall your words.", resume: parent.sessionId });
    assert.equal(again.text, "PLUM");
  });

  test("codex resume by hand appends the person's line, exits 0 without reading stdin, and recall sees it", async () => {
    const c = newCase();
    c.rules([{ match: "^Recall", recall: true }]);
    const step = await c.run({ prompt: "Remember the word PLUM." });
    const args = ["resume", step.sessionId, "-C", c.cwd, "-m", "gpt-fake", "-c", "model_reasoning_effort=high", "--approve-for-me"];
    const ran = await byHand(args, "Also keep KIWI in mind.");
    assert.equal(ran.code, 0, ran.stderr);
    const last = c.transcript(step.sessionId).trim().split("\n").at(-1) ?? "";
    assert.deepEqual(JSON.parse(last), { role: "user", text: "Also keep KIWI in mind." });
    const logged = c.lines().filter((line) => line.byHand !== undefined);
    assert.equal(logged.length, 1);
    const { pid, ...rest } = logged[0]!;
    assert.equal(typeof pid, "number");
    assert.deepEqual(rest, { program: "codex", byHand: true, sessionId: step.sessionId, cwd: c.cwd, args, person: "Also keep KIWI in mind." });
    const recalled = await c.run({ prompt: "Recall your words.", resume: step.sessionId });
    assert.equal(recalled.text, "PLUM KIWI");
  });

  test("codex resume by hand without FAKE_PERSON types a line with KESTREL-5150, which recall sees", async () => {
    const c = newCase();
    c.rules([{ match: "^Recall", recall: true }]);
    const step = await c.run({ prompt: "Remember the word PLUM." });
    const ran = await byHand(["resume", step.sessionId], undefined);
    assert.equal(ran.code, 0, ran.stderr);
    assert.deepEqual(
      c.lines().filter((line) => line.byHand).map((line) => line.person),
      ["I stepped in. Keep this word in mind: KESTREL-5150."],
    );
    const recalled = await c.run({ prompt: "Recall your words.", resume: step.sessionId });
    assert.equal(recalled.text, "PLUM KESTREL-5150");
  });

  test("ask sends requestUserInput, and after a refusal the turn waits for turn/interrupt and ends interrupted", async () => {
    const c = newCase();
    c.rules([{ ask: "Which color do you want?", answer: "I went on." }]);
    const answer = await c.run({ prompt: "Do the task.", ask: true });
    assert.equal(answer.asked, "Which color do you want?");
    assert.equal(answer.text, "");
    assert.deepEqual(
      c.lines().filter((line) => line.ask).map((line) => line.ask),
      [{ answers: { question: { answers: ["The person will step into this session to answer you. End your turn now."] } } }],
    );
  });

  test("ask goes on to its answer when the client answers requestUserInput with an error", async () => {
    const c = newCase();
    c.rules([{ ask: "Which color do you want?", answer: "I went on." }]);
    const answer = await c.run({ prompt: "Do the task." });
    assert.equal(answer.text, "I went on.");
    assert.deepEqual(
      c.lines().filter((line) => line.ask).map((line) => line.ask),
      [{ error: "No one answers questions during a step. Ask the question in your answer instead." }],
    );
  });

  test("codex resume on an unknown thread fails, and other subcommands still exit 2", async () => {
    newCase();
    const ran = await byHand(["resume", randomUUID()], "Hello.");
    assert.notEqual(ran.code, 0);
    assert.match(ran.stderr, /No saved session found/);
    const other = await byHand(["exec", "hello"], "Hello.");
    assert.equal(other.code, 2);
  });

  test("a goal rule of 3 plays three turns with no turn/start, and the goal ends complete", async () => {
    const c = newCase();
    c.rules([{ goal: 3, answer: "The goal is met." }]);
    const client = await Client.open(c.account);
    try {
      const started = await client.request<{ thread: { id: string } }>("thread/start", { cwd: c.cwd });
      const threadId = started.thread.id;
      await client.request("thread/goal/set", { threadId, objective: "the tests pass" });
      await client.until((notes) => goalStatuses(notes).includes("complete") && notes.at(-1)?.method === "turn/completed", "the goal to complete");
      const notes = client.notes;
      const completed = notes.filter((note) => note.method === "turn/completed");
      assert.equal(notes.filter((note) => note.method === "turn/started").length, 3);
      assert.equal(completed.length, 3);
      assert.ok(completed.every((note) => (note.params.turn as { status: string }).status === "completed"));
      assert.deepEqual(goalStatuses(notes), ["active", "active", "complete"]);
      // complete comes after the second turn ends and before the last one does.
      const order = notes.filter((note) => note.method === "turn/completed" || note.method === "thread/goal/updated").map((note) => (note.method === "turn/completed" ? "turn" : goalStatuses([note])[0]));
      assert.deepEqual(order, ["turn", "active", "turn", "active", "complete", "turn"]);
      const said = notes.filter((note) => note.method === "item/completed").map((note) => (note.params.item as { text?: string }).text);
      assert.equal(said.at(-1), "The goal is met.");
      assert.deepEqual(
        c.lines().filter((line) => line.goal).map((line) => line.goal),
        [1, 2, 3].map((turn) => ({ turn, of: 3 })),
      );
      const got = await client.request<{ goal: { objective: string; status: string } | null }>("thread/goal/get", { threadId });
      assert.equal(got.goal?.objective, "the tests pass");
      assert.equal(got.goal?.status, "complete");
      await client.request("thread/goal/clear", { threadId });
      await client.until((all) => all.some((note) => note.method === "thread/goal/cleared" && note.params.threadId === threadId), "thread/goal/cleared");
      const gone = await client.request<{ goal: unknown }>("thread/goal/get", { threadId });
      assert.equal(gone.goal, null);
    } finally {
      client.close();
    }
  });

  test("a goal with no goal rule plays one turn that ends complete, and a plain turn plays no goal", async () => {
    const c = newCase();
    const client = await Client.open(c.account);
    try {
      const started = await client.request<{ thread: { id: string } }>("thread/start", { cwd: c.cwd });
      const threadId = started.thread.id;
      await client.request("thread/goal/set", { threadId, objective: "the tests pass" });
      await client.until((notes) => goalStatuses(notes).includes("complete") && notes.at(-1)?.method === "turn/completed", "the goal to complete");
      assert.equal(client.notes.filter((note) => note.method === "turn/completed").length, 1);
      assert.deepEqual(goalStatuses(client.notes), ["complete"]);
      assert.deepEqual(
        c.lines().filter((line) => line.goal).map((line) => line.goal),
        [{ turn: 1, of: 1 }],
      );
    } finally {
      client.close();
    }
    c.rules([{ goal: 3, answer: "The goal is met." }]);
    const plain = await c.run({ prompt: "the tests pass /goal" });
    assert.equal(plain.text, "Fake codex answer.");
    assert.equal(c.lines().filter((line) => line.goal).length, 1);
  });

  test("lateReply runs the turn to its end before it answers turn/start", async () => {
    const c = newCase();
    c.rules([{ lateReply: true, answer: "All done." }]);
    const client = await Client.open(c.account);
    try {
      const started = await client.request<{ thread: { id: string } }>("thread/start", { cwd: c.cwd });
      const threadId = started.thread.id;
      const reply = await client.request<{ turn: { id: string } }>("turn/start", { threadId, input: [{ type: "text", text: "hello", text_elements: [] }] });
      const replied = client.received.filter((entry) => entry.startsWith("reply ")).at(-1)!;
      const order = client.received.filter((entry) => entry === "turn/started" || entry === "turn/completed" || entry === replied);
      assert.deepEqual(order, ["turn/started", "turn/completed", replied]);
      const ended = client.notes.find((note) => note.method === "turn/completed")!.params.turn as { id: string; status: string };
      assert.deepEqual([ended.id, ended.status], [reply.turn.id, "completed"]);
      const said = client.notes.filter((note) => note.method === "item/completed").map((note) => (note.params.item as { text?: string }).text);
      assert.equal(said.at(-1), "All done.");
    } finally {
      client.close();
    }
  });
});

/** The sous server of a thread's config, at `url`. Without `approve`, each call asks first. */
const sousConfig = (url: string, approve = true) => ({ mcp_servers: { sous: { url, bearer_token_env_var: "SOUS_TEST_TOKEN", ...(approve ? { default_tools_approval_mode: "approve" } : {}) } } });

/** Waits until the notifications so far pass the check. */
async function untilNotes(client: CallClient, check: (notes: Notification[]) => boolean, what: string, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check(client.notes)) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 20));
  }
}

interface Item {
  type: string;
  id: string;
  kind?: string;
  tool?: string;
  text?: string;
  [key: string]: unknown;
}

const itemOf = (note: Notification) => note.params.item as Item;
const turnOf = (note: Notification) => note.params.turn as { id: string; rootTurnId?: string; status: string; itemsView: string; items: Item[]; error: unknown };

/**
 * The notifications a subagent test reads, one short line each, with "parent" for the step's
 * thread and "child" for any other. A status line shows only a child's status.
 */
function noteLabels(notes: Notification[], parent: string): string[] {
  return notes.flatMap((note) => {
    const who = note.params.threadId === parent ? "parent" : "child";
    if (note.method === "turn/started" || note.method === "turn/completed") return [`${note.method} ${who}`];
    if (note.method === "thread/status/changed") return who === "child" ? [`status child ${(note.params.status as { type: string }).type}`] : [];
    if (note.method !== "item/started" && note.method !== "item/completed") return [];
    const item = itemOf(note);
    if (item.type === "userMessage") return [];
    return [`${note.method} ${who} ${item.type}${item.type === "subAgentActivity" ? ` ${item.kind}` : item.type === "collabAgentToolCall" ? ` ${item.tool}` : ""}`];
  });
}

/** The subAgentActivity items of one kind, with the notification they came in. */
const activities = (notes: Notification[], kind: string) => notes.filter((note) => note.method.startsWith("item/") && itemOf(note)?.type === "subAgentActivity" && itemOf(note).kind === kind);

describe("the fake codex's subagents", () => {
  const SUBAGENT = { type: "report_then_kiwi", description: "Report, then say KIWI.", calls: [REPORT], text: "KIWI" };

  test("a subagent rule plays the child as spike S5 recorded: subAgentActivity, the child's turn on its own thread, and the wait", async () => {
    const server = await mcpServer();
    const c = newCase();
    c.rules([{ answer: "Parent done.", calls: [REPORT], subagent: SUBAGENT }]);
    const client = await CallClient.open(c.account, [], { SOUS_TEST_TOKEN: "tok-1234" });
    try {
      const parent = await client.thread({ cwd: c.cwd, config: sousConfig(server.url) });
      await client.turn(parent, "Start a subagent.");
      const notes = client.notes;
      assert.deepEqual(noteLabels(notes, parent), [
        "turn/started parent",
        "item/started parent mcpToolCall",
        "item/completed parent mcpToolCall",
        "item/started parent subAgentActivity started",
        "status child idle",
        "item/completed parent subAgentActivity started",
        "status child active",
        "turn/started child",
        "item/started parent collabAgentToolCall wait",
        "item/started child mcpToolCall",
        "item/completed child mcpToolCall",
        "item/started child agentMessage",
        "item/completed child agentMessage",
        "item/started parent subAgentActivity completed",
        "status child idle",
        "turn/completed child",
        "item/completed parent subAgentActivity completed",
        "item/completed parent collabAgentToolCall wait",
        "item/started parent agentMessage",
        "item/completed parent agentMessage",
        "turn/completed parent",
      ]);
      const parentTurn = turnOf(notes.find((note) => note.method === "turn/started" && note.params.threadId === parent)!);
      assert.equal(parentTurn.rootTurnId, parentTurn.id);
      const [started] = activities(notes, "started");
      const startedItem = itemOf(started!);
      const child = String(startedItem.agentThreadId);
      assert.notEqual(child, parent);
      assert.equal(started!.params.threadId, parent);
      assert.equal(started!.params.turnId, parentTurn.id);
      assert.match(startedItem.id, /^call_[0-9a-f]{32}$/);
      assert.equal(startedItem.agentPath, "/root/report_then_kiwi");
      assert.ok("model" in startedItem && "reasoningEffort" in startedItem && "startedAtMs" in startedItem && "completedAtMs" in startedItem);
      const childTurn = turnOf(notes.find((note) => note.method === "turn/started" && note.params.threadId === child)!);
      assert.equal(childTurn.rootTurnId, parentTurn.id);
      const [completedStart] = activities(notes, "completed");
      const completedItem = itemOf(completedStart!);
      assert.equal(completedItem.id, `subagent-completed-${childTurn.id}`);
      assert.equal(completedItem.agentThreadId, child);
      assert.equal(completedStart!.params.turnId, parentTurn.id);
      for (const note of notes.filter((note) => note.method.startsWith("item/") && note.params.threadId === child)) assert.equal(note.params.turnId, childTurn.id);
      const childEnd = turnOf(notes.find((note) => note.method === "turn/completed" && note.params.threadId === child)!);
      assert.deepEqual([childEnd.id, childEnd.rootTurnId, childEnd.status, childEnd.itemsView], [childTurn.id, parentTurn.id, "completed", "summary"]);
      assert.deepEqual(childEnd.items.map((item) => [item.type, item.text]), [["agentMessage", "KIWI"]]);
      const wait = notes.filter((note) => note.method.startsWith("item/") && itemOf(note)?.type === "collabAgentToolCall").map((note) => itemOf(note));
      assert.deepEqual(wait.map((item) => [item.tool, item.status, item.senderThreadId, item.receiverThreadIds]), [
        ["wait", "inProgress", parent, []],
        ["wait", "completed", parent, []],
      ]);
      assert.ok(notes.some((note) => note.method === "thread/tokenUsage/updated" && note.params.threadId === child && note.params.turnId === childTurn.id));
      // No frame names the child before subAgentActivity, and none carries a spawn or the child's task.
      assert.equal(notes.filter((note) => note.method === "thread/started" && (note.params.thread as { id: string }).id === child).length, 0);
      assert.equal(notes.filter((note) => note.method.startsWith("item/") && itemOf(note)?.tool === "spawnAgent").length, 0);
      const metas = server.metas() as Array<Record<string, unknown> & { "x-codex-turn-metadata": Record<string, unknown> }>;
      assert.equal(metas.length, 2);
      assert.equal("parent_thread_id" in metas[0]!["x-codex-turn-metadata"], false);
      const meta = metas[1]!;
      assert.deepEqual([meta.threadId, meta.sessionId, meta.windowId], [child, parent, `${child}:0`]);
      const turnMeta = meta["x-codex-turn-metadata"];
      assert.deepEqual(
        [turnMeta.thread_id, turnMeta.session_id, turnMeta.parent_thread_id, turnMeta.turn_id, turnMeta.subagent_kind, turnMeta.thread_source],
        [child, parent, parent, childTurn.id, "thread_spawn", "subagent"],
      );
      assert.equal("user_input_requested_during_turn" in turnMeta, false);
    } finally {
      client.close();
      await server.close();
    }
  });

  test("a background subagent goes on after the parent's turn ends, and its subAgentActivity completed comes late with the old turn id", async () => {
    const server = await mcpServer();
    const c = newCase();
    c.rules([{ answer: "I started it.", subagent: { ...SUBAGENT, background: true, delayMs: 50 } }]);
    const client = await CallClient.open(c.account, [], { SOUS_TEST_TOKEN: "tok-1234" });
    try {
      const parent = await client.thread({ cwd: c.cwd, config: sousConfig(server.url) });
      await client.turn(parent, "Start a subagent.");
      await untilNotes(client, (notes) => activities(notes, "completed").some((note) => note.method === "item/completed"), "the late subAgentActivity completed");
      assert.deepEqual(noteLabels(client.notes, parent), [
        "turn/started parent",
        "item/started parent subAgentActivity started",
        "status child idle",
        "item/completed parent subAgentActivity started",
        "status child active",
        "turn/started child",
        "item/started parent agentMessage",
        "item/completed parent agentMessage",
        "turn/completed parent",
        "item/started child mcpToolCall",
        "item/completed child mcpToolCall",
        "item/started child agentMessage",
        "item/completed child agentMessage",
        "status child idle",
        "turn/completed child",
        "item/started parent subAgentActivity completed",
        "item/completed parent subAgentActivity completed",
      ]);
      const parentTurn = turnOf(client.notes.find((note) => note.method === "turn/started" && note.params.threadId === parent)!);
      assert.deepEqual(activities(client.notes, "completed").map((note) => note.params.turnId), [parentTurn.id, parentTurn.id]);
      assert.equal(server.metas().length, 1);
    } finally {
      client.close();
      await server.close();
    }
  });

  test("lateInNextTurn holds the late subAgentActivity completed until the next turn starts, with the first turn's id", async () => {
    const server = await mcpServer();
    const c = newCase();
    c.rules([{ match: "Start", answer: "I started it.", subagent: { ...SUBAGENT, background: true, lateInNextTurn: true } }, { answer: "Next done.", calls: [] }]);
    const client = await CallClient.open(c.account, [], { SOUS_TEST_TOKEN: "tok-1234" });
    try {
      const parent = await client.thread({ cwd: c.cwd, config: sousConfig(server.url) });
      await client.turn(parent, "Start a subagent.");
      await untilNotes(client, (notes) => notes.some((note) => note.method === "turn/completed" && note.params.threadId !== parent), "the child's turn/completed");
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(activities(client.notes, "completed").length, 0);
      await client.turn(parent, "Go on.");
      const parentTurns = client.notes.filter((note) => note.method === "turn/started" && note.params.threadId === parent).map((note) => turnOf(note).id);
      assert.equal(parentTurns.length, 2);
      const labels = noteLabels(client.notes, parent);
      const next = labels.lastIndexOf("turn/started parent");
      assert.deepEqual(labels.slice(next), [
        "turn/started parent",
        "item/started parent subAgentActivity completed",
        "item/completed parent subAgentActivity completed",
        "item/started parent agentMessage",
        "item/completed parent agentMessage",
        "turn/completed parent",
      ]);
      assert.deepEqual(activities(client.notes, "completed").map((note) => note.params.turnId), [parentTurns[0], parentTurns[0]]);
    } finally {
      client.close();
      await server.close();
    }
  });

  test("a child's approval request carries the child's thread and turn ids and _meta.tool_name, after its waitingOnApproval status", async () => {
    const server = await mcpServer();
    const c = newCase();
    c.rules([{ answer: "Parent done.", subagent: SUBAGENT }]);
    const client = await CallClient.open(c.account, [], { SOUS_TEST_TOKEN: "tok-1234" });
    try {
      const parent = await client.thread({ cwd: c.cwd, config: sousConfig(server.url, false) });
      await client.turn(parent, "Start a subagent.");
      assert.equal(activities(client.notes, "started").length, 2);
      const child = String(itemOf(activities(client.notes, "started")[0]!).agentThreadId);
      const childTurn = turnOf(client.notes.find((note) => note.method === "turn/started" && note.params.threadId === child)!).id;
      const asks = client.requests.filter((request) => request.method === "mcpServer/elicitation/request");
      assert.equal(asks.length, 1);
      assert.deepEqual([asks[0]!.params.threadId, asks[0]!.params.turnId, asks[0]!.params.serverName], [child, childTurn, "sous"]);
      assert.equal((asks[0]!.params._meta as { tool_name?: string }).tool_name, "report");
      const flags = client.notes.filter((note) => note.method === "thread/status/changed" && note.params.threadId === child).map((note) => (note.params.status as { activeFlags?: string[] }).activeFlags);
      assert.deepEqual(flags, [undefined, [], ["waitingOnApproval"], [], undefined]);
    } finally {
      client.close();
      await server.close();
    }
  });

  /** The id of the parent thread's last turn/started. */
  const lastParentTurn = (client: CallClient, parent: string) => turnOf(client.notes.filter((note) => note.method === "turn/started" && note.params.threadId === parent).at(-1)!).id;
  const childEnded = (notes: Notification[], parent: string) => notes.some((note) => note.method === "turn/completed" && note.params.threadId !== parent);
  const steerText = (text: string) => [{ type: "text", text, text_elements: [] }];
  /** The fake's subagent log lines. */
  const subagentLines = (c: ReturnType<typeof newCase>) => c.lines().flatMap((line) => ("subagent" in line ? [(line as { subagent: { calls: unknown[]; ended: string } }).subagent] : []));

  // In S5's frames-nowait.jsonl the parent's turn/completed comes before the child's, so a
  // background child's parent turn is over while the child runs.
  test("a turn/interrupt after a background child's parent turn completed finds no turn, and the child plays out", async () => {
    const server = await mcpServer();
    const c = newCase();
    c.rules([{ answer: "I started it.", subagent: { ...SUBAGENT, background: true, delayMs: 300 } }]);
    const client = await CallClient.open(c.account, [], { SOUS_TEST_TOKEN: "tok-1234" });
    try {
      const parent = await client.thread({ cwd: c.cwd, config: sousConfig(server.url) });
      await client.turn(parent, "Start a subagent.");
      const parentTurn = lastParentTurn(client, parent);
      assert.deepEqual(await client.request("turn/interrupt", { threadId: parent, turnId: parentTurn }), {});
      await untilNotes(client, (notes) => activities(notes, "completed").length === 2, "the late subAgentActivity completed");
      const childEnd = turnOf(client.notes.find((note) => note.method === "turn/completed" && note.params.threadId !== parent)!);
      assert.deepEqual([childEnd.status, childEnd.items.length], ["completed", 1]);
      assert.equal(activities(client.notes, "interrupted").length, 0);
      assert.deepEqual(activities(client.notes, "completed").map((note) => note.params.turnId), [parentTurn, parentTurn]);
      assert.equal(server.metas().length, 1);
      assert.deepEqual(subagentLines(c).map((line) => [line.calls.length, line.ended]), [[1, "completed"]]);
    } finally {
      client.close();
      await server.close();
    }
  });

  test("a turn/steer after a background child's parent turn completed fails with no active turn, as 0.169.0 does", async () => {
    const server = await mcpServer();
    const c = newCase();
    c.rules([{ answer: "I started it.", subagent: { ...SUBAGENT, background: true, delayMs: 300 } }]);
    const client = await CallClient.open(c.account, [], { SOUS_TEST_TOKEN: "tok-1234" });
    try {
      const parent = await client.thread({ cwd: c.cwd, config: sousConfig(server.url) });
      await client.turn(parent, "Start a subagent.");
      const parentTurn = lastParentTurn(client, parent);
      await assert.rejects(client.request("turn/steer", { threadId: parent, input: steerText("Also say PEAR."), expectedTurnId: parentTurn }), { code: -32600, message: "no active turn to steer" });
      await untilNotes(client, (notes) => childEnded(notes, parent), "the child's turn/completed");
      assert.equal(client.notes.filter((note) => note.method.startsWith("item/") && itemOf(note)?.type === "userMessage").length, 0);
    } finally {
      client.close();
      await server.close();
    }
  });

  test("a turn/steer while a foreground child waits finds the parent's turn", async () => {
    const server = await mcpServer();
    const c = newCase();
    c.rules([{ answer: "Parent done.", subagent: { ...SUBAGENT, delayMs: 600 } }]);
    const client = await CallClient.open(c.account, [], { SOUS_TEST_TOKEN: "tok-1234" });
    try {
      const parent = await client.thread({ cwd: c.cwd, config: sousConfig(server.url) });
      await client.request("turn/start", { threadId: parent, input: steerText("Start a subagent.") });
      await untilNotes(client, (notes) => notes.some((note) => note.method === "turn/started" && note.params.threadId !== parent), "the child's turn/started");
      const parentTurn = lastParentTurn(client, parent);
      const steered = await client.request<{ turnId: string }>("turn/steer", { threadId: parent, input: steerText("Also say PEAR."), expectedTurnId: parentTurn });
      assert.equal(steered.turnId, parentTurn);
      await untilNotes(client, (notes) => notes.some((note) => note.method === "turn/completed" && note.params.threadId === parent), "the parent's turn/completed");
      const parentEnd = turnOf(client.notes.find((note) => note.method === "turn/completed" && note.params.threadId === parent)!);
      assert.equal(parentEnd.status, "completed");
    } finally {
      client.close();
      await server.close();
    }
  });

  test("a turn/interrupt while a foreground child waits stops the child, then ends the parent's turn as interrupted", async () => {
    const server = await mcpServer();
    const c = newCase();
    c.rules([{ answer: "Parent done.", subagent: { ...SUBAGENT, delayMs: 3000 } }]);
    const client = await CallClient.open(c.account, [], { SOUS_TEST_TOKEN: "tok-1234" });
    try {
      const parent = await client.thread({ cwd: c.cwd, config: sousConfig(server.url) });
      await client.request("turn/start", { threadId: parent, input: steerText("Start a subagent.") });
      await untilNotes(client, (notes) => notes.some((note) => note.method === "turn/started" && note.params.threadId !== parent), "the child's turn/started");
      await client.request("turn/interrupt", { threadId: parent, turnId: lastParentTurn(client, parent) });
      // Well before the child's three seconds are up.
      await untilNotes(client, (notes) => notes.some((note) => note.method === "turn/completed" && note.params.threadId === parent), "the parent's turn/completed", 1500);
      assert.deepEqual(noteLabels(client.notes, parent), [
        "turn/started parent",
        "item/started parent subAgentActivity started",
        "status child idle",
        "item/completed parent subAgentActivity started",
        "status child active",
        "turn/started child",
        "item/started parent collabAgentToolCall wait",
        "item/started parent subAgentActivity interrupted",
        "status child idle",
        "turn/completed child",
        "item/completed parent subAgentActivity interrupted",
        "item/completed parent collabAgentToolCall wait",
        "turn/completed parent",
      ]);
      const ends = client.notes.filter((note) => note.method === "turn/completed").map((note) => turnOf(note).status);
      assert.deepEqual(ends, ["interrupted", "interrupted"]);
      assert.equal(server.metas().length, 0);
    } finally {
      client.close();
      await server.close();
    }
  });
});
