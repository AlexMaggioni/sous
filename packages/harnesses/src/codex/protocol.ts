// The notifications of a Codex turn that add to what the step counts: its tokens, rate limits,
// tool calls, answer text and errors, and the stops sous's Stop hook refused. runCodex keeps the
// ones that move the turn along: turn/started, the goal's updates and turn/completed.

import { addUsage, noUsage } from "../failure.js";
import type { HistoryEntry, StepEvents, Usage } from "../types.js";
import { mergeLimits, turnUsage } from "./config.js";
import type { AccountRateLimitsUpdatedNotification } from "./generated/v2/AccountRateLimitsUpdatedNotification.js";
import type { ErrorNotification } from "./generated/v2/ErrorNotification.js";
import type { ItemCompletedNotification } from "./generated/v2/ItemCompletedNotification.js";
import type { ItemStartedNotification } from "./generated/v2/ItemStartedNotification.js";
import type { RateLimitSnapshot } from "./generated/v2/RateLimitSnapshot.js";
import type { ThreadTokenUsageUpdatedNotification } from "./generated/v2/ThreadTokenUsageUpdatedNotification.js";
import type { TurnError } from "./generated/v2/TurnError.js";

type Item = ItemStartedNotification["item"];
type Log = (entry: Omit<HistoryEntry, "at">) => void;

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
  /** The thread's total tokens at the last usage update, since a repeat carries the same usage. */
  lastTotal?: number;
  /** The last error Codex will not retry. */
  lastError?: TurnError;
  /** The stops sous's Stop hook refused. */
  refusedStops: number;
  limits: Map<string, RateLimitSnapshot>;
  /** The tool each MCP server runs now, since an MCP approval names only the server. */
  running: Map<string, string>;
}

export const newTally = (): Tally => ({ text: "", spent: noUsage(), refusedStops: 0, limits: new Map(), running: new Map() });

/**
 * Adds a notification on the step's thread to the tally. A blocked stop hook counts as a refused
 * stop when it came from the thread's own config, where sous puts its hook, so a person's own
 * Stop hook never counts.
 */
export function tallyNotification(method: string, params: unknown, tally: Tally, ids: { threadId?: string; turnId?: string }, history: Log, events: StepEvents): void {
  switch (method) {
    case "thread/tokenUsage/updated": {
      const p = params as ThreadTokenUsageUpdatedNotification;
      if (p.threadId !== ids.threadId || p.turnId !== ids.turnId || p.tokenUsage.total.totalTokens === tally.lastTotal) break;
      tally.lastTotal = p.tokenUsage.total.totalTokens;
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
    case "item/started": {
      const { item, threadId } = params as ItemStartedNotification;
      if (threadId === ids.threadId) itemStarted(item, history, tally.running);
      break;
    }
    case "item/completed": {
      const { item, threadId } = params as ItemCompletedNotification;
      if (threadId === ids.threadId) tally.text = itemCompleted(item, history, tally.running) ?? tally.text;
      break;
    }
    case "error": {
      const p = params as ErrorNotification;
      if (p.threadId !== ids.threadId) break;
      if (!p.willRetry) tally.lastError = p.error;
      history({ role: "assistant", kind: "error", text: p.error.message, isError: true });
      break;
    }
    case "hook/completed": {
      const { threadId, run } = params as HookCompleted;
      if (threadId === ids.threadId && run.eventName === "stop" && run.status === "blocked" && run.source === "sessionFlags") tally.refusedStops++;
      break;
    }
  }
}

/** Records a tool call when its item starts. An MCP call also notes the tool its server runs now. */
function itemStarted(item: Item, history: Log, running: Map<string, string>): void {
  if (item.type === "commandExecution") history({ role: "assistant", kind: "toolCall", text: item.command, toolName: "Bash" });
  else if (item.type === "fileChange") history({ role: "assistant", kind: "toolCall", text: item.changes.map((change) => change.path).join("\n"), toolName: "Edit" });
  else if (item.type === "mcpToolCall") {
    running.set(item.server, item.tool);
    history({ role: "assistant", kind: "toolCall", text: JSON.stringify(item.arguments ?? {}), toolName: `mcp__${item.server}__${item.tool}` });
  }
}

/** Records an item that completed, and gives the text of the answer or the review it carries. */
function itemCompleted(item: Item, history: Log, running: Map<string, string>): string | undefined {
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
    history({ role: "tool", kind: "toolResult", text: item.aggregatedOutput ?? "", ...(failed ? { isError: true } : {}) });
  } else if (item.type === "fileChange") {
    history({ role: "tool", kind: "toolResult", text: item.status, ...(item.status !== "completed" ? { isError: true } : {}) });
  } else if (item.type === "mcpToolCall") {
    running.delete(item.server);
    const failed = item.error !== null || item.status !== "completed";
    history({ role: "tool", kind: "toolResult", text: JSON.stringify(item.error ?? item.result ?? null), ...(failed ? { isError: true } : {}) });
  }
  return undefined;
}
