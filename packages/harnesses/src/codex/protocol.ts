// The notifications of a Codex turn that add to what the step counts: its tokens, rate limits,
// tool calls, answer text and errors, and the stops sous's Stop hook refused. runCodex keeps the
// ones that move the turn along: turn/started, the goal's updates and turn/completed. A child
// thread the step's thread started (codex/subagents.ts) adds its tokens, and its items go to the
// history and its calls to the tool calls with subagent set, never to the answer text.

import { addUsage, noUsage } from "../failure.js";
import type { HistoryEntry, StepEvents, StepResult, Usage } from "../types.js";
import { mergeLimits, turnUsage } from "./config.js";
import type { AccountRateLimitsUpdatedNotification } from "./generated/v2/AccountRateLimitsUpdatedNotification.js";
import type { ErrorNotification } from "./generated/v2/ErrorNotification.js";
import type { ItemStartedNotification } from "./generated/v2/ItemStartedNotification.js";
import type { RateLimitSnapshot } from "./generated/v2/RateLimitSnapshot.js";
import type { ThreadTokenUsageUpdatedNotification } from "./generated/v2/ThreadTokenUsageUpdatedNotification.js";
import type { TurnError } from "./generated/v2/TurnError.js";

type Item = ItemStartedNotification["item"];
type Log = (entry: Omit<HistoryEntry, "at">) => void;
type ToolCall = NonNullable<StepResult["toolCalls"]>[number];

/** The params of hook/completed. The generated types leave this notification out. */
interface HookCompleted {
  threadId: string;
  run: { eventName: string; status: string; source?: string };
}

/** What a step counts from its turn's notifications. */
export interface Tally {
  /** The last answer or review text. */
  text: string;
  spent: Usage;
  /** Each thread's total tokens at its last usage update, since a repeat carries the same usage. */
  totals: Map<string, number>;
  /** The last error Codex will not retry. */
  lastError?: TurnError;
  /** The stops sous's Stop hook refused. */
  refusedStops: number;
  limits: Map<string, RateLimitSnapshot>;
  /** The item id of the call each MCP server runs now on a thread, by "thread:server", since an MCP approval names only the server. */
  running: Map<string, string>;
  /** The step's tool calls and its children's, by item id, in the order they started. */
  calls: Map<string, ToolCall>;
}

export const newTally = (): Tally => ({ text: "", spent: noUsage(), totals: new Map(), refusedStops: 0, limits: new Map(), running: new Map(), calls: new Map() });

/** The step's thread, its current turn, and whether a thread is one of its children (none when child is absent). */
export interface TallyIds {
  threadId?: string;
  turnId?: string;
  child?: (threadId: string) => boolean;
}

/**
 * Adds a notification on the step's thread or one of its children to the tally. An item of the
 * step's thread from another turn than the current one, which Codex may send late, counts for
 * nothing. A blocked stop hook counts as a refused stop when it came from the step's thread's own
 * config, where sous puts its hook, so a person's own Stop hook never counts.
 */
export function tallyNotification(method: string, params: unknown, tally: Tally, ids: TallyIds, history: Log, events: StepEvents): void {
  const { threadId, turnId } = (params ?? {}) as { threadId?: string; turnId?: string };
  const own = threadId !== undefined && threadId === ids.threadId;
  const child = !own && threadId !== undefined && ids.child?.(threadId) === true;
  const log: Log = child ? (entry) => history({ ...entry, subagent: threadId }) : history;
  switch (method) {
    case "thread/tokenUsage/updated": {
      const p = params as ThreadTokenUsageUpdatedNotification;
      if (!child && (!own || p.turnId !== ids.turnId)) break;
      if (p.tokenUsage.total.totalTokens === tally.totals.get(p.threadId)) break;
      tally.totals.set(p.threadId, p.tokenUsage.total.totalTokens);
      tally.spent = addUsage(tally.spent, turnUsage(p.tokenUsage.last));
      events.usage?.(tally.spent);
      break;
    }
    case "account/rateLimits/updated": {
      const { rateLimits } = params as AccountRateLimitsUpdatedNotification;
      const id = rateLimits.limitId ?? "codex";
      tally.limits.set(id, mergeLimits(tally.limits.get(id), rateLimits));
      break;
    }
    case "item/started":
    case "item/completed": {
      if (!child && (!own || (ids.turnId !== undefined && turnId !== ids.turnId))) break;
      const { item } = params as ItemStartedNotification;
      const calls = new Calls(tally, threadId!, child);
      if (method === "item/started") itemStarted(item, log, calls);
      else {
        const text = itemCompleted(item, log, calls);
        if (own && text !== undefined) tally.text = text;
      }
      break;
    }
    case "error": {
      const p = params as ErrorNotification;
      if (!own && !child) break;
      if (own && !p.willRetry) tally.lastError = p.error;
      log({ role: "assistant", kind: "error", text: p.error.message, isError: true });
      break;
    }
    case "hook/completed": {
      const { run } = params as HookCompleted;
      if (own && run.eventName === "stop" && run.status === "blocked" && run.source === "sessionFlags") tally.refusedStops++;
      break;
    }
  }
}

/** The tool calls of one thread: each one's start, its MCP server's running call, and its end. */
class Calls {
  constructor(
    private readonly tally: Tally,
    private readonly thread: string,
    private readonly child: boolean,
  ) {}

  start(id: string, tool: string, args: unknown, server?: string): void {
    if (server !== undefined) this.tally.running.set(`${this.thread}:${server}`, id);
    if (!this.tally.calls.has(id)) this.tally.calls.set(id, { tool, id, args, ...(this.child ? { subagent: this.thread } : {}) });
  }

  end(id: string, error: string | undefined, server?: string): void {
    if (server !== undefined && this.tally.running.get(`${this.thread}:${server}`) === id) this.tally.running.delete(`${this.thread}:${server}`);
    const call = this.tally.calls.get(id);
    if (call && error !== undefined) call.error = error;
  }
}

/** Records a tool call when its item starts. An MCP call also notes the call its server runs now. */
function itemStarted(item: Item, history: Log, calls: Calls): void {
  if (item.type === "commandExecution") {
    calls.start(item.id, "Bash", { command: item.command });
    history({ role: "assistant", kind: "toolCall", text: item.command, toolName: "Bash" });
  } else if (item.type === "fileChange") {
    const paths = item.changes.map((change) => change.path);
    calls.start(item.id, "Edit", { paths });
    history({ role: "assistant", kind: "toolCall", text: paths.join("\n"), toolName: "Edit" });
  } else if (item.type === "mcpToolCall") {
    const tool = `mcp__${item.server}__${item.tool}`;
    calls.start(item.id, tool, item.arguments ?? {}, item.server);
    history({ role: "assistant", kind: "toolCall", text: JSON.stringify(item.arguments ?? {}), toolName: tool });
  }
}

/** Records an item that completed, and gives the text of the answer or the review it carries. */
function itemCompleted(item: Item, history: Log, calls: Calls): string | undefined {
  if (item.type === "agentMessage") {
    history({ role: "assistant", kind: "text", text: item.text });
    return item.text;
  }
  if (item.type === "exitedReviewMode") {
    history({ role: "assistant", kind: "text", text: item.review });
    return item.review;
  }
  if (item.type === "commandExecution") {
    const failed = item.status !== "completed" || (item.exitCode !== null && item.exitCode !== 0);
    calls.end(item.id, failed ? (item.aggregatedOutput ?? item.status) : undefined);
    history({ role: "tool", kind: "toolResult", text: item.aggregatedOutput ?? "", ...(failed ? { isError: true } : {}) });
  } else if (item.type === "fileChange") {
    calls.end(item.id, item.status !== "completed" ? item.status : undefined);
    history({ role: "tool", kind: "toolResult", text: item.status, ...(item.status !== "completed" ? { isError: true } : {}) });
  } else if (item.type === "mcpToolCall") {
    const failed = item.error !== null || item.status !== "completed";
    calls.end(item.id, failed ? (item.error?.message ?? item.status) : undefined, item.server);
    history({ role: "tool", kind: "toolResult", text: JSON.stringify(item.error ?? item.result ?? null), ...(failed ? { isError: true } : {}) });
  }
  return undefined;
}

/** The step's tool calls in order, each with the error it ended with. */
export const toolCallsOf = (tally: Tally): ToolCall[] => [...tally.calls.values()];
