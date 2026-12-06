import type { Run, TellRequest } from "../api/contract.ts";
import { teamOf } from "./entry.tsx";

// Who the box writes to: E's recipients(), the order a pick keeps, and @everyone (DESIGN.md section
// 11). The team here is entry.tsx teamOf, E's members() without setup and the overseer (Q8), so
// neither is in the @ list or in @everyone.

/** The chip that stands for every member of the team. */
export const EVERYONE = "everyone";

/** E's recipients() before the person picks: the asker of the oldest need, else the holder unless it is setup, else the first member. */
export function defaultRecipients(run: Run): string[] {
  const team = teamOf(run);
  const holder = run.holder?.member;
  const first = run.needs[0]?.member ?? (holder && team.includes(holder) ? holder : undefined) ?? team[0];
  return first ? [first] : [];
}

/**
 * E's pickMention order. Everyone replaces the chips. Any other pick removes everyone and comes
 * after the chips already there, once.
 */
export function withPick(list: string[], name: string): string[] {
  if (name === EVERYONE) return [EVERYONE];
  const kept = list.filter((each) => each !== EVERYONE);
  return kept.includes(name) ? kept : [...kept, name];
}

/** E's placeholderFor: the chips' names, or how to pick one. */
export function placeholderFor(list: string[]): string {
  if (!list.length) return "Type @ to pick who gets it";
  return `Write to ${list.includes(EVERYONE) ? EVERYONE : list.join(" and ")}`;
}

/**
 * The tell of a message to the chips. Everyone is every member of the team, in team order. One
 * member is a tell with `member`, and two or more a tell with `members`, which sous serve writes
 * as one grouped message (B3).
 */
export function tellOf(run: Run, list: string[], text: string): TellRequest {
  const targets = list.includes(EVERYONE) ? teamOf(run) : list;
  return targets.length === 1 ? { text, member: targets[0] } : { text, members: targets };
}
