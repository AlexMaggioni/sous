// The parts the fake-tool-calls tests share: a small MCP server that records what it got, a turn
// of the SDK on the fake claude, a JSON-RPC client on the fake codex, and readers of the fake's log.

import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { query, type Options, type SDKMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";

export const FAKES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../test/fakes");
export const CLAUDE = join(FAKES, "claude");
export const CODEX = join(FAKES, "codex");
export const TOKEN = "Bearer tok-1234";

/** What a call logs: its tool, its arguments, the server it named, and the reply it got. */
export interface CallLine {
  tool: string;
  args?: unknown;
  server?: string;
  reply: { text?: string; isError?: boolean; status?: number; error?: string; refused?: string };
  approval?: { action?: string; error?: unknown };
}

/** One line of the fake's log, with the fields these tests read. */
export interface Line {
  prompt?: string;
  rule?: number | null;
  calls?: CallLine[];
  continued?: boolean;
  stopHook?: { active: boolean; blocked: boolean; answer?: unknown; ignored?: boolean };
  preToolUse?: { tool: string; input: unknown; answers: unknown[]; denied: boolean; reason?: string };
}

/** One JSON-RPC message the MCP server got, with its auth header. */
export interface Got {
  method: string;
  id?: unknown;
  params?: { name?: string; arguments?: unknown; _meta?: Record<string, unknown> };
  auth?: string;
  session?: string;
}

/** The description the test server's tools/list gives the report tool. */
export const REPORT_DESCRIPTION = "Tell the test how the task stands.";

/**
 * A small MCP server on 127.0.0.1. It answers 403 to a call without `token`, when it has one, and
 * `status` with no body to every request, when it has one.
 */
export async function mcpServer(token?: string, { status }: { status?: number } = {}) {
  const got: Got[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      const headers: IncomingHttpHeaders = request.headers;
      const message = JSON.parse(body) as { id?: unknown; method: string; params?: Got["params"] };
      got.push({ method: message.method, id: message.id, params: message.params, auth: headers.authorization, session: headers["mcp-session-id"] as string | undefined });
      if (status !== undefined) {
        response.writeHead(status).end();
        return;
      }
      if (token && headers.authorization !== token) {
        response.writeHead(403).end();
        return;
      }
      if (message.id === undefined) {
        response.writeHead(202).end();
        return;
      }
      // As sous's endpoint does, so Claude Code falls back to initialize (spike S4).
      if (message.method === "server/discover") {
        response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32600, message: "Unsupported MCP-Protocol-Version." } }));
        return;
      }
      const results: Record<string, unknown> = {
        initialize: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "test", version: "0" } },
        "tools/list": { tools: [{ name: "report", description: REPORT_DESCRIPTION, inputSchema: { type: "object" } }] },
        "tools/call": { content: [{ type: "text", text: `Recorded ${message.params?.name}.` }], isError: message.params?.name === "fails" },
      };
      response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "session-1" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: results[message.method] ?? {} }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/s/one/mcp`;
  return {
    url,
    got,
    calls: () => got.filter((entry) => entry.method === "tools/call").map((entry) => ({ tool: entry.params?.name, args: entry.params?.arguments, auth: entry.auth })),
    metas: () => got.filter((entry) => entry.method === "tools/call").map((entry) => entry.params?._meta),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** A URL where nothing listens: a server that was open, then closed. */
export async function closedUrl(): Promise<string> {
  const server = await mcpServer();
  await server.close();
  return server.url;
}

export const logged = (lines: object[]): Line[] => lines as Line[];
export const callLines = (lines: object[]): CallLine[] => logged(lines).flatMap((line) => line.calls ?? []);
export const hookLines = (lines: object[]) => logged(lines).filter((line) => line.stopHook).map((line) => line.stopHook!);

export const REPORT = { tool: "report", args: { status: "done", result: { fixed: true } } };


/** The tool_use blocks of the assistant messages, in order. */
export const toolUses = (messages: SDKMessage[]) =>
  messages.flatMap((message) => (message.type === "assistant" ? message.message.content : [])).flatMap((block) => (block.type === "tool_use" ? [block] : []));

/** The tool_result blocks of the user messages, in order. */
export const toolResults = (messages: SDKMessage[]) =>
  messages.flatMap((message) => {
    if (message.type !== "user" || typeof message.message.content === "string") return [];
    return message.message.content.flatMap((block) => (block.type === "tool_result" ? [block] : []));
  });

/** A Stop hook command that blocks the first stop and lets every later one pass. It keeps each input. */
export function stopHook(dir: string) {
  const script = join(dir, "stop-hook.mjs");
  const log = join(dir, "hook-inputs.log");
  const reason = "You have not reported. Call report, then end your turn.";
  writeFileSync(
    script,
    [
      'import { appendFileSync, existsSync, writeFileSync } from "node:fs";',
      "const [log, seen] = process.argv.slice(2);",
      'let input = "";',
      "for await (const chunk of process.stdin) input += chunk;",
      'appendFileSync(log, JSON.stringify(JSON.parse(input)) + "\\n");',
      "if (!existsSync(seen)) {",
      '  writeFileSync(seen, "1");',
      `  process.stdout.write(JSON.stringify({ decision: "block", reason: ${JSON.stringify(reason)} }));`,
      "}",
    ].join("\n"),
  );
  const command = [process.execPath, script, log, join(dir, "hook-seen")].map((part) => JSON.stringify(part)).join(" ");
  return {
    reason,
    config: { Stop: [{ hooks: [{ type: "command", command, timeout: 30 }] }] },
    inputs: (): { hook_event_name: string; session_id: string; stop_hook_active: boolean; last_assistant_message: string }[] =>
      existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [],
  };
}

/** One query() of the SDK on the fake claude, with a prompt stream that closes at the first result. */
export async function sdkTurn(cwd: string, prompt: string, options: Partial<Options> = {}): Promise<SDKMessage[]> {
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

export const resultText = (messages: SDKMessage[]): string | undefined => {
  const result = messages.find((message) => message.type === "result");
  return result?.type === "result" && result.subtype === "success" ? result.result : undefined;
};

/** The texts of the user messages the program wrote into its stream. */
export const userTexts = (messages: SDKMessage[]): string[] =>
  messages.flatMap((message) => {
    if (message.type !== "user") return [];
    const content = message.message.content;
    if (typeof content === "string") return [content];
    return content.flatMap((block) => (block.type === "text" ? [block.text] : []));
  });

export interface Notification {
  method: string;
  params: Record<string, unknown>;
}

/** A JSON-RPC client on the fake `codex app-server`. It records each request the server sends and answers it with an error. */
export class Client {
  readonly notes: Notification[] = [];
  readonly requests: Notification[] = [];
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private nextId = 0;
  private buffer = "";

  private constructor(account: string, args: string[], env: Record<string, string>) {
    this.child = spawn(CODEX, ["app-server", ...args], { env: { ...process.env, CODEX_HOME: account, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let at;
      while ((at = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, at).trim();
        this.buffer = this.buffer.slice(at + 1);
        if (line) this.onMessage(JSON.parse(line) as { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string; code?: number } });
      }
    });
  }

  private onMessage(message: { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string; code?: number } }) {
    if (message.method && message.id !== undefined) {
      this.requests.push({ method: message.method, params: message.params ?? {} });
      this.child.stdin.write(`${JSON.stringify({ id: message.id, error: { code: -32601, message: "The test answers no request." } })}\n`);
      return;
    }
    if (message.method) {
      this.notes.push({ method: message.method, params: message.params ?? {} });
      return;
    }
    const waiter = this.waiting.get(Number(message.id));
    if (!waiter) return;
    this.waiting.delete(Number(message.id));
    // The error keeps its JSON-RPC code, so a test can check it.
    if (message.error) waiter.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
    else waiter.resolve(message.result);
  }

  static async open(account: string, args: string[] = [], env: Record<string, string> = {}): Promise<Client> {
    const client = new Client(account, args, env);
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

  async thread(params: Record<string, unknown>): Promise<string> {
    const started = await this.request<{ thread: { id: string } }>("thread/start", params);
    return started.thread.id;
  }

  /** One turn, waited on to its turn/completed. */
  async turn(threadId: string, text: string, settings: Record<string, unknown> = {}): Promise<void> {
    const ended = () => this.notes.filter((note) => note.method === "turn/completed" && note.params.threadId === threadId).length;
    const before = ended();
    await this.request("turn/start", { threadId, input: [{ type: "text", text, text_elements: [] }], ...settings });
    const end = Date.now() + 10_000;
    while (ended() === before) {
      if (Date.now() > end) assert.fail("timed out waiting for turn/completed");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  close() {
    this.child.stdin.end();
  }
}
