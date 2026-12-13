// An agent's avatar: a shape and a color from a small muted palette, in the order of the page's
// mock E. pickAvatar picks both from the agent's name with E's own hash, so an agent with no avatar
// line looks the same on every page and in every run. readAvatar reads an agent file's avatar line
// and picks each key the line leaves out or gets wrong. Carried from sous 0.2.0's packages/cli/src/avatar.ts.

import type { Avatar, Color, Shape } from "@sous-run/sdk";

/** The shapes, in E's order. */
const SHAPES: readonly Shape[] = ["circle", "square", "hex", "blob", "drop"];

/** The seven colors pickAvatar picks from, in E's order. */
const PICKED: readonly Color[] = ["sage", "lavender", "teal", "rose", "olive", "sand", "slate"];

/** Every color an avatar line may name: the picked ones and stone, which only a line chooses. */
const COLORS: readonly Color[] = [...PICKED, "stone"];

/** E's pickAvatar: a shape and one of the seven picked colors, from a hash of the name. */
export function pickAvatar(name: string): Avatar {
  let hash = 7;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return { shape: SHAPES[hash % SHAPES.length]!, color: PICKED[(hash >>> 4) % PICKED.length]! };
}

/** Which keys of an avatar sous picked from the agent's name, since the line left them out or got them wrong. */
export interface Picked {
  shape: boolean;
  color: boolean;
}

const BOTH: Picked = { shape: true, color: true };

/**
 * The avatar of an agent file's avatar line, `value`, for the agent `name`, which keys of it sous
 * picked, and the problems of the line. A missing line gives pickAvatar(name). A missing key is
 * picked from the name. A key with a wrong value is picked too, and gives a problem such as `avatar
 * color "pink" is not one of sage, ..., stone.` A value that is no object gives `avatar must be {
 * shape, color }.` and both keys picked.
 */
export function readAvatar(value: unknown, name: string): { avatar: Avatar; picked: Picked; problems: string[] } {
  const picked = pickAvatar(name);
  if (value === undefined) return { avatar: picked, picked: BOTH, problems: [] };
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { avatar: picked, picked: BOTH, problems: ["avatar must be { shape, color }."] };
  const line = value as Record<string, unknown>;
  const problems: string[] = [];
  for (const key of Object.keys(line)) if (key !== "shape" && key !== "color") problems.push(`avatar has an unknown key \`${key}\`. It takes shape, color.`);
  const key = <T extends string>(field: "shape" | "color", allowed: readonly T[]): T | undefined => {
    const given = line[field];
    if (given === undefined) return undefined;
    if (allowed.includes(given as T)) return given as T;
    problems.push(`avatar ${field} "${String(given)}" is not one of ${allowed.join(", ")}.`);
    return undefined;
  };
  const shape = key("shape", SHAPES);
  const color = key("color", COLORS);
  return { avatar: { shape: shape ?? picked.shape, color: color ?? picked.color }, picked: { shape: shape === undefined, color: color === undefined }, problems };
}
