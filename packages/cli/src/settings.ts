// The settings of a run's members: each `set` of the tool start and each --set of sous run and sous
// resume, read against the team and then written into it. It decides from what it is given, and
// offerReader asks the programs that programsAsked names what they offer.

import type { Harness } from "@sous-run/harnesses";
import { Usage } from "./errors.js";
import type { ResolvedAgent } from "./store.js";
import type { Team } from "./workflow.js";

type Program = ResolvedAgent["program"];

const PROGRAMS: Program[] = ["claude", "codex"];

/** The name of each program in a text. */
export const PROGRAM_NAMES: Record<Program, string> = { claude: "Claude Code", codex: "Codex" };

/** The effort levels each program takes, as the harnesses check them. */
export const EFFORTS: Record<Program, string[]> = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["none", "minimal", "low", "medium", "high", "xhigh"],
};

const KEYS = ["model", "effort", "harness"] as const;

/** [<member>.]<key>=<value>: the member and the key hold no dot or equals sign, the value may. */
const GRAMMAR = /^(?:([^.=]+)\.)?([^.=]+)=(.+)$/;

/** The team's member names, for a text that lists them. */
export const membersOf = (team: Team) => Object.keys(team.members).join(", ");

/** One setting: a member's model, effort or harness. */
export interface Setting {
  member: string;
  key: (typeof KEYS)[number];
  value: string;
}

/** What a program offers: the problem that keeps it from running, or its models when sous could read them. */
export type Offers = Partial<Record<Program, { problem?: string; models?: string[] }>>;

/** What settings need from each program: `ready` asks whether it can run, and `models` asks that and its list of models. */
export type Asked = Partial<Record<Program, "ready" | "models">>;

interface SettingsOptions {
  /** start: the tool start's `set`. run and resume: the command's --set. resume takes no harness. */
  by: "start" | "run" | "resume";
  offers: Offers;
  /** The members sous added, such as setup and the overseer, which the form with no member leaves out. */
  added?: string[];
}

/** The text that refuses a harness on a member with an agent file, which names its own program. */
export const agentFileText = (member: string, agent: ResolvedAgent) =>
  `${member} is the agent file ${agent.file}, which runs on ${PROGRAM_NAMES[agent.program]}. Only a member with no agent file takes a harness.`;

/**
 * Reads each setting, [<member>.]<key>=<value>, and refuses the first wrong one with a Usage. The
 * form with no member sets the one member of a team, leaving out the members sous added. Harness
 * comes first: the value is claude or codex, the member has no agent file, and the program is
 * ready. A model and an effort are then checked against the program the member runs on after the
 * harness settings of the same call, whatever their order: an effort against the program's levels,
 * a model against the list the program gives. On Claude Code a model that starts with claude-
 * passes, and with no list, or an empty one, the model check is skipped.
 */
function readSettings(sets: string[], team: Team, agents: Record<string, ResolvedAgent>, options: SettingsOptions): Setting[] {
  const refuse = (set: string, text: string) => new Usage(`${options.by === "start" ? "set" : "--set"} ${set}: ${text}`);
  const subject = options.by === "start" ? "the helper" : "the run";
  const names = Object.keys(team.members);
  const own = names.filter((name) => !options.added?.includes(name));
  const settings = sets.map((set) => {
    const match = GRAMMAR.exec(set);
    // builder=opus names a member and no key. A member named model takes model=opus as its model.
    if (!match || (match[1] === undefined && names.includes(match[2]!) && !(KEYS as readonly string[]).includes(match[2]!))) {
      throw refuse(set, "write it as [<member>.]<key>=<value>, where the key is model, effort or harness.");
    }
    const [, named, key, value] = match as unknown as [string, string | undefined, string, string];
    if (named !== undefined && !names.includes(named)) throw refuse(set, `${subject} has no member ${named}. Its members: ${names.join(", ")}.`);
    if (!(KEYS as readonly string[]).includes(key)) throw refuse(set, `${key} is not a setting. Set model, effort or harness.`);
    if (named === undefined && own.length !== 1) {
      throw refuse(set, `${subject} has ${own.length} members, so name one, such as ${own[0]}.${key}=${value}. Its members: ${own.join(", ")}.`);
    }
    const member = named ?? own[0]!;
    if (key === "harness") {
      if (options.by === "resume") throw refuse(set, "a session cannot move to another program, so sous resume takes model and effort only.");
      if (!(PROGRAMS as string[]).includes(value)) throw refuse(set, `there is no harness ${value}. The harnesses are claude and codex.`);
      const agent = agents[member];
      if (agent?.file !== undefined) throw refuse(set, agentFileText(member, agent));
      const problem = options.offers[value as Program]?.problem;
      if (problem !== undefined) {
        const ready = PROGRAMS.filter((program) => options.offers[program]?.problem === undefined);
        throw refuse(set, `${PROGRAM_NAMES[value as Program]} is not ready on this machine: ${problem} Ready: ${ready.join(", ") || "none"}.`);
      }
    }
    return { member, key: key as Setting["key"], value };
  });
  settings.forEach(({ member, key, value }, index) => {
    const program = programOf(settings, agents, member);
    const set = sets[index]!;
    if (key === "effort" && !EFFORTS[program].includes(value)) {
      throw refuse(set, `${PROGRAM_NAMES[program]} has no effort ${value}. It takes ${EFFORTS[program].join(", ")}.`);
    }
    const models = options.offers[program]?.models;
    if (key === "model" && models?.length && !models.includes(value) && !(program === "claude" && value.startsWith("claude-"))) {
      throw refuse(set, `${PROGRAM_NAMES[program]} has no model ${value}. It lists: ${models.join(", ")}.`);
    }
  });
  return settings;
}

/** The program the member runs on after the settings: the last harness they give it, else its agent's. */
const programOf = (settings: Setting[], agents: Record<string, ResolvedAgent>, member: string): Program =>
  ([...settings].reverse().find((setting) => setting.member === member && setting.key === "harness")?.value as Program | undefined) ?? agents[member]?.program ?? "claude";

/**
 * What the settings need each program to tell: whether it is ready, for every program once a
 * harness is set, so its refusal can name those that are, and its list of models too, for the
 * program each member whose model is set runs on. A setting readSettings refuses without the
 * offers is refused here, so no program is read for it.
 */
function programsAsked(sets: string[], team: Team, agents: Record<string, ResolvedAgent>, options: Omit<SettingsOptions, "offers">): Asked {
  const settings = readSettings(sets, team, agents, { ...options, offers: {} });
  const asked: Asked = {};
  for (const { member, key } of settings) {
    if (key === "harness") for (const program of PROGRAMS) asked[program] ??= "ready";
    if (key === "model") asked[programOf(settings, agents, member)] = "models";
  }
  return asked;
}

/**
 * Reads the settings against what the programs offer. It asks `offers` only for the programs
 * programsAsked names, and asks nothing when none is named. A refusal throws a Usage, as
 * readSettings's does.
 */
export async function checkedSettings(
  sets: string[],
  team: Team,
  agents: Record<string, ResolvedAgent>,
  options: Omit<SettingsOptions, "offers">,
  offers: (asked: Asked) => Promise<Offers>,
): Promise<Setting[]> {
  const asked = programsAsked(sets, team, agents, options);
  return readSettings(sets, team, agents, { ...options, offers: Object.keys(asked).length ? await offers(asked) : {} });
}

/** Writes each setting into its member. A harness also makes the member's plain session run on that program. */
export function applySettings(team: Team, agents: Record<string, ResolvedAgent>, settings: Setting[]): void {
  for (const { member, key, value } of settings) {
    if (key === "harness") {
      team.members[member]!.harness = value as Program;
      agents[member] = { program: value as Program };
    } else team.members[member]![key] = value;
  }
}

/**
 * Reads what each asked program offers, all at once: the problem finding it or its version gives,
 * and its list of models when asked for it. A list that did not come in the harness's time limit is
 * an empty offer, read again the next time. A list that came is kept.
 */
export function offerReader(harnessOf: (program: Program) => Harness): (asked: Asked) => Promise<Offers> {
  const lists = new Map<Program, string[]>();
  const offerOf = async (program: Program, need: "ready" | "models"): Promise<{ problem?: string; models?: string[] }> => {
    const harness = harnessOf(program);
    const found = harness.find();
    if ("problem" in found) return { problem: found.problem };
    const { problem } = await harness.version(found.path);
    if (problem !== undefined) return { problem };
    if (need === "ready") return {};
    const kept = lists.get(program);
    if (kept) return { models: kept };
    try {
      const models = await harness.models();
      lists.set(program, models);
      return { models };
    } catch {
      return {};
    }
  };
  return async (asked) => {
    const programs = PROGRAMS.filter((program) => asked[program] !== undefined);
    const offers = await Promise.all(programs.map((program) => offerOf(program, asked[program]!)));
    return Object.fromEntries(programs.map((program, index) => [program, offers[index]!]));
  };
}
