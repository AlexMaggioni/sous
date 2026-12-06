// An agent's avatar: a shape and a color from a small muted palette. The shapes and colors are
// mock E's, in its order. pickAvatar picks both from the agent's name with E's own hash, so an
// agent with no avatar line looks the same on every page and in every run.

import type { Avatar, Color, Shape } from "@sous-run/view";

/** The shapes, in E's order. */
const SHAPES: readonly Shape[] = ["circle", "square", "hex", "blob", "drop"];

/** The seven colors pickAvatar picks from, in E's order. */
const PICKED: readonly Color[] = ["sage", "lavender", "teal", "rose", "olive", "sand", "slate"];

/** Every color an avatar line may name: the picked ones and stone, which only a line chooses. Stage 3's readAvatar checks a line against it. */
const COLORS: readonly Color[] = [...PICKED, "stone"];

/** E's pickAvatar: a shape and one of the seven picked colors, from a hash of the name. */
export function pickAvatar(name: string): Avatar {
  let hash = 7;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return { shape: SHAPES[hash % SHAPES.length]!, color: PICKED[(hash >>> 4) % PICKED.length]!, picked: { shape: true, color: true } };
}
