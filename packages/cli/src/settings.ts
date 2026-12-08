// The settings of a run's members: each --set of sous run and sous resume, read against the team
// and then written into it. It decides from what it is given.

import { Usage } from "./errors.js";
import type { ResolvedAgent } from "./store.js";
import type { Team } from "./workflow.js";

/** The effort levels each program takes, as the harnesses check them. */
const EFFORTS: Record<ResolvedAgent["program"], string[]> = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["none", "minimal", "low", "medium", "high", "xhigh"],
};

/** The team's member names, for a text that lists them. */
export const membersOf = (team: Team) => Object.keys(team.members).join(", ");

/** One --set: a member's effort or model. */
export interface Setting {
  member: string;
  key: "effort" | "model";
  value: string;
}

/** Reads each --set <member>.<key>=<value>, and refuses one that names no member, setting or level. */
export function readSettings(sets: string[], team: Team, agents: Record<string, ResolvedAgent>): Setting[] {
  return sets.map((set) => {
    const match = /^([^.=]+)\.([^=]+)=(.+)$/.exec(set);
    if (!match) throw new Usage(`--set ${set}: write it as <member>.effort=<level> or <member>.model=<name>.`);
    const [, member, key, value] = match as unknown as [string, string, string, string];
    if (!Object.hasOwn(team.members, member)) throw new Usage(`--set ${set}: the run has no member ${member}. Its members: ${membersOf(team)}.`);
    if (key !== "effort" && key !== "model") throw new Usage(`--set ${set}: ${key} is not a setting. Set effort or model.`);
    const program = agents[member]?.program ?? "claude";
    if (key === "effort" && !EFFORTS[program].includes(value)) {
      throw new Usage(`--set ${set}: ${program === "claude" ? "Claude Code" : "Codex"} has no effort ${value}. It takes ${EFFORTS[program].join(", ")}.`);
    }
    return { member, key, value };
  });
}

export function applySettings(team: Team, settings: Setting[]): void {
  for (const { member, key, value } of settings) team.members[member]![key] = value;
}
