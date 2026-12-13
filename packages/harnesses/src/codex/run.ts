// One turn on Codex: one turn/start on a thread of an app-server. A turn with hold keeps the
// server and its thread open for the session's next turn, which then sends only its turn/start.
// A prompt that starts with a slash command Codex has goes to its own method: /goal to
// thread/goal/set, whose turns run until the goal stops, /review, /compact, a skill as a skill
// item, and /prompts:<name> as the prompt file's text.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ASKED_REFUSAL, addAsked, questionText } from "../ask.js";
import { checkStep, StepFailure } from "../failure.js";
import { withTimeout } from "../timeout.js";
import { refusal } from "../tools.js";
import type { Held, HeldProgram } from "../held.js";
import type { Failure, HistoryEntry, Step, StepEvents, StepResult } from "../types.js";
import { configuredServers, type Mode, protocolEnv, resetAt, threadConfig, toolNotes } from "./config.js";
import type { CommandExecutionRequestApprovalResponse } from "./generated/v2/CommandExecutionRequestApprovalResponse.js";
import type { FileChangeRequestApprovalResponse } from "./generated/v2/FileChangeRequestApprovalResponse.js";
import type { McpServerElicitationRequestParams } from "./generated/v2/McpServerElicitationRequestParams.js";
import type { McpServerElicitationRequestResponse } from "./generated/v2/McpServerElicitationRequestResponse.js";
import type { PermissionsRequestApprovalParams } from "./generated/v2/PermissionsRequestApprovalParams.js";
import type { PermissionsRequestApprovalResponse } from "./generated/v2/PermissionsRequestApprovalResponse.js";
import type { ThreadGoalUpdatedNotification } from "./generated/v2/ThreadGoalUpdatedNotification.js";
import type { Turn } from "./generated/v2/Turn.js";
import type { TurnCompletedNotification } from "./generated/v2/TurnCompletedNotification.js";
import type { UserInput } from "./generated/v2/UserInput.js";
import { codexEnv, codexLogin, StopGate } from "./program.js";
import { stepPermissions } from "./permissions.js";
import { newTally, type Tally, tallyNotification, toolCallsOf } from "./protocol.js";
import { AppServer, RpcError, type ThreadOpened } from "./rpc.js";
import { dropsNote, expandPrompt, goalReport, readSlash, type Slash } from "./slash.js";
import { steerTurn } from "./steer.js";
import { Children } from "./subagents.js";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };

/** Starts an app-server, with args after app-server, and does the handshake. */
export async function openServer(path: string, env: Record<string, string | undefined>, cwd?: string, args: string[] = []): Promise<AppServer> {
  const server = new AppServer(path, env, cwd, args);
  try {
    await handshake(server);
  } catch (error) {
    await server.close();
    throw error;
  }
  return server;
}

/** The handshake with a server that started: initialize, then the initialized notice. */
export async function handshake(server: AppServer): Promise<void> {
  await server.request("initialize", {
    clientInfo: { name: "sous", title: "sous", version: pkg.version },
    capabilities: { experimentalApi: true, requestAttestation: false },
  });
  server.notify("initialized");
}

// Codex names a thread it cannot load only in the message text.
const THREAD_ERRORS = ["no rollout found for thread id", "thread not loaded:", "invalid thread id:", "invalid session id:"];
const isThreadError = (error: unknown) => error instanceof Error && THREAD_ERRORS.some((text) => error.message.includes(text));

// Failures that fail the same way again.
const FINAL_ERRORS = new Set(["contextWindowExceeded", "sessionBudgetExceeded", "modelNotFound", "badRequest", "cyberPolicy", "misalignmentPolicyViolation", "inferenceHookDenied", "tooManyDenials"]);

// How long a stop waits for Codex to end the turn before it closes the server.
const STOP_WAIT_MS = 10_000;

/**
 * What a /compact step answers, as Codex's own view says it, since a compact turn has no agent
 * message. A compaction Codex makes on its own in another turn gives that turn no text.
 */
const COMPACTED = "Context compacted";

/** The turn's input: the note as its own text item, then the prompt, then the images. */
function turnInput(step: Step): UserInput[] {
  return [
    ...(step.note === undefined ? [] : [{ type: "text", text: step.note, text_elements: [] } satisfies UserInput]),
    { type: "text", text: step.prompt, text_elements: [] },
    ...(step.images ?? []).map((image): UserInput => ({ type: "image", url: `data:${image.mimeType};base64,${image.data}` })),
  ];
}

/** What a slash prompt's command drops of the step: a note or images it has no place for. */
function slashNotes(step: Step, slash: Slash): string[] {
  // The command each kind of slash prompt is, as the person typed it.
  const command = slash.kind === "goal-show" ? "/goal" : slash.kind === "goal-clear" ? "/goal clear" : `/${slash.kind}`;
  const noNote = dropsNote(slash);
  const noImages = slash.kind === "goal" || slash.kind === "goal-show" || slash.kind === "goal-clear" || slash.kind === "compact" || slash.kind === "review";
  return [
    ...(step.note !== undefined && noNote ? [`Codex's ${command} takes no note, so the note did not reach it.`] : []),
    ...(step.images?.length && noImages ? [`Codex's ${command} takes no images, so the images did not reach it.`] : []),
  ];
}

/** The params of item/tool/requestUserInput. The generated types leave this experimental request out. */
interface UserInputRequest {
  threadId: string;
  turnId: string;
  questions: { id: string; question: string; options: { label: string }[] | null }[];
}

/**
 * Answers what the server asks during a turn: approvals by the step's tool lists, and questions to
 * a person. A step without ask answers a question with an error. A step with ask hands it to ask,
 * which ends the turn, and refuses it. An MCP approval names its tool in _meta.tool_name, or else
 * the tally's call that its server runs on the asking thread, which may be a child's. A step under
 * a permission profile gets no extra sandbox rights, since they would reach past the profile.
 */
function requestHandler(step: Step, history: (entry: Omit<HistoryEntry, "at">) => void, tally: Tally, children: Children, ask: (request: UserInputRequest) => void, profiled: boolean) {
  function decline(tool: string, why: string, thread?: string) {
    history({ role: "tool", kind: "toolResult", text: `Declined: ${why}`, toolName: tool, isError: true, ...(children.has(thread) ? { subagent: thread } : {}) });
  }

  return function onRequest(method: string, params: unknown): unknown {
    // Each approval names the thread that asks, which may be a child's.
    const { threadId: thread } = (params ?? {}) as { threadId?: string };
    switch (method) {
      case "item/commandExecution/requestApproval": {
        const why = refusal(step.tools, "Bash");
        if (why) decline("Bash", why, thread);
        return { decision: why ? "decline" : "accept" } satisfies CommandExecutionRequestApprovalResponse;
      }
      case "item/fileChange/requestApproval": {
        const why = refusal(step.tools, "Edit") ?? refusal(step.tools, "Write");
        if (why) decline("Edit", why, thread);
        return { decision: why ? "decline" : "accept" } satisfies FileChangeRequestApprovalResponse;
      }
      case "item/permissions/requestApproval": {
        // Extra sandbox rights for this turn only. The deny list acts on the actions themselves.
        const { permissions } = params as PermissionsRequestApprovalParams;
        if (profiled) return { permissions: {}, scope: "turn" } satisfies PermissionsRequestApprovalResponse;
        return {
          permissions: { ...(permissions.network ? { network: permissions.network } : {}), ...(permissions.fileSystem ? { fileSystem: permissions.fileSystem } : {}) },
          scope: "turn",
        } satisfies PermissionsRequestApprovalResponse;
      }
      case "mcpServer/elicitation/request": {
        const p = params as McpServerElicitationRequestParams;
        const meta = p._meta as { codex_approval_kind?: string; tool_name?: string } | null;
        // A tool approval runs unless the lists refuse it. A form wants a person, so it is declined.
        if (meta?.codex_approval_kind !== "mcp_tool_call") return { action: "decline", content: null, _meta: null } satisfies McpServerElicitationRequestResponse;
        // sous's own tools run whatever the step's lists say.
        if (step.protocol && p.serverName === "sous") return { action: "accept", content: null, _meta: null } satisfies McpServerElicitationRequestResponse;
        const call = tally.calls.get(tally.running.get(`${p.threadId}:${p.serverName}`) ?? "");
        const tool = meta.tool_name ? `mcp__${p.serverName}__${meta.tool_name}` : (call?.tool ?? `mcp__${p.serverName}__`);
        const why = refusal(step.tools, tool);
        if (why) decline(tool, why, p.threadId);
        // The call sous declined never reaches its server.
        if (why && call?.tool === tool) call.hook = true;
        return { action: why ? "decline" : "accept", content: null, _meta: null } satisfies McpServerElicitationRequestResponse;
      }
      case "item/tool/requestUserInput": {
        if (!step.ask) throw new RpcError("No one answers questions during a step. Ask the question in your answer instead.", -32000);
        const request = params as UserInputRequest;
        ask(request);
        return { answers: Object.fromEntries((request.questions ?? []).map((question) => [question.id, { answers: [ASKED_REFUSAL] }])) };
      }
      case "currentTime/read":
        return { currentTimeAt: Math.floor(Date.now() / 1000) };
      default:
        throw new RpcError(`sous does not answer ${method}.`, -32601);
    }
  };
}

export async function runCodex(path: string, step: Step, events: StepEvents, held: Held<CodexProgram>): Promise<StepResult> {
  const notes: string[] = [...toolNotes(step)];
  if (step.skills?.length) notes.push(`Codex gets no skills from a step, so ${step.skills.join(", ")} did not reach it.`);
  const { mode, args } = stepPermissions(step, notes);
  checkStep(step, notes);
  if (step.signal?.aborted) throw new StepFailure("The step was stopped before it started.", { kind: "stopped" }, { notes });

  const history = (entry: Omit<HistoryEntry, "at">) => events.history?.({ ...entry, at: Date.now() });
  let threadId: string | undefined;
  let turnId: string | undefined;
  let model = step.model ?? "";
  const tally = newTally();

  const slash = readSlash(step.prompt);
  notes.push(...slashNotes(step, slash));
  // The step's thread's own subagents. A child that runs holds the step's turn: its end waits in
  // ending until the last child ends.
  const children = new Children((event) => events.subagent?.(event));
  let ending: Pick<Turn, "status" | "error"> | undefined;
  // A goal runs turns until its status leaves active. goalTurn is true while one of them runs.
  const goal = slash.kind === "goal";
  let goalStatus = "active";
  let goalTurn = false;
  // The text of the goal turn whose accepted done report paused the goal, which ends the step.
  let paused: string | undefined;
  // True once the pause has answered and no goal turn runs on the thread. The step ends then.
  let settled = false;

  // The seam onto the turn, from turn/start to turn/completed or a stop.
  let seam: ReturnType<typeof steerTurn> | undefined;
  // The turn can end before the turn/start reply comes. The seam then never opens.
  let turnEnded = false;
  // A stopped step takes no message, so no seam opens after the stop.
  let stopped = false;
  const closeSeam = () => seam?.close() && events.steer?.(undefined);
  const openSeam = (id: string) => {
    closeSeam();
    if (stopped || paused !== undefined) return;
    seam = steerTurn({ server: server!, threadId: threadId!, turnId: id, delivered: (told) => history({ role: "user", kind: "text", text: told }), note: (note) => notes.push(note) });
    events.steer?.(seam.send);
  };
  let finish!: (turn: Pick<Turn, "status" | "error">) => void;
  // A goal the step stopped ends stopped, also when its last turn answered before the interrupt
  // reached it, unless the goal was met.
  const goalEnd = (turn: Pick<Turn, "status" | "error">): Pick<Turn, "status" | "error"> =>
    goal && stopped && goalStatus !== "complete" && turn.status === "completed" ? { status: "interrupted", error: null } : turn;
  const turnDone = new Promise<Pick<Turn, "status" | "error">>((resolve) => (finish = resolve));
  // A turn that completed while a child runs ends the step once the last child has ended. After a
  // stop, which may reach sous before the turn/completed does, it ends the step as stopped at once.
  const end = (turn: Pick<Turn, "status" | "error">) => {
    if (!children.holds() || turn.status !== "completed") finish(turn);
    else if (stopped) finish({ status: "interrupted", error: null });
    else ending = turn;
  };

  const fail = (message: string, failure: Failure): never => {
    throw new StepFailure(message, failure, { usage: tally.spent, ...(threadId ? { sessionId: threadId } : {}), notes, refusedStops: tally.refusedStops, subagents: children.records(), ...(step.protocol ? { toolCalls: toolCallsOf(tally) } : {}) });
  };

  function onNotification(method: string, params: unknown) {
    if (children.read(method, params, threadId, turnId) && ending && !children.holds()) finish(ending);
    switch (method) {
      case "turn/started": {
        const p = params as { threadId: string; turn: Turn };
        if (p.threadId !== threadId) break;
        if (!goal) turnId ??= p.turn.id;
        else {
          // Each turn of a goal has an id and a seam of its own. A turn that starts after a stop,
          // as when the pause came after the turn had ended, gets the interrupt the stop sent.
          turnId = p.turn.id;
          goalTurn = true;
          if (stopped || paused !== undefined) server?.request("turn/interrupt", { threadId, turnId }).catch(() => undefined);
          openSeam(turnId);
        }
        break;
      }
      case "thread/goal/updated":
      case "thread/goal/cleared": {
        const p = params as Partial<ThreadGoalUpdatedNotification> & { threadId: string };
        if (!goal || p.threadId !== threadId) break;
        goalStatus = p.goal?.status ?? "cleared";
        // A goal that stops between its turns ends the step with the last turn's answer. sous's own
        // pause ends it once no goal turn runs.
        if (goalStatus !== "active" && !goalTurn && paused === undefined) end(goalEnd({ status: "completed", error: null }));
        break;
      }
      case "turn/completed": {
        const p = params as TurnCompletedNotification;
        if (p.threadId !== threadId || (turnId && p.turn.id !== turnId)) break;
        goalTurn = false;
        closeSeam();
        // A turn that started before the pause landed ends the step as the paused turn did, with
        // its own answer when its report is the done report that counts.
        if (paused !== undefined) {
          if (step.protocol?.reportedDone?.(p.turn.id)) paused = tally.text;
          tally.text = paused;
          if (settled) end({ status: "completed", error: null });
          break;
        }
        // An active goal goes on to its next turn, unless this turn reported done: then sous pauses
        // the goal, as a stop does, and the step ends completed. A turn that failed or stopped ends it.
        if (goal && goalStatus === "active" && p.turn.status === "completed") {
          if (!stopped && step.protocol?.reportedDone?.(p.turn.id)) pause(p.threadId);
          break;
        }
        turnEnded = true;
        end(goalEnd(p.turn));
        break;
      }
      default:
        tallyNotification(method, params, tally, { threadId, turnId, child: (id) => children.has(id) }, history, events);
    }
    // Each notification may start or end a child, or start a turn: the gate names the stop to refuse.
    gate?.set(threadId, children.holds() ? undefined : turnId);
  }

  // A fork always opens a server of its own, and the resumed thread's kept server stays kept.
  const kept = step.fork ? undefined : await held.take(step.resume, codexFits(path, step));
  let server: AppServer | undefined = kept?.server;
  // The file that tells sous's Stop hook which stop it may refuse. It lives as long as the program.
  const gate = kept ? kept.gate : step.protocol?.stopHook ? new StopGate() : undefined;
  let stopTimer: NodeJS.Timeout | undefined;
  // Pauses the goal after a turn that reported done. A pause Codex refuses is handled as a stop
  // handles one: the goal's next turn is interrupted, which pauses the goal, and a note says so.
  // Codex may have started that turn before the pause landed, and its turn/started may come after
  // the reply, so the step ends only once the thread shows no turn running.
  const pause = (thread: string) => {
    paused = tally.text;
    void (async () => {
      try {
        await server!.request("thread/goal/set", { threadId: thread, status: "paused" });
      } catch (error) {
        notes.push(`sous could not pause the goal, so it interrupts the goal's next turn, as a stop does: ${error instanceof Error ? error.message : String(error)}`);
      }
      await threadIdle(server!, thread);
      settled = true;
      if (!goalTurn) end({ status: "completed", error: null });
    })();
  };
  const stop = () => {
    stopped = true;
    closeSeam();
    if (threadId && turnId) server?.request("turn/interrupt", { threadId, turnId }).catch(() => undefined);
    if (goal && threadId) {
      // A paused goal starts no turn after this one. Between turns the step ends now.
      server?.request("thread/goal/set", { threadId, status: "paused" }).catch(() => undefined);
      if (!goalTurn) finish({ status: "interrupted", error: null });
    }
    // A turn that waits for its children ends now. Closing the server stops them.
    if (ending) finish({ status: "interrupted", error: null });
    // A stop before turn/start answered runs again after it, with the same deadline.
    stopTimer ??= setTimeout(() => finish({ status: "interrupted", error: null }), STOP_WAIT_MS);
  };
  step.signal?.addEventListener("abort", stop, { once: true });
  history({ role: "user", kind: "text", text: step.prompt });

  // The question the agent asked through requestUserInput, on a step with ask.
  let asked: string | undefined;
  const ask = (request: UserInputRequest) => {
    asked = addAsked(asked, questionText(request));
    history({ role: "assistant", kind: "toolCall", text: questionText(request), toolName: "request_user_input" });
    // The interrupt goes after the refusal, which the server writes once this handler returns.
    setImmediate(() => server?.request("turn/interrupt", { threadId: request.threadId, turnId: request.turnId }).catch(() => undefined));
    stopTimer ??= setTimeout(() => finish({ status: "interrupted", error: null }), STOP_WAIT_MS);
  };

  let turn: Pick<Turn, "status" | "error"> | undefined;
  let answer: StepResult | undefined;
  // What config/read gave that the step could not honor. A kept program brings its own.
  let configNotes: string[] = kept?.notes ?? [];
  try {
    const handlers = { notification: onNotification, request: requestHandler(step, history, tally, children, ask, args.length > 0) };
    if (kept) {
      threadId = kept.threadId;
      model = step.model || kept.model;
      kept.server.handlers = handlers;
    } else {
      server = await openServer(path, { ...codexEnv(step.account, undefined, step.env), ...protocolEnv(step, gate?.path) }, step.cwd, args);
      server.handlers = handlers;
      const opened = await openThread(server, step, mode, (found) => (configNotes = found), fail);
      threadId = opened.thread.id;
      model = opened.model || model;
    }
    notes.push(...configNotes);
    events.session?.(threadId);
    events.model?.(model);
    if (step.signal?.aborted) fail("The step was stopped.", { kind: "stopped" });

    const started = await startWork(server!, step, threadId, mode, slash, fail);
    // The thread holds the prompt once its request has returned.
    events.delivered?.();
    if (started.text !== undefined) {
      // A goal's report or clear runs no turn.
      tally.text = started.text;
      history({ role: "assistant", kind: "text", text: tally.text });
      finish({ status: "completed", error: null });
    } else if (started.turnId) {
      turnId ??= started.turnId;
      if (!turnEnded) openSeam(turnId);
    }
    if (step.signal?.aborted) stop();
    const exited = server!.exited.then((why): never => { throw new RpcError(server?.stderr.trim() || why, -32000); });
    turn = await Promise.race([turnDone, exited]);
    // A stop after the turn completed keeps the answer, as on Claude Code.
    if (!step.signal?.aborted || turn.status === "completed") {
      const subagents = children.records();
      const own = { ...(subagents.length ? { subagents } : {}), ...(step.protocol && tally.calls.size ? { toolCalls: toolCallsOf(tally) } : {}) };
      const counted = { ...own, ...(asked !== undefined ? { asked } : {}), ...(tally.refusedStops ? { refusedStops: tally.refusedStops } : {}), ...(notes.length ? { notes } : {}) };
      const base = { sessionId: threadId, model, text: slash.kind === "compact" && tally.text === "" ? COMPACTED : tally.text, usage: tally.spent, ...counted };
      answer = turn.status === "completed" || asked !== undefined ? base : undefined;
    }
  } catch (error) {
    if (error instanceof StepFailure) throw error;
    if (step.signal?.aborted) fail("The step was stopped.", { kind: "stopped" });
    const message = error instanceof Error ? error.message : String(error);
    const stderr = server?.stderr.trim();
    // A program that exited already has its error output as the message.
    return fail(stderr && !message.includes(stderr) ? `${message}\n${stderr}` : message, { kind: "failed", retry: true });
  } finally {
    closeSeam();
    clearTimeout(stopTimer);
    step.signal?.removeEventListener("abort", stop);
    // A turn that completed keeps its program when it asked to and no child runs. Any other turn
    // closes it. A turn that asked closes it too, since the person answers in the session by hand,
    // in a program of their own.
    const completed = turn?.status === "completed" && !step.signal?.aborted && asked === undefined;
    if (server && threadId && completed && step.hold && !children.holds()) {
      await held.keep(threadId, codexProgram(server, threadId, model, configNotes, codexFits(path, step), gate));
    } else {
      gate?.close();
      if (server) await shut(server, threadId);
    }
  }

  if (answer) return answer;
  // The try returns or throws unless the turn ended.
  turn = turn!;
  if (turn.status === "interrupted" || step.signal?.aborted) {
    return fail("The step was stopped.", step.signal?.aborted ? { kind: "stopped" } : { kind: "failed", retry: true });
  }
  const error = turn.error ?? tally.lastError;
  const info = error?.codexErrorInfo;
  const message = error?.message ?? "Codex ended the turn without an answer.";
  if (info === "usageLimitExceeded") {
    const at = resetAt(tally.limits.values()) ?? (await readReset(path, step));
    return fail(message, { kind: "usage_limit", ...(at ? { resetAt: at } : {}) });
  }
  if (info === "unauthorized") return fail(message, { kind: "auth" });
  return fail(message, { kind: "failed", retry: !(typeof info === "string" && FINAL_ERRORS.has(info)) });
}

/**
 * Starts the step's work on the thread. A plain prompt, a skill and a prompt file go as a turn, and
 * /review as a review turn: each answers with its turn's id. A goal's turns and a compact turn
 * start by themselves, so their ids come with turn/started. /goal alone and /goal clear run no
 * turn and answer with their text.
 */
async function startWork(server: AppServer, step: Step, threadId: string, mode: Mode, slash: Slash, fail: (message: string, failure: Failure) => never): Promise<{ turnId?: string; text?: string }> {
  const settings = {
    approvalPolicy: mode.approvalPolicy,
    approvalsReviewer: mode.approvalsReviewer,
    ...(mode.sandboxPolicy ? { sandboxPolicy: mode.sandboxPolicy } : {}),
    ...(step.model ? { model: step.model } : {}),
    ...(step.effort ? { effort: step.effort } : {}),
  };
  switch (slash.kind) {
    case "goal-show":
      return { text: goalReport((await server.request("thread/goal/get", { threadId })).goal) };
    case "goal-clear":
      return { text: (await server.request("thread/goal/clear", { threadId })).cleared ? "Goal cleared" : "No goal set" };
    case "goal": {
      // The goal's turns take the thread's settings, so the step's go first. A note goes after
      // the objective, since the goal has no other input.
      await server.request("thread/settings/update", { threadId, ...settings });
      await server.request("thread/goal/set", { threadId, objective: withNote(slash.objective, step.note) });
      return {};
    }
    case "compact":
      await server.request("thread/compact/start", { threadId });
      return {};
    case "review": {
      await server.request("thread/settings/update", { threadId, ...settings });
      // A review's own instructions take the note after them. A review of the changes takes none.
      const target = slash.instructions === undefined ? { type: "uncommittedChanges" as const } : { type: "custom" as const, instructions: withNote(slash.instructions, step.note) };
      return { turnId: (await server.request("review/start", { threadId, target, delivery: "inline" })).turn.id };
    }
    default: {
      const input = await commandInput(server, step, slash, fail);
      return { turnId: (await server.request("turn/start", { threadId, input, ...settings })).turn.id };
    }
  }
}

/** The text with the note after a blank line, for an input that has no other place for it. */
const withNote = (text: string, note: string | undefined) => (note === undefined ? text : `${text}\n\n${note}`);

/**
 * A turn's input: the prompt as text, a skill as the text "$name" and the skill item, or a prompt
 * file's text. A command that is none of these fails the step.
 */
async function commandInput(server: AppServer, step: Step, slash: Slash, fail: (message: string, failure: Failure) => never): Promise<UserInput[]> {
  if (slash.kind === "prompt") {
    const file = join(codexLogin(codexEnv(step.account)).folder, "prompts", `${slash.name}.md`);
    if (!existsSync(file)) fail(`Codex has no prompt /prompts:${slash.name}, since ${file} does not exist.`, { kind: "failed", retry: false });
    return turnInput({ ...step, prompt: expandPrompt(readFileSync(file, "utf8"), slash.args) });
  }
  if (slash.kind !== "command") return turnInput(step);
  const listed = await server.request("skills/list", { cwds: [step.cwd] });
  const skill = listed.data.flatMap((entry) => entry.skills).find((found) => found.name === slash.name && found.enabled);
  if (!skill) {
    const known = "/goal, /review, /compact, /prompts:<name> and the skills it finds";
    fail(`Codex has no command or skill /${slash.name}. A Codex step runs ${known}.`, { kind: "failed", retry: false });
  }
  // The text names the skill with $, as a person types it in Codex, and the item loads it.
  const said = `$${slash.name}${slash.rest ? ` ${slash.rest}` : ""}`;
  return [...turnInput({ ...step, prompt: said }), { type: "skill", name: skill!.name, path: skill!.path }];
}

/** A Codex app-server a turn kept open, with its thread. */
export interface CodexProgram extends HeldProgram {
  server: AppServer;
  threadId: string;
  /** The model of the turn that kept it. */
  model: string;
  /** What config/read gave that the step could not honor, for each later turn's notes. */
  notes: string[];
  /** The Stop hook's gate file, for a step with sous's Stop hook. */
  gate?: StopGate;
}

/**
 * The settings a turn must share with a kept program to run in it. Each turn/start carries its own
 * model and effort, so those stay out. The sandbox gives the app-server its flags, and the env its
 * environment, so a turn with another env, such as other secrets, starts a server of its own. The
 * key stays in memory and is never written.
 */
function codexFits(path: string, step: Step): string {
  return JSON.stringify([path, step.cwd, step.account ?? null, step.instructions ?? null, step.tools ?? null, step.skills ?? null, step.mcpServers ?? null, step.mode ?? null, step.ask === true, step.protocol ?? null, step.sandbox ?? null, step.env ?? null]);
}

function codexProgram(server: AppServer, threadId: string, model: string, notes: string[], fits: string, gate: StopGate | undefined): CodexProgram {
  // The gate goes when the server ends any way, not only by close().
  void server.exited.then(() => gate?.close());
  const close = () => shut(server, threadId).finally(() => gate?.close());
  return { fits, server, threadId, model, notes, gate, alive: () => server.running, close };
}

/** Waits until the thread runs no turn, polling thread/read, for at most STOP_WAIT_MS. */
async function threadIdle(server: AppServer, threadId: string): Promise<void> {
  for (const until = Date.now() + STOP_WAIT_MS; Date.now() < until; await new Promise((done) => setTimeout(done, 50))) {
    const read = await server.request("thread/read", { threadId }).catch(() => undefined);
    if (read?.thread.status.type !== "active") return;
  }
}

/** Leaves the thread and stops the server, and settles once it has exited. */
async function shut(server: AppServer, threadId: string | undefined): Promise<void> {
  if (threadId && server.running) await withTimeout(server.request("thread/unsubscribe", { threadId }), 2000);
  await server.close();
}

/** Reads the config, then starts the step's thread, or resumes or forks its session. */
async function openThread(
  server: AppServer,
  step: Step,
  mode: Mode,
  found: (notes: string[]) => void,
  fail: (message: string, failure: Failure) => never,
): Promise<ThreadOpened> {
  const read = await server.request("config/read", { includeLayers: true, cwd: step.cwd });
  const { config, notes, problem } = threadConfig(step, configuredServers(read));
  found(notes);
  if (problem) fail(problem, { kind: "failed", retry: false });
  // sous's words go after the step's own instructions.
  const instructions = [step.instructions, step.protocol?.instructions].filter(Boolean).join("\n\n");
  const thread = {
    cwd: step.cwd,
    approvalPolicy: mode.approvalPolicy,
    approvalsReviewer: mode.approvalsReviewer,
    ...(mode.sandbox ? { sandbox: mode.sandbox } : {}),
    config,
    ...(step.model ? { model: step.model } : {}),
    ...(instructions ? { developerInstructions: instructions } : {}),
  };
  if (!step.resume) return server.request("thread/start", thread);
  try {
    // A fork answers with the new thread, which starts with the resumed thread's messages.
    if (step.fork) return await server.request("thread/fork", { threadId: step.resume, ...thread });
    return await server.request("thread/resume", { threadId: step.resume, ...thread });
  } catch (error) {
    if (isThreadError(error)) fail(`No Codex thread ${step.resume} to ${step.fork ? "fork" : "resume"}.`, { kind: "no_session", sessionId: step.resume });
    throw error;
  }
}

/** The reset time from account/rateLimits/read, on a fresh server since the step's has closed. */
async function readReset(path: string, step: Step): Promise<string | undefined> {
  let server: AppServer | undefined;
  try {
    server = await openServer(path, codexEnv(step.account), step.cwd);
    const read = await withTimeout(server.request("account/rateLimits/read", undefined), 5000);
    if (!read) return undefined;
    const snapshots = Object.values(read.rateLimitsByLimitId ?? {}).filter((snapshot) => snapshot !== undefined);
    return resetAt(snapshots.length ? snapshots : [read.rateLimits]);
  } catch {
    return undefined;
  } finally {
    await server?.close();
  }
}
