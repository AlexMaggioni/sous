// The child threads a Codex step's thread starts: Codex's own subagents. Spike S5 showed them on
// 0.169.0 with gpt-6-luna: a subAgentActivity item of kind "started" on the parent's turn names
// the child's thread, and the child's turn, items and usage come on that thread, its turn's
// rootTurnId the parent's turn. No frame carries the child's task text, so a child is recorded by
// its thread id alone. Older models may send a collabAgentToolCall spawnAgent and thread/started
// instead, which count too, untested live.

import type { StepResult } from "../types.js";
import type { CollabAgentStatus } from "./generated/v2/CollabAgentStatus.js";
import type { ItemStartedNotification } from "./generated/v2/ItemStartedNotification.js";
import type { Turn } from "./generated/v2/Turn.js";

type Subagent = NonNullable<StepResult["subagents"]>[number];
type Ended = NonNullable<Subagent["ended"]>;

/** The params of thread/started. The generated types leave its source out. */
interface ThreadStarted {
  thread: { id: string; source?: { subAgent?: { thread_spawn?: { parent_thread_id?: string } } } | string };
}

/** How a child's turn status or agent state ends it, when it does. */
const TURN_ENDS: Partial<Record<Turn["status"], Ended>> = { completed: "completed", failed: "failed", interrupted: "stopped" };
const STATE_ENDS: Partial<Record<CollabAgentStatus, Ended>> = { completed: "completed", errored: "failed", interrupted: "stopped", shutdown: "stopped", notFound: "stopped" };

interface Child {
  id: string;
  ended?: Ended;
}

/**
 * The step's children, in the order they started. Each notification goes to read() with the
 * step's thread and its current turn. A child starts when a frame of the current turn names it,
 * and ends at the first of its subAgentActivity "completed" or "interrupted", a terminal state in
 * agentsStates, or its own turn/completed. The turn/completed's status wins over an earlier end,
 * since an activity says "completed" for a child that failed too, and a change sends the event
 * again. An ended child runs again when its thread starts a new turn or an "interacted" activity's
 * item/started names it, which sends a start event. That activity's item/completed changes
 * nothing, since it may come after the child's turn has ended with no next turn. A parent's item
 * of an earlier turn, which Codex may send late, changes nothing.
 */
export class Children {
  private readonly children = new Map<string, Child>();

  /** notify hears each child's start and its first end. */
  constructor(private readonly notify?: (event: Subagent) => void) {}

  /** Reads one notification. Returns true when a child ended with it. */
  read(method: string, params: unknown, thread: string | undefined, turn: string | undefined): boolean {
    if (thread === undefined) return false;
    switch (method) {
      case "item/started":
      case "item/completed": {
        const p = params as ItemStartedNotification;
        if (p.threadId !== thread || (turn !== undefined && p.turnId !== turn)) return false;
        return this.item(p.item, method === "item/completed");
      }
      case "thread/started": {
        const { thread: started } = params as ThreadStarted;
        if (typeof started.source === "object" && started.source.subAgent?.thread_spawn?.parent_thread_id === thread) this.start(started.id);
        return false;
      }
      case "turn/started": {
        const p = params as { threadId: string; turn: Turn };
        if (p.threadId === thread) return false;
        // A known child's next turn may come from a later turn of the parent's, so its thread is enough.
        if (this.children.has(p.threadId) || (turn !== undefined && p.turn.rootTurnId === turn)) this.start(p.threadId);
        return false;
      }
      case "turn/completed": {
        const p = params as { threadId: string; turn: Turn };
        return this.end(p.threadId, TURN_ENDS[p.turn.status] ?? "completed", true);
      }
      default:
        return false;
    }
  }

  /** A parent's item that starts or ends a child. */
  private item(item: ItemStartedNotification["item"], completed: boolean): boolean {
    if (item.type === "subAgentActivity") {
      if (item.kind === "started") this.start(item.agentThreadId);
      // The parent sent the child more work, so an ended child runs again. Only the item's start
      // counts, since its completion may follow the child's turn/completed.
      else if (item.kind === "interacted") {
        if (!completed && this.children.has(item.agentThreadId)) this.start(item.agentThreadId);
      }
      // The started item comes before the child's last frames, so only its completion ends it.
      else if (completed && (item.kind === "completed" || item.kind === "interrupted")) return this.end(item.agentThreadId, item.kind === "completed" ? "completed" : "stopped");
      return false;
    }
    if (item.type !== "collabAgentToolCall") return false;
    if (item.tool === "spawnAgent") for (const id of item.receiverThreadIds) this.start(id);
    let ended = false;
    for (const [id, state] of Object.entries(item.agentsStates)) {
      const end = state && STATE_ENDS[state.status];
      if (end) ended = this.end(id, end) || ended;
    }
    return ended;
  }

  /** Starts a new child, or runs an ended one again. A running child stays as it is. */
  private start(id: string): void {
    const child = this.children.get(id);
    if (child && child.ended === undefined) return;
    if (child) child.ended = undefined;
    else this.children.set(id, { id });
    this.notify?.({ id });
  }

  /** Ends a known child. Its turn's status corrects an earlier end. Returns true when it ends a running child. */
  private end(id: string, ended: Ended, final = false): boolean {
    const child = this.children.get(id);
    if (!child) return false;
    const first = child.ended === undefined;
    if (!first && (!final || child.ended === ended)) return false;
    child.ended = ended;
    this.notify?.({ id, ended });
    return first;
  }

  /** Whether the thread is one of the step's children. */
  has(threadId: string | undefined): boolean {
    return threadId !== undefined && this.children.has(threadId);
  }

  /** Whether a child still runs, which holds the step's turn. */
  holds(): boolean {
    return [...this.children.values()].some((child) => child.ended === undefined);
  }

  /** The result's subagents, each with how it ended when it did. */
  records(): Subagent[] {
    return [...this.children.values()].map((child) => ({ id: child.id, ...(child.ended ? { ended: child.ended } : {}) }));
  }
}
