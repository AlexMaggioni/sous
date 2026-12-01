// What a step's protocol adds to Claude Code's options: the sous server, sous's lines in the system
// prompt, a PreToolUse hook that checks the step's tool lists in every permission mode, and a Stop
// hook that refuses a stop once per turn of the program when the step has no accepted report call.
// The program's hooks are fixed when it starts, so a kept program's later steps reach them through
// its ProtocolTurn, which also holds the running step's stop reason: steps of one program may
// differ in it.

import type { HookCallback, HookCallbackMatcher, HookEvent, HookJSONOutput, Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { refusal, toolName } from "../tools.js";
import type { Step, StepResult } from "../types.js";
import { subagentRuns } from "./subagents.js";

type ToolCall = NonNullable<StepResult["toolCalls"]>[number];

const ASK = "AskUserQuestion";
const REPORT = "mcp__sous__report";
/** The tools that start a subagent, hand its work back, or find a deferred tool. They pass whatever the lists say. */
const ALWAYS = new Set(["Agent", "Task", "SubagentHandback", "ToolSearch"]);
/** The sous tools only the step's own agent may call. */
const OWN = new Set([REPORT, "mcp__sous__start"]);

/** The text of a tool_result's content. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part: { type?: string; text?: string }) => (part.type === "text" ? (part.text ?? "") : "")).join("\n");
}

/**
 * What the program's hooks read of the step that runs now, and what the step's result reports. A
 * program keeps one for its life, and each step calls begin(). A step's turn may span several
 * turns of the program: its own turn for the prompt, and the turns the program starts by itself
 * when a background subagent ends. A step with no protocol reports nothing.
 */
export class ProtocolTurn {
  private calls = new Map<string, ToolCall>();
  private errors = new Map<string, string | undefined>();
  private hooked = new Set<string>();
  private refused = false;
  private stops = 0;
  private reason: string | undefined;

  /** active is false for a step with no protocol. */
  constructor(private readonly active = true) {}

  /** A new step: no calls, no refused stop, and `reason` for the Stop hook, which passes every stop when it is undefined. */
  begin(reason?: string): void {
    this.reason = reason;
    this.calls.clear();
    this.errors.clear();
    this.hooked.clear();
    this.refused = false;
    this.stops = 0;
  }

  /**
   * One frame of the step. The step's own frames have parent_tool_use_id null. A subagent's frames
   * count when `subagent` names its task, and its calls carry that id.
   */
  frame(message: SDKMessage | { type: string }, subagent?: string): void {
    if (!this.active || (message.type !== "assistant" && message.type !== "user")) return;
    const own = message as Extract<SDKMessage, { type: "assistant" | "user" }>;
    if ((own.parent_tool_use_id !== null && subagent === undefined) || !Array.isArray(own.message.content)) return;
    const by = own.parent_tool_use_id === null ? {} : { subagent };
    for (const block of own.message.content) {
      // The SDK may send a message once per content block, so a call is kept by its id.
      if (block.type === "tool_use" && !this.calls.has(block.id)) this.calls.set(block.id, { tool: block.name, id: block.id, args: block.input, ...by });
      if (block.type === "tool_result") this.errors.set(block.tool_use_id, block.is_error ? textOf(block.content) : undefined);
    }
  }

  /** The hook refused this call, so it never ran. */
  hookRefused(id: string | undefined): void {
    if (id) this.hooked.add(id);
  }

  /** The step's own frames hold a report call whose result is not an error. A subagent's call never counts. */
  reported(): boolean {
    return [...this.calls.values()].some((call) => call.tool === REPORT && call.subagent === undefined && call.id !== undefined && this.errors.has(call.id) && this.errors.get(call.id) === undefined);
  }

  /** One of the program's turns ended with its result, so the next may refuse a stop again. */
  programTurnEnded(): void {
    this.refused = false;
  }

  /**
   * The Stop hook's answer: a refusal with the step's reason, at most once per turn of the program,
   * unless the step reported or has no reason. A stop while one of the program's subagents runs or
   * waits to (`tasks`, the hook's background_tasks) passes, since the turn the program starts when
   * that subagent ends may still report.
   */
  async stop(active: boolean, tasks?: Parameters<typeof subagentRuns>[0]): Promise<HookJSONOutput> {
    // The hook's request can come before the loop has read the turn's last frames. They are queued
    // by then, and the loop takes queued frames before a later macrotask runs. One setImmediate is
    // enough only while runClaude's loop waits on nothing between frames other than its read of the next one.
    await new Promise((resolve) => setImmediate(resolve));
    if (active || this.refused || this.reason === undefined || this.reported() || subagentRuns(tasks)) return {};
    this.refused = true;
    this.stops += 1;
    return { decision: "block", reason: this.reason };
  }

  /** The step's tool calls in order, its subagents' among them, and the stops the hook refused. Each field only when it holds something. */
  result(): Pick<StepResult, "toolCalls" | "refusedStops"> {
    if (!this.active) return {};
    const toolCalls = [...this.calls.values()].map((call): ToolCall => {
      const error = call.id === undefined ? undefined : this.errors.get(call.id);
      return { ...call, ...(error !== undefined ? { error } : {}), ...(call.id !== undefined && this.hooked.has(call.id) ? { hook: true as const } : {}) };
    });
    return { ...(toolCalls.length ? { toolCalls } : {}), ...(this.stops ? { refusedStops: this.stops } : {}) };
  }
}

/**
 * Why the step refuses a tool, or undefined when it runs. With a protocol the sous tools run, but
 * a subagent's (agent set) report and start get subagentRefusal. Agent, Task, SubagentHandback and
 * ToolSearch run on every step whatever the lists say. AskUserQuestion runs only with ask. Any
 * other tool runs when the lists let it.
 */
export function toolRefusal(step: Step, tool: string, agent?: string): string | undefined {
  const protocol = step.protocol;
  if (protocol && tool.startsWith("mcp__sous__")) return agent !== undefined && OWN.has(tool) ? protocol.subagentRefusal : undefined;
  if (ALWAYS.has(tool)) return undefined;
  if (tool === ASK) return step.ask ? undefined : "Ask the question in your answer instead.";
  return refusal(step.tools, tool);
}

/**
 * Adds to a step's options what its protocol and tool lists need. With a protocol:
 * - mcpServers.sous is the endpoint, an http server with the token in a bearer header and
 *   alwaysLoad, in place of any server of the step's named sous, delivered in initialize;
 * - allowedTools names mcp__sous (tools, when the step limits them, keeps Agent on every step);
 * - the system prompt's appended text is step.instructions, a blank line, then the protocol's
 *   instructions;
 * - a Stop hook passes a stop when the running turn's protocol has no stopHook, when the turn's
 *   own frames hold a mcp__sous__report call whose result is not an error, when
 *   stop_hook_active is set, or while one of the program's subagents runs, and otherwise refuses
 *   it with stopHook, at most once per turn of the program.
 * A PreToolUse hook runs when the step has a protocol or a tool list, in every permission mode. It
 * passes mcp__sous__* (with a protocol), Agent, Task, SubagentHandback and ToolSearch whatever the
 * lists say, refuses a subagent's mcp__sous__report and mcp__sous__start with subagentRefusal,
 * refuses AskUserQuestion when the step has no ask, and refuses any other tool the lists refuse.
 * Claude Code takes a disallowed tool away from the model, so a deny entry for a tool the hook
 * passes leaves disallowedTools, with a note.
 * A step with ask in permission mode dontAsk gets a note, since Claude Code refuses
 * AskUserQuestion in that mode.
 */
export function addProtocol(options: Options, step: Step, turn: ProtocolTurn, notes: string[]): void {
  const protocol = step.protocol;
  const hooks: Partial<Record<HookEvent, HookCallbackMatcher[]>> = { ...options.hooks };
  if (protocol) {
    options.mcpServers = { ...options.mcpServers, sous: { type: "http", url: protocol.url, headers: { Authorization: `Bearer ${protocol.token}` }, alwaysLoad: true } };
    options.mcpServersDelivery = "initialize";
    options.allowedTools = [...new Set([...(options.allowedTools ?? []), "mcp__sous"])];
    const append = [step.instructions, protocol.instructions].filter(Boolean).join("\n\n");
    options.systemPrompt = append ? { type: "preset", preset: "claude_code", append } : { type: "preset", preset: "claude_code" };
    const stop: HookCallback = async (input) => (input.hook_event_name === "Stop" ? turn.stop(input.stop_hook_active, input.background_tasks) : {});
    hooks.Stop = [...(hooks.Stop ?? []), { hooks: [stop] }];
  }
  if (protocol || step.tools?.allow || step.tools?.deny?.length) {
    const check: HookCallback = async (input, toolUseId) => {
      if (input.hook_event_name !== "PreToolUse") return {};
      const why = toolRefusal(step, input.tool_name, input.agent_id);
      if (why === undefined) return {};
      turn.hookRefused(input.tool_use_id ?? toolUseId);
      return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: why } };
    };
    hooks.PreToolUse = [...(hooks.PreToolUse ?? []), { hooks: [check] }];
  }
  if (Object.keys(hooks).length) options.hooks = hooks;
  options.disallowedTools = options.disallowedTools?.filter((entry) => {
    const name = toolName(entry);
    const sous = protocol !== undefined && (name === "mcp__sous" || name.startsWith("mcp__sous__"));
    if (!sous && !ALWAYS.has(name)) return true;
    const which = sous ? "sous's own tools run" : "Agent, Task, SubagentHandback and ToolSearch run";
    notes.push(`${which} whatever the step's lists say, so the deny entry ${entry} turned nothing off.`);
    return false;
  });
  if (step.ask && step.mode === "dontAsk") notes.push("Claude Code refuses AskUserQuestion in permission mode dontAsk, so the agent cannot ask the person in this step.");
}
