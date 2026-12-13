// The subagents and other background tasks a Claude Code program runs during one step's turn, read
// from the program's task frames. A subagent is a task of type local_agent. One the program started
// in the background keeps running after the turn's result, and when it ends Claude Code starts a turn
// of its own to read what it found. run() reads on until then: these answers tell it when.

import type { BackgroundTaskSummary } from "@anthropic-ai/claude-agent-sdk";
import type { StepEvents } from "../types.js";

/** One subagent as the result's subagents and the subagent event name it. */
export type SubagentEvent = Parameters<NonNullable<StepEvents["subagent"]>>[0];
type Ended = NonNullable<SubagentEvent["ended"]>;

/** The fields of a task frame these answers read. Every task frame is a system frame. */
interface TaskFrame {
  type: string;
  subtype?: string;
  task_id?: string;
  tool_use_id?: string;
  task_type?: string;
  subagent_type?: string;
  description?: string;
  is_backgrounded?: boolean;
  status?: string;
  patch?: { status?: string; is_backgrounded?: boolean };
  tasks?: Array<{ task_id: string; task_type: string; subagent_type?: string; description: string }>;
}

/** A task is a subagent when its type is local_agent, or when it has no type but names a subagent type, as older producers send it. */
const isAgent = (task: { task_type?: string; subagent_type?: string }) => task.task_type === "local_agent" || (task.task_type === undefined && task.subagent_type !== undefined);

/** How a task_updated status or a task_notification status ends a task, or undefined while it runs. */
function endOf(status: string | undefined): Ended | undefined {
  if (status === "completed" || status === "failed" || status === "stopped") return status;
  return status === "killed" ? "stopped" : undefined;
}

/**
 * What one turn has seen of its program's tasks. Feed it every frame. A subagent counts from its
 * task_started or its first background_tasks_changed, whichever comes first, and ends at its
 * task_updated or task_notification. A background one that leaves background_tasks_changed has
 * stopped running too, with no end recorded. Any other task counts while it runs in the
 * background, an ambient one too. Claude Code marks ambient a housekeeping task (skip_transcript)
 * and a live-update watcher, the model's or its own, and a watcher may still wake the program, so
 * a kept program could start a turn no step reads.
 */
export class Subagents {
  private readonly seen = new Map<string, SubagentEvent>();
  /** The task id of each subagent by the id of the Agent call that started it. */
  private readonly byToolUse = new Map<string, string>();
  /** The running subagents, true for one in the background. */
  private readonly agents = new Map<string, boolean>();
  /** The other running background tasks. */
  private others = new Set<string>();
  /** A background subagent stopped running since the program's last turn began. */
  private stopped = false;
  /** A subagent ran in the background during the step's turn. */
  private background = false;

  /** notify gets each subagent's start and its end. */
  constructor(private readonly notify: (event: SubagentEvent) => void = () => {}) {}

  /** One frame from the program. Frames other than task frames change nothing. */
  frame(message: { type: string }): void {
    const task = message as TaskFrame;
    if (task.type !== "system") return;
    const id = task.task_id;
    switch (task.subtype) {
      case "task_started":
        if (!id) return;
        if (isAgent(task)) {
          this.start(id, task.subagent_type, task.description, task.is_backgrounded === true);
          if (task.tool_use_id) this.byToolUse.set(task.tool_use_id, id);
        } else if (task.is_backgrounded) this.others.add(id);
        return;
      case "task_updated":
        if (!id) return;
        if (this.agents.has(id) && task.patch?.is_backgrounded) this.run(id, true);
        if (endOf(task.patch?.status)) this.end(id, endOf(task.patch?.status)!);
        return;
      case "task_notification":
        if (id && endOf(task.status)) this.end(id, endOf(task.status)!);
        return;
      case "background_tasks_changed": {
        // The list replaces what ran before.
        const tasks = task.tasks ?? [];
        for (const entry of tasks) if (isAgent(entry)) this.start(entry.task_id, entry.subagent_type, entry.description, true);
        const listed = new Set(tasks.map((entry) => entry.task_id));
        for (const [agent, background] of this.agents) {
          if (!background || listed.has(agent)) continue;
          this.agents.delete(agent);
          this.stopped = true;
        }
        this.others = new Set(tasks.filter((entry) => !isAgent(entry)).map((entry) => entry.task_id));
        return;
      }
    }
  }

  /** The program began a turn: its own, or one for a prompt. */
  turnBegan(): void {
    this.stopped = false;
  }

  /**
   * The step's turn has ended by itself. inTurn: one of the program's turns runs. answered: a
   * result named the step's prompt. told: a tell went in and neither a result nor its end came.
   * Claude Code runs a tell that no turn read as a turn of its own after the result, so the step
   * reads on until that turn's result: the turn and its calls belong to the step. runClaude gives
   * the tell up once no frame came for a minute (DESIGN.md decision 118).
   * stopped: the step was stopped while the turn read on. The SDK reads on for a while after a
   * stop, so a background subagent may end and the program's own turn run after it. Once a
   * subagent ran in the background, a stopped turn never ends by itself, and the step is stopped.
   */
  settled(inTurn: boolean, answered: boolean, told: boolean, stopped = false): boolean {
    return !inTurn && !this.holds() && answered && !told && !(stopped && this.background);
  }

  /**
   * How the step reads its next frame: "wait" with no limit while a turn of the program or a
   * subagent runs, or the turn for the prompt is still to come, which Claude Code can take seconds
   * to start. "told" for a while when only a tell that went in, which neither a result nor its end
   * answered, keeps the step open: the turn Claude Code runs for it is still to come. Then "grace"
   * for a short while when the program may start a turn of its own, and "end" when the turn is over.
   */
  next(inTurn: boolean, answered: boolean, told: boolean): "wait" | "told" | "grace" | "end" {
    if (!this.settled(inTurn, answered, false)) return "wait";
    if (told) return "told";
    return this.due() ? "grace" : "end";
  }

  /**
   * A result from a program that never names a uuid names no message sous sent: it answers the
   * prompt only when no turn the program starts by itself can exist, as no background subagent ran
   * since the prompt went in.
   */
  unnamed(): boolean {
    return !this.background;
  }

  /** A subagent runs, so the step's turn goes on. */
  holds(): boolean {
    return this.agents.size > 0;
  }

  /** A subagent or another background task runs, so the program cannot be kept for another turn. */
  busy(): boolean {
    return this.agents.size > 0 || this.others.size > 0;
  }

  /** No subagent runs, and a background one stopped since the last turn began: the program may start a turn of its own. */
  due(): boolean {
    return this.stopped && this.agents.size === 0;
  }

  /** The task id of the subagent whose frames carry this parent_tool_use_id, or the id itself when no task named it. */
  taskOf(parentToolUseId: string): string {
    return this.byToolUse.get(parentToolUseId) ?? parentToolUseId;
  }

  /** The subagents seen, in the order they started, or undefined when there were none. */
  records(): SubagentEvent[] | undefined {
    return this.seen.size ? [...this.seen.values()].map((record) => ({ ...record })) : undefined;
  }

  private start(id: string, type: string | undefined, description: string | undefined, background: boolean): void {
    const known = this.seen.get(id);
    if (known) {
      if (known.ended === undefined && this.agents.has(id) && background) this.run(id, true);
      return;
    }
    const record: SubagentEvent = { id, ...(type !== undefined ? { type } : {}), ...(description !== undefined ? { description } : {}) };
    this.seen.set(id, record);
    this.run(id, background);
    this.notify({ ...record });
  }

  private run(id: string, background: boolean): void {
    this.agents.set(id, background);
    this.background ||= background;
  }

  private end(id: string, ended: Ended): void {
    const record = this.seen.get(id);
    if (record === undefined) {
      this.others.delete(id);
      return;
    }
    if (record.ended !== undefined) return;
    if (this.agents.get(id)) this.stopped = true;
    this.agents.delete(id);
    record.ended = ended;
    this.notify({ ...record });
  }
}

/** A Stop hook's background_tasks hold a subagent that runs or waits to. */
export function subagentRuns(tasks: readonly BackgroundTaskSummary[] | undefined): boolean {
  return (tasks ?? []).some((task) => (task.type === "subagent" || task.type === "local_agent") && (task.status === "running" || task.status === "pending"));
}
