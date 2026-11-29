// `sous check`: what can be known about a workflow without running it. The script parses, the
// inputs given fit what it declares, and each workflow, agent, MCP server and script file it
// names exists. It reads the names from the parsed script. Names built at run time can't be
// checked, so it reads strings written in the script only. An agent named by an input, as
// agentType: args.planner, is checked with the input given or its default.
// A step that names an agent and a harness must be able to run that agent there. A room's options
// must be ones room() takes, as far as the text shows them, and so must the options of each talk()
// on it and of each send() with `in`.

import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import {
  HARNESSES,
  harnessName,
  isHarness,
  lookupAgents,
  lookupMcpServers,
  lookupSettings,
  missingServer,
  planStep,
  removedHarness,
  routeHarness,
  type McpLookup,
} from "../agents.js";
import type { HarnessId } from "@sous-run/harnesses";
import { nextRun, parseCron } from "../runs/cron.js";
import { loadConfig, loadSecrets, type HomePaths } from "../runs/home.js";
import { projectWorkflows, resolveWorkflow } from "./dir.js";
import { checkInputs } from "./meta.js";
import { ROOM_KEYS, ROOM_TURNS, SAYS, TALK_SAYS } from "../room/options.js";
import { CAN_KEYS, CAN_SAYS, START_KEYS, startLimitProblem } from "../protocol/grants.js";
import { readWorkflowScript, type CanRef, type InRef, type RoomRef, type ScriptCall, type ScriptRefs, type Seen, type TalkRef } from "./script.js";

export interface CheckResult {
  workflow: string;
  file: string;
  description?: string;
  inputs: Record<string, unknown>;
  problems: string[];
  notes: string[];
}

/**
 * Hints for a workflow that outside events start. Other people write args.event.text, so a shell
 * command built from it, a prompt that starts with it, or an agent with every tool, is worth a
 * second look. A hint, not a proof.
 */
function eventNotes(calls: ScriptCall[], agents: ReturnType<typeof lookupAgents>): string[] {
  const notes: string[] = [];
  for (const call of calls) {
    const name = call.label ? `the step ${call.label}` : `a ${call.kind}() step`;
    if (call.eventText) notes.push(`${name} builds a shell command from args.event.text, which other people write. Pass it in a file or an environment variable, never in the command.`);
    if (call.promptEventText) notes.push(`${name} starts its prompt with args.event.text, which other people write. sous sends a prompt as written, so text that starts with / runs a slash command. Put your own words first.`);
    if (call.kind !== "agent") continue;
    const planned = call.agent ? planStep(agents, call.agent, call.model ? { model: call.model } : {}) : undefined;
    const tools = planned && "plan" in planned ? planned.plan.tools : undefined;
    if (!tools?.length) notes.push(`${name} has no tools list, so its agent can run any tool. Give the step that reads args.event.text an agent with tools: [Read] and a schema, as sous guide events shows.`);
  }
  return notes;
}

export function checkWorkflow(paths: HomePaths, projectDir: string, nameOrPath: string, given?: Record<string, unknown>): CheckResult {
  const resolved = resolveWorkflow(paths, projectDir, nameOrPath);
  const problems: string[] = [];
  const notes: string[] = [];
  const dirs = projectWorkflows(paths, projectDir);
  const settings = lookupSettings(paths, projectDir);
  const agents = lookupAgents(settings);
  let mcp: McpLookup | undefined;
  try {
    mcp = lookupMcpServers(settings, { ...process.env, ...loadSecrets(paths) });
  } catch (error) {
    problems.push((error as Error).message);
  }
  const checkServers = (names: string[], harness: HarnessId, within: string) => {
    for (const name of names) if (mcp && !mcp.find(name, harness)) problems.push(`${within}${missingServer(name, harness, mcp)}`);
  };

  // A default harness or model sous no longer runs would send steps to Claude Code without a word.
  const config = loadConfig(paths);
  if (config.defaultHarness !== undefined && !isHarness(config.defaultHarness)) {
    problems.push(`the configured default harness "${config.defaultHarness}" is not one sous runs. Use one of ${HARNESSES.join(", ")}.`);
  }
  const defaultModel = removedHarness(config.defaultModel);
  if (defaultModel) problems.push(`the configured default ${defaultModel}`);
  problems.push(...(resolved.extras.metaProblems ?? []));
  // The inputs as the run would get them, defaults included, for the agents they name.
  const inputs = checkInputs(resolved.extras, given ?? {});
  if (given) problems.push(...inputs.problems);

  const seen = new Set<string>();
  const visit = (name: string, refs: ScriptRefs, depth: number) => {
    if (seen.has(name)) return;
    seen.add(name);
    const where = name === resolved.name ? "" : ` (in ${name})`;
    const within = name === resolved.name ? "" : `in ${name}: `;
    if (depth > 5) {
      problems.push(`workflows nest more than 5 levels deep${where}`);
      return;
    }
    for (const child of refs.workflows) {
      const text = dirs.resolve(child);
      if (text === undefined) {
        problems.push(`no saved workflow "${child}"${where}`);
        continue;
      }
      let childRefs: ScriptRefs;
      try {
        childRefs = readWorkflowScript(text).refs;
      } catch (error) {
        problems.push(`workflow "${child}" does not parse: ${(error as Error).message}`);
        continue;
      }
      visit(child, childRefs, depth + 1);
    }
    for (const model of refs.models) {
      const removed = removedHarness(model);
      if (removed) problems.push(`${within}${removed}`);
    }
    // Each step's options: the agent it names, the model or harness, and its MCP servers.
    for (const step of refs.steps) {
      const { model, mcp: servers } = step;
      // A nested workflow's inputs come from its caller at run time, so only the checked one's are known.
      const named = depth === 1 && step.agentInput ? inputs.args[step.agentInput] : undefined;
      const agentType = step.agentType ?? (typeof named === "string" && named ? named : undefined);
      const from = step.agentType === undefined && agentType ? `--${step.agentInput}: ` : "";
      if (agentType) {
        const planned = planStep(agents, agentType, { ...(model ? { model } : {}), ...(servers.length ? { mcp: servers } : {}) });
        if ("problem" in planned) {
          problems.push(`${within}${from}${planned.problem}`);
          continue;
        }
        const { plan } = planned;
        if (!model && step.setsModel && plan.agent.from !== "rulesync") {
          const from = harnessName(plan.agent.from);
          notes.push(`${within}a step with agent "${agentType}" picks its harness while running. The agent comes from ${plan.agent.file}, so the step stops on any harness but ${from}.`);
        }
        checkServers(plan.mcp ?? [], plan.harness, within);
      } else if (!step.setsAgentType) {
        checkServers(servers, routeHarness(model) ?? settings.defaultHarness, within);
      }
    }
    for (const file of refs.scripts) {
      const full = isAbsolute(file) ? file : join(projectDir, file);
      if (!existsSync(full)) notes.push(`script ${file} is not in ${projectDir}${where}. It must exist where the run works.`);
    }
    // sous sends a prompt as written, so one that starts with a value from outside could run a slash command.
    for (const { label, line } of refs.runTimePrompts) {
      const step = label === undefined ? "agent" : `agent "${label}"`;
      notes.push(`${within}${step} (line ${line}) starts its prompt with a value made at run time. A value that starts with "/" would run a command. Start the prompt with fixed words.`);
    }
    if (refs.choosesAnyWorkflow) notes.push(`an agent may pick any saved workflow${where}`);
    for (const room of refs.rooms) problems.push(...roomProblems(room).map((problem) => `${within}${problem}`));
    for (const talk of refs.talks) problems.push(...talkProblems(talk, refs.rooms).map((problem) => `${within}${problem}`));
    for (const into of refs.ins) problems.push(...inProblems(into, refs.rooms).map((problem) => `${within}${problem}`));
    for (const can of refs.cans) problems.push(...canProblems(can).map((problem) => `${within}${problem}`));
  };
  visit(resolved.name, resolved.refs, 1);

  const extras = resolved.extras;
  if (!Object.keys(extras.inputs).length) notes.push("declares no inputs, so it takes any");
  if (extras.schedule) {
    const next = nextRun(parseCron(extras.schedule.cron));
    notes.push(`the service starts it at "${extras.schedule.cron}"${next ? `, next ${next.toLocaleString()}` : ""}, when it runs (sous daemon start)`);
  }
  if (extras.on?.length) notes.push(...eventNotes(resolved.refs.calls, agents));
  return {
    workflow: resolved.name,
    file: resolved.file,
    ...(extras.description ? { description: extras.description } : {}),
    inputs: extras.inputs,
    problems: [...new Set(problems)],
    notes: [...new Set(notes)],
  };
}

const literal = (value: Seen | undefined) => (value?.t === "literal" ? value : undefined);

/** What a room() call's text shows is wrong, in the words room() uses when it starts. A value made
 *  at run time is not checked here. room() checks it before the room's first turn. */
function roomProblems(room: RoomRef): string[] {
  const found: string[] = [];
  const { options } = room;
  const props = options.t === "object" ? options.props : {};
  const name = literal(props["name"]);
  const named = typeof name?.value === "string" && name.value.trim() ? ` "${name.value.trim()}"` : "";
  const say = (problem: string) => found.push(`room${named} (line ${room.line}): ${problem}`);
  if (options.t === "literal" || options.t === "list" || options.t === "handle" || options.t === "other") say(SAYS.options);
  if (options.t !== "object") return found;
  const has = (key: string) => props[key] !== undefined || options.open;
  for (const key of Object.keys(props)) if (!(ROOM_KEYS as readonly string[]).includes(key)) say(SAYS.key(key));
  const goal = literal(props["goal"]);
  if (!has("goal") || (goal && (typeof goal.value !== "string" || !goal.value.trim()))) say(SAYS.goal);
  if (!has("members")) say(SAYS.members);
  if (name && (typeof name.value !== "string" || !name.value.trim())) say(SAYS.name);
  const turns = literal(props["turns"]);
  if (turns && !ROOM_TURNS.includes(turns.value as never)) say(SAYS.turns(turns.value));
  const hears = literal(props["hears"]);
  if (hears && hears.value !== "all" && hears.value !== "addressed") say(SAYS.hears(hears.value));
  const maxRounds = literal(props["maxRounds"]);
  if (maxRounds && (typeof maxRounds.value !== "number" || !Number.isInteger(maxRounds.value) || maxRounds.value < 1)) say(SAYS.maxRounds(maxRounds.value));
  const schema = props["schema"];
  if (schema?.t === "literal" || schema?.t === "list" || schema?.t === "handle") say(SAYS.schema);
  if (props["decider"] === undefined && !options.open) {
    if (turns?.value === "moderated") say(SAYS.moderated);
    if (schema !== undefined) say(SAYS.schemaDecider);
  }
  const labels = members(props["members"], say);
  const decider = props["decider"];
  const handles = labels?.map((member) => member.at);
  if (decider && decider.t !== "unknown" && (decider.t !== "handle" || (handles && !handles.includes(decider.at)))) say(SAYS.decider);
  opening(props["opening"], labels?.map((member) => member.label), say);
  return found;
}

/** The literal name of a room() call, when the text shows one. */
function roomName(room: RoomRef | undefined): string | undefined {
  const name = literal(room?.options.t === "object" ? room.options.props["name"] : undefined);
  return typeof name?.value === "string" && name.value.trim() ? name.value.trim() : undefined;
}

/** What a talk() call's text shows is wrong. A value made at run time is left to the run. */
function talkProblems(talk: TalkRef, rooms: RoomRef[]): string[] {
  const found: string[] = [];
  const name = roomName(rooms.find((room) => room.at === talk.room));
  const say = (problem: string) => found.push(`talk${name === undefined ? "" : ` of room "${name}"`} (line ${talk.line}): ${problem}`);
  const { options } = talk;
  if (options.t === "literal" || options.t === "list" || options.t === "handle" || options.t === "room" || options.t === "other") say(TALK_SAYS.options);
  if (options.t !== "object") return found;
  for (const key of Object.keys(options.props)) if (key !== "rounds" && key !== "goal") say(TALK_SAYS.key(key));
  const rounds = literal(options.props["rounds"]);
  if (rounds && (typeof rounds.value !== "number" || !Number.isInteger(rounds.value) || rounds.value < 1)) say(TALK_SAYS.rounds(rounds.value));
  const goal = literal(options.props["goal"]);
  if (goal && (typeof goal.value !== "string" || !goal.value.trim())) say(TALK_SAYS.goal);
  return found;
}

/** What a send() or an agent() with `in` shows is wrong, as the run reads it. agent() takes no
 *  `in` whatever its value. A send with `in` takes no schema and no until, whatever its room. Its
 *  `in` is a room, and not the text's undefined, and its handle is one of the room's members when
 *  the text shows them all. A value made at run time is left to the run. */
function inProblems(into: InRef, rooms: RoomRef[]): string[] {
  const found: string[] = [];
  const say = (problem: string) => found.push(`${into.step}${into.label === undefined ? "" : ` "${into.label}"`} (line ${into.line}): ${problem}`);
  const props = into.options.t === "object" ? into.options.props : {};
  const room = props["in"];
  if (!room) return found;
  if (into.step === "agent") {
    say(TALK_SAYS.agent);
    return found;
  }
  // The run refuses a schema or an until that is not undefined, and a value made at run time may be undefined.
  if (props["schema"] && props["schema"].t !== "unknown") say(TALK_SAYS.schema);
  if (props["until"] && props["until"].t !== "unknown") say(TALK_SAYS.until);
  if (room.t === "unknown" && !into.undefined) return found;
  if (room.t !== "room") {
    say(TALK_SAYS.room);
    return found;
  }
  const made = rooms.find((ref) => ref.at === room.at);
  const options = made?.options.t === "object" ? made.options.props : undefined;
  const known = options && members(options["members"], () => {});
  const handle = into.handle;
  if (known && handle?.t === "handle" && !known.some((member) => member.at === handle.at)) say(TALK_SAYS.member(handle.label ?? "this session"));
  return found;
}

/** What a `can` the text writes shows is wrong, in the words the run uses (protocol/grants.ts).
 *  A value made at run time is left to the run. */
function canProblems(ref: CanRef): string[] {
  const found: string[] = [];
  const say = (problem: string) => found.push(`${ref.step}${ref.label === undefined ? "" : ` "${ref.label}"`} (line ${ref.line}): ${problem}`);
  const { can } = ref;
  if (can.t === "unknown") return found;
  if (can.t !== "object") {
    say(CAN_SAYS.options);
    return found;
  }
  for (const key of Object.keys(can.props)) if (!(CAN_KEYS as readonly string[]).includes(key)) say(CAN_SAYS.key(key));
  const { start, run } = can.props;
  if (start?.t === "object") {
    for (const [key, limit] of Object.entries(start.props)) {
      if (!START_KEYS.includes(key)) say(CAN_SAYS.startKey(key));
      else if (limit.t !== "unknown") {
        // A value the text shows that is no literal, such as a list, fits no limit.
        const problem = startLimitProblem(key, limit.t === "literal" ? limit.value : null);
        if (problem) say(problem);
      }
    }
  } else if (start && start.t !== "unknown" && !(start.t === "literal" && start.value === true)) say(CAN_SAYS.start);
  for (const key of ["say", "stop"] as const) {
    const handles = can.props[key];
    if (!handles || handles.t === "unknown") continue;
    if (handles.t !== "list") {
      say(CAN_SAYS.handles(key));
      continue;
    }
    const item = handles.items.find((one) => one.t !== "handle" && one.t !== "unknown");
    if (item?.t === "literal" && typeof item.value === "string") say(CAN_SAYS.label(key, item.value));
    else if (item) say(CAN_SAYS.handles(key));
  }
  const names = run?.t === "list" && run.items.every((name) => name.t === "unknown" || (name.t === "literal" && typeof name.value === "string" && name.value.trim() !== ""));
  if (run && run.t !== "unknown" && !names && !(run.t === "literal" && run.value === false)) say(CAN_SAYS.run);
  return found;
}

/** Checks the members the text writes. Gives each member's handle and label when the text shows
 *  them all, else undefined. */
function members(value: Seen | undefined, say: (problem: string) => void): Array<{ at: number; label: string | undefined }> | undefined {
  if (value === undefined || value.t === "unknown") return undefined;
  if (value.t !== "list" || (!value.open && value.items.length < 2)) {
    say(SAYS.members);
    return undefined;
  }
  const known: Array<{ at: number; label: string | undefined }> = [];
  value.items.forEach((item, index) => {
    if (item.t === "handle") known.push({ at: item.at, label: item.label });
    else if (item.t === "object") {
      const { session, role, ...rest } = item.props;
      if (Object.keys(rest).length) say(SAYS.memberKeys(index, Object.keys(rest)));
      if (session?.t === "handle") known.push({ at: session.at, label: session.label });
      else if (session === undefined ? !item.open : session.t !== "unknown") say(SAYS.session(index));
      const line = literal(role);
      if (line && (typeof line.value !== "string" || !line.value.trim())) say(SAYS.role(index));
    } else if (item.t !== "unknown") say(SAYS.member(index));
  });
  const labels = new Set<string>();
  for (const { label } of known) {
    if (label === "all") say(SAYS.all);
    else if (label !== undefined && labels.has(label)) say(SAYS.twice(label));
    if (label !== undefined) labels.add(label);
  }
  return !value.open && known.length === value.items.length ? known : undefined;
}

/** Checks the opening messages the text writes. A label is checked only when the text shows every member's. */
function opening(value: Seen | undefined, labels: Array<string | undefined> | undefined, say: (problem: string) => void): void {
  if (value === undefined || value.t === "unknown") return;
  if (value.t !== "list") return void say(SAYS.opening);
  const all = labels?.every((label) => label !== undefined) ? new Set(labels as string[]) : undefined;
  value.items.forEach((item, index) => {
    if (item.t === "unknown") return;
    if (item.t !== "object") return void say(SAYS.message(index));
    const { from, to, text, ...rest } = item.props;
    if (Object.keys(rest).length) say(SAYS.messageKeys(index, Object.keys(rest)));
    const [sender, receiver, words] = [literal(from), literal(to), literal(text)];
    if (sender && (typeof sender.value !== "string" || (all && !all.has(sender.value)))) say(SAYS.from(index, sender.value));
    if (receiver && (typeof receiver.value !== "string" || (all && receiver.value !== "all" && !all.has(receiver.value)))) say(SAYS.to(index, receiver.value));
    if (sender && receiver && sender.value === receiver.value) say(SAYS.self(index, String(sender.value)));
    if (words && typeof words.value !== "string") say(SAYS.text(index, words.value));
  });
}
