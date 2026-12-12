// One turn on Claude Code. A program is one query() of the Claude Agent SDK, whose prompt stream
// stays open between turns. A turn with hold keeps it for the session's next turn, which sends its
// prompt into the same stream. The SDK takes its options once per query, so a turn whose settings
// differ from the kept program's closes it and resumes the session in a new one. A turn asks for
// no output schema: a step's result comes back through sous's report tool. A step's turn goes on
// while a subagent the program started runs, and folds in the turns the program starts by itself
// when a background one ends.

import { randomUUID, type UUID } from "node:crypto";
import {
  query,
  type EffortLevel,
  type McpServerConfig,
  type ModelInfo,
  type Options,
  type PermissionMode,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { addAsked, ASKED_REFUSAL, questionText } from "../ask.js";
import { addUsage, checkStep, noUsage, StepFailure, usage } from "../failure.js";
import { toolName } from "../tools.js";
import type { Failure, HistoryEntry, McpServer, Step, StepEvents, StepResult, Usage } from "../types.js";
import type { Held, HeldProgram } from "../held.js";
import { claudeEnv, spawnClaude } from "./program.js";
import { addProtocol, ProtocolTurn, toolRefusal } from "./protocol.js";
import { claudeSandbox } from "./sandbox.js";
import { Subagents } from "./subagents.js";
import { Tells } from "./tells.js";

export const MODES: PermissionMode[] = ["default", "acceptEdits", "bypassPermissions", "plan", "dontAsk", "auto"];
export const EFFORTS: EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];
// The program's own question tool. Only a step with ask has it.
const ASK = "AskUserQuestion";
/** How long a step reads on with nothing running once a background subagent ends, for the turn the program may start by itself. */
const GRACE_MS = 5000;
/**
 * How long a step reads on with no frame while only a tell that Claude Code has neither run nor
 * ended keeps it open (DESIGN.md decision 118). The tell then ends, and the engine sends it as the
 * next turn. Tests set a shorter time with SOUS_TELL_WAIT_MS.
 */
const TELL_WAIT_MS = 60_000;

/** How long a step waits for a pending tell's turn: SOUS_TELL_WAIT_MS when it is a number above 0, else TELL_WAIT_MS. */
function tellWaitMs(): number {
  const set = Number(process.env.SOUS_TELL_WAIT_MS);
  return set > 0 ? set : TELL_WAIT_MS;
}

/** Where the program's question tool reports to the turn that runs now. */
interface Asking {
  record?(question: string): void;
}

/** The SDK options for a step, and the notes on what it could not honor. */
function claudeOptions(path: string, step: Step, sessionId: string, asking: Asking, turn: ProtocolTurn) {
  const notes: string[] = [];
  const allow = step.tools?.allow;
  const deny = step.tools?.deny ?? [];
  // A kept-out list turns the sandbox on, with its Edit rules after the step's own deny entries.
  const kept = claudeSandbox(step.sandbox);
  const options: Options = {
    pathToClaudeCodeExecutable: path,
    cwd: step.cwd,
    env: claudeEnv(step.account, undefined, step.env),
    settingSources: ["user", "project", "local"],
    systemPrompt: step.instructions ? { type: "preset", preset: "claude_code", append: step.instructions } : { type: "preset", preset: "claude_code" },
    disallowedTools: [...new Set([...(step.ask ? deny : [...deny, ASK]), ...(kept?.deny ?? [])])],
    canUseTool: async (tool, input) => {
      // The deny with interrupt ends the turn. The person answers in the session later.
      if (tool === ASK && step.ask) {
        asking.record?.(questionText(input));
        return { behavior: "deny", message: ASKED_REFUSAL, interrupt: true };
      }
      const why = toolRefusal(step, tool);
      return why ? { behavior: "deny", message: why } : { behavior: "allow", updatedInput: input };
    },
  };
  if (kept) options.sandbox = kept.sandbox;
  // A fork resumes the session into a new one, which sessionId names.
  if (step.resume) options.resume = step.resume;
  if (step.resume && step.fork) options.forkSession = true;
  if (!step.resume || step.fork) options.sessionId = sessionId;
  if (step.model) options.model = step.model;
  if (step.effort) {
    if ((EFFORTS as string[]).includes(step.effort)) options.effort = step.effort as EffortLevel;
    else notes.push(`Claude Code has no effort ${step.effort}, so the model's default stays.`);
  }
  if (step.skills) options.skills = [...step.skills];
  if (step.mcpServers?.length) {
    options.mcpServers = Object.fromEntries(step.mcpServers.map((server) => [server.name, mcpConfig(server)]));
    options.mcpServersDelivery = "initialize";
  }
  // An allow list names the only built-in tools the step has, and Agent, which runs on every step.
  if (allow) {
    options.tools = [...new Set([...allow.filter((entry) => !entry.startsWith("mcp__")).map(toolName), ...(step.ask ? [ASK] : []), "Agent"])];
    options.allowedTools = [...allow];
  }
  if (step.mode) {
    if ((MODES as string[]).includes(step.mode)) {
      options.permissionMode = step.mode as PermissionMode;
      if (step.mode === "bypassPermissions") options.allowDangerouslySkipPermissions = true;
    } else notes.push(`Claude Code has no permission mode ${step.mode}, so the user's default stays.`);
  }
  addProtocol(options, step, turn, notes);
  return { options, notes };
}

export function mcpConfig(server: McpServer): McpServerConfig {
  if (server.type === "http") return { type: "http", url: server.url, ...(server.headers ? { headers: server.headers } : {}) };
  return { type: "stdio", command: server.command, ...(server.args ? { args: server.args } : {}), ...(server.env ? { env: server.env } : {}) };
}

/** Auto mode applies when the model's row offers it, or when no row names the model. */
function offersAuto(models: ModelInfo[], model: string | undefined): boolean {
  const wanted = model ?? "default";
  const row = models.find((info) => info.value === wanted || info.resolvedModel === wanted);
  return row === undefined || row.supportsAutoMode === true;
}

/**
 * The prompt's message. Its uuid tells the turn the program starts for it from one it starts by itself.
 * The model gets a message's text blocks with nothing between them, so the note ends with a blank
 * line. Without it, Haiku read "...from implementer." and "FIRST-TRY" as "implementer.FIRST-TRY".
 */
function userMessage(step: Step, uuid: string): SDKUserMessage {
  const images = (step.images ?? []).map((image) => ({
    type: "image" as const,
    source: { type: "base64" as const, media_type: image.mimeType as "image/png", data: image.data },
  }));
  return {
    type: "user",
    message: { role: "user", content: [...(step.note === undefined ? [] : [{ type: "text" as const, text: `${step.note}\n\n` }]), { type: "text", text: step.prompt }, ...images] },
    parent_tool_use_id: null,
    uuid: uuid as UUID,
  };
}

/** A frame on the way of a user message that carries a uuid. The SDK's types leave it out. */
interface Lifecycle {
  type: "command_lifecycle";
  command_uuid: string;
  state: "queued" | "started" | "completed" | "cancelled";
}

const LIMIT_ERRORS = new Set(["rate_limit", "billing_error"]);

/** The stop reasons that end a turn without a whole answer. */
const STOPS: Record<string, string> = {
  refusal: "The model refused to answer.",
  max_tokens: "The answer was cut off at the model's output limit (stop reason max_tokens).",
};

/** An open Claude Code program: one query whose prompt stream waits for each turn's messages. */
export interface ClaudeProgram extends HeldProgram {
  readonly sessionId: string;
  readonly query: Query;
  readonly abort: AbortController;
  readonly notes: string[];
  /** The running turn sets record, since a kept program's canUseTool outlives its first turn. */
  readonly asking: Asking;
  /** What the program's hooks read of the running turn, for the same reason. */
  readonly protocol: ProtocolTurn;
  model: string;
  /** The tail of the program's stderr. */
  stderr: string;
  /** Sends a turn's messages into the prompt stream, after the turns before it. */
  send(turn: AsyncIterable<SDKUserMessage>): void;
  /** A read of the next frame that a turn stopped waiting for. The next read takes it, so no frame is lost. */
  late?: Promise<IteratorResult<SDKMessage, void>>;
  /** Some frame of the program named a uuid in user_message_uuids or user_message_uuid, so it names its prompts. */
  named?: boolean;
}

/** A frame names a uuid in user_message_uuids or, as an older producer does, in user_message_uuid. */
function namesUuid(message: object): boolean {
  const fields = message as { user_message_uuids?: unknown; user_message_uuid?: unknown };
  return (Array.isArray(fields.user_message_uuids) && fields.user_message_uuids.length > 0) || (typeof fields.user_message_uuid === "string" && fields.user_message_uuid !== "");
}

/** The program's next frame, or undefined when `wait` ms pass first. A frame that comes later stays for the next read. */
async function nextFrame(program: ClaudeProgram, wait?: number): Promise<IteratorResult<SDKMessage, void> | undefined> {
  const next = program.late ?? program.query.next();
  program.late = undefined;
  if (wait === undefined) return next;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), wait)));
  const first = await Promise.race([next, timeout]).finally(() => clearTimeout(timer));
  if (first !== undefined) return first;
  program.late = next;
  // A program that closes before the next read rejects it, with no one waiting.
  next.catch(() => undefined);
  return undefined;
}

/** The settings a turn must share with a kept program to run in it. The stop reason is the running turn's, so it stays out. */
function claudeFits(path: string, step: Step): string {
  const { cwd, account, model, effort, instructions, tools, skills, mcpServers, mode, ask, sandbox } = step;
  const protocol = step.protocol && { ...step.protocol, stopHook: undefined };
  return JSON.stringify({ path, cwd, account, model, effort, instructions, tools, skills, mcpServers, mode, ask: ask === true, protocol, sandbox });
}

/** Starts Claude Code for a step's session. Its first turn still has to send. */
function openProgram(step: Step, sessionId: string, options: Options, notes: string[], fits: string, asking: Asking, protocol: ProtocolTurn): ClaudeProgram {
  const abort = new AbortController();
  const turns: AsyncIterable<SDKUserMessage>[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  let child: ReturnType<typeof spawnClaude> | undefined;
  let exited: Promise<void> = Promise.resolve();
  let started!: (query: Query) => void;
  const ready = new Promise<Query>((resolve) => (started = resolve));

  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    // The SDK may ask for the first message before query() returns, so this waits for it.
    const q = await ready;
    if (!step.mode) {
      // "auto" only when the session offers it. Otherwise the user's own default mode stays.
      const models = await q.supportedModels().catch(() => undefined);
      if (models && offersAuto(models, step.model)) await q.setPermissionMode("auto").catch(() => undefined);
    }
    while (!ended) {
      const turn = turns.shift();
      if (turn) yield* turn;
      else await new Promise<void>((resolve) => (wake = resolve));
    }
  }

  const q = query({
    prompt: prompt(),
    options: {
      ...options,
      abortController: abort,
      spawnClaudeCodeProcess: (spawnOptions) => {
        const spawned = spawnClaude(spawnOptions, (text) => (program.stderr = (program.stderr + text).slice(-8000)));
        exited = new Promise<void>((resolve) => {
          spawned.once("exit", () => resolve());
          // A stop aborts the spawn's signal, which emits error at once, before the program exits.
          spawned.once("error", () => spawned.pid === undefined && resolve());
        });
        child = spawned;
        return spawned;
      },
    },
  });
  started(q);
  let closing: Promise<void> | undefined;
  const program: ClaudeProgram = {
    fits,
    sessionId,
    query: q,
    abort,
    notes,
    asking,
    protocol,
    model: step.model ?? "",
    stderr: "",
    send(turn) {
      turns.push(turn);
      wake?.();
    },
    alive: () => !ended && !abort.signal.aborted && child !== undefined && child.exitCode === null && child.signalCode === null,
    close() {
      closing ??= (async () => {
        ended = true;
        wake?.();
        q.close();
        // The SDK ends stdin and kills the program after its grace. This waits for it to exit.
        const kill = setTimeout(() => child?.kill("SIGKILL"), 5000);
        await exited;
        clearTimeout(kill);
      })();
      return closing;
    },
  };
  return program;
}

export async function runClaude(path: string, step: Step, events: StepEvents, held: Held<ClaudeProgram>): Promise<StepResult> {
  const fits = claudeFits(path, step);
  const asking: Asking = {};
  const turn = new ProtocolTurn(step.protocol !== undefined);
  const { options, notes } = claudeOptions(path, step, step.resume && !step.fork ? step.resume : randomUUID(), asking, turn);
  checkStep(step, notes);
  if (step.signal?.aborted) throw new StepFailure("The step was stopped before it started.", { kind: "stopped" }, { notes });
  // A fork always opens a program of its own, and the resumed session's kept program stays kept.
  const kept = step.fork ? undefined : await held.take(step.resume, fits);
  const program = kept ?? openProgram(step, options.sessionId ?? step.resume!, options, notes, fits, asking, turn);
  program.protocol.begin(step.protocol?.stopHook);
  const { sessionId, abort } = program;
  program.stderr = "";
  let asked: string | undefined;
  program.asking.record = (question) => (asked = addAsked(asked, question));

  const history = (entry: Omit<HistoryEntry, "at">) => events.history?.({ ...entry, at: Date.now() });
  history({ role: "user", kind: "text", text: step.prompt });
  const subagents = new Subagents((event) => events.subagent?.(event));
  const promptId = randomUUID();

  // The turn's messages stay open until it ends, so the SDK keeps answering permission requests
  // and the step's tells reach the turn. The end closes them.
  const tells = new Tells((told) => history({ role: "user", kind: "text", text: told }));
  /** Closes the seam. */
  const release = () => {
    if (tells.close()) events.steer?.(undefined);
  };
  // A stopped step takes no message, so the seam closes before the query ends.
  const stop = () => {
    release();
    abort.abort();
  };
  step.signal?.addEventListener("abort", stop, { once: true });
  // A stop while the turn waited for a kept program to close came before the listener.
  if (step.signal?.aborted) stop();
  /** The turn has started: names its session and model, and opens the seam. */
  const opening = () => {
    opened = true;
    events.session?.(sessionId);
    events.model?.(program.model);
    const send = tells.open();
    if (send) events.steer?.(send);
    if (heard) delivered();
  };
  /**
   * Claude Code writes the prompt into the session file before its first assistant, user or result
   * frame of the turn. The mark waits until the turn named its session.
   */
  const delivered = () => {
    heard = true;
    if (!opened || marked) return;
    marked = true;
    events.delivered?.();
  };
  program.send(
    (async function* turn(): AsyncGenerator<SDKUserMessage> {
      yield userMessage(step, promptId);
      yield* tells.messages();
    })(),
  );

  // Usage per assistant message, since the SDK repeats a message once per content block.
  const perMessage = new Map<string, Usage>();
  let spent = noUsage();
  // The sum of the usage of each of the program's turns the step's turn took, with the last one's cost.
  let finalUsage: Usage | undefined;
  // A turn that sous ends on a question gets a result that counts nothing, though its messages
  // spent tokens. The larger count wins, with the result's cost.
  const total = (): Usage => {
    if (finalUsage === undefined || finalUsage.total >= spent.total) return finalUsage ?? spent;
    return finalUsage.costUsd === undefined ? spent : { ...spent, costUsd: finalUsage.costUsd };
  };
  // A turn the program started by itself has a result that names no message sous sent.
  let ownTurns = 0;
  /** What the result adds to the answer, each field only when it holds something. */
  const extras = () => ({ ...program.protocol.result(), ...(subagents.records() ? { subagents: subagents.records() } : {}), ...(ownTurns ? { ownTurns } : {}) });
  let opened = false;
  let heard = false;
  let marked = false;
  let text = "";
  let limit: { resetAt?: string } | undefined;
  let limitSeen = false;
  let authFailed = false;
  let answer: StepResult | undefined;
  let failure: Failure | undefined;
  let failureText = "";
  // One of the program's turns runs: the prompt's, a tell's, or one it started by itself.
  let inTurn = true;
  // A result named the prompt. A turn the program started by itself in a kept program, after the
  // step before it ended, can come first: the step folds it in and reads on until one does.
  let answered = false;
  // The step's turn ended by itself, as Subagents.settled says.
  let settled = false;

  const fail = (message: string, failure: Failure): never => {
    throw new StepFailure(message, failure, { usage: total(), ...(opened ? { sessionId } : {}), notes, ...extras() });
  };

  // A kept program sends its init again, but the turn starts as its prompt goes in.
  if (kept) opening();
  try {
    // Frames come by hand, since leaving a for await loop would end the query. Subagents.next says
    // how long to read on past a result.
    for (;;) {
      const read = subagents.next(inTurn, answered, tells.pending());
      if (read === "end") break;
      const next = await nextFrame(program, read === "wait" ? undefined : read === "told" ? tellWaitMs() : GRACE_MS);
      // A tell sent during the grace keeps the step reading, though Claude Code queued it after the grace.
      if (next === undefined && read === "grace" && tells.pending()) continue;
      if (next === undefined || next.done) break;
      const message = next.value as SDKMessage | Lifecycle;
      subagents.frame(message);
      program.named ||= namesUuid(message);
      const parent = "parent_tool_use_id" in message ? message.parent_tool_use_id : null;
      // A subagent's frames go in the history with its task id, and never give the step's text.
      const from = parent ? { subagent: subagents.taskOf(parent) } : {};
      program.protocol.frame(message, from.subagent);
      if (message.type === "assistant" || message.type === "user" || message.type === "result") delivered();
      switch (message.type) {
        case "command_lifecycle":
          tells.lifecycle(message.command_uuid, message.state);
          break;
        case "system":
          if (message.subtype !== "init") break;
          inTurn = true;
          subagents.turnBegan();
          if (!opened) {
            program.model = message.model;
            opening();
          }
          break;
        case "rate_limit_event":
          if (message.rate_limit_info.status === "rejected") {
            const at = message.rate_limit_info.resetsAt;
            limit = at ? { resetAt: new Date(at * 1000).toISOString() } : {};
          }
          break;
        case "assistant": {
          const body = message.message;
          if (message.error && LIMIT_ERRORS.has(message.error)) limitSeen = true;
          if (message.error === "authentication_failed") authFailed = true;
          if (body.model !== "<synthetic>" && body.usage) {
            const u = body.usage;
            perMessage.set(body.id, usage(u.input_tokens ?? 0, u.output_tokens ?? 0, u.cache_read_input_tokens ?? 0, u.cache_creation_input_tokens ?? 0));
            spent = [...perMessage.values()].reduce(addUsage, noUsage());
            events.usage?.(spent);
          }
          for (const block of body.content ?? []) {
            if (block.type === "text") {
              if (!message.error && !parent) text = block.text;
              history({ role: "assistant", kind: message.error ? "error" : "text", text: block.text, ...(message.error ? { isError: true } : {}), ...from });
            } else if (block.type === "tool_use") {
              history({ role: "assistant", kind: "toolCall", text: JSON.stringify(block.input ?? {}), toolName: block.name, ...from });
            }
          }
          break;
        }
        case "user": {
          const content = message.message.content;
          if (!Array.isArray(content)) break;
          for (const block of content) {
            if (block.type !== "tool_result") continue;
            const body = typeof block.content === "string" ? block.content : (block.content ?? []).map((part) => (part.type === "text" ? part.text : "")).join("\n");
            history({ role: "tool", kind: "toolResult", text: body, ...(block.is_error ? { isError: true } : {}), ...from });
          }
          break;
        }
        case "result": {
          // usage is this program turn's own. total_cost_usd runs on across the program's turns,
          // from the cost a resume restored, as it did when each turn resumed in a program of its own.
          const u = message.usage;
          const sum = addUsage(finalUsage ?? noUsage(), usage(u.input_tokens ?? 0, u.output_tokens ?? 0, u.cache_read_input_tokens ?? 0, u.cache_creation_input_tokens ?? 0));
          finalUsage = usage(sum.input, sum.output, sum.cacheRead, sum.cacheWrite, message.total_cost_usd);
          events.usage?.(finalUsage);
          // A result naming the prompt, in either uuid field, answers it. One naming none answers as
          // Subagents.unnamed says on a program that never named a uuid, and is otherwise the program's
          // own turn, counted if it read no tell. Before the prompt's answer such a turn answers
          // nothing. From it on, the last of the program's turns gives the answer.
          const uuids = message.user_message_uuids ?? (message.user_message_uuid ? [message.user_message_uuid] : undefined);
          const prompt = uuids ? uuids.includes(promptId) : !program.named && subagents.unnamed();
          if (!tells.consumed(uuids) && !prompt) ownTurns += 1;
          answered ||= prompt;
          if (answered) {
            answer = undefined;
            failure = undefined;
            failureText = "";
            if (asked !== undefined) {
              // sous ended the turn on the question, so the turn answers whatever the subtype says.
              const ok = message.subtype === "success" && !message.is_error;
              const said = (ok && message.result) || text;
              answer = { sessionId, model: program.model, text: said, usage: total(), asked, ...(notes.length ? { notes } : {}) };
            } else if (message.subtype === "success" && !message.is_error) {
              const said = message.result || text;
              const cut = message.stop_reason ? STOPS[message.stop_reason] : undefined;
              if (cut) {
                // A refused or cut-off answer fails the same way on every try.
                failure = { kind: "failed", retry: false };
                failureText = cut;
              } else {
                answer = { sessionId, model: program.model, text: said, usage: finalUsage, ...(notes.length ? { notes } : {}) };
              }
            } else if (message.subtype === "success") {
              failureText = message.result;
              if (message.api_error_status === 401) authFailed = true;
            } else {
              failureText = message.errors.join("\n");
            }
          }
          program.protocol.programTurnEnded();
          inTurn = false;
          break;
        }
      }
    }
    settled = subagents.settled(inTurn, answered, tells.pending(), abort.signal.aborted);
  } catch (error) {
    if (!abort.signal.aborted) failureText ||= program.stderr.trim() || (error instanceof Error ? error.message : String(error));
  } finally {
    release();
    step.signal?.removeEventListener("abort", stop);
    program.asking.record = undefined;
    // A held turn that answered keeps the program for the step's next turn, unless a background task
    // still runs in it. Any other end closes it. A turn that asked closes it too, since the person
    // answers in the session by hand, in a program of their own.
    const keep = step.hold && settled && !abort.signal.aborted && asked === undefined && answer !== undefined && !subagents.busy();
    if (keep) await held.keep(sessionId, program);
    else await program.close();
  }

  // A stop after the turn ended keeps the answer, and Subagents.settled says when a stop before it does.
  if (answer && (settled || !abort.signal.aborted)) return { ...answer, ...extras() };
  if (step.signal?.aborted) fail("The step was stopped.", { kind: "stopped" });
  // The question is in the session even when the program ended before its result.
  if (asked !== undefined) return { sessionId, model: program.model, text, usage: total(), asked, ...(notes.length ? { notes } : {}), ...extras() };
  if (failure) fail(failureText, failure);
  if (/No conversation found/i.test(program.stderr)) {
    const missing = step.resume ?? sessionId;
    fail(`No Claude Code session ${missing} to ${step.fork ? "fork" : "resume"}.`, { kind: "no_session", sessionId: missing });
  }
  if (limit || limitSeen) fail(failureText || "Claude Code hit its usage limit.", { kind: "usage_limit", ...limit });
  if (authFailed) fail(failureText || "Claude Code is not logged in.", { kind: "auth" });
  return fail(failureText || "Claude Code ended the step without an answer.", { kind: "failed", retry: true });
}
