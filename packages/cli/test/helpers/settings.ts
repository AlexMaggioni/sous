// What the settings tests share: lists of models, the settings checkedSettings reads against them,
// the programs it asks, and the text of a refusal.

import assert from "node:assert/strict";
import { Usage } from "../../src/errors.js";
import { checkedSettings, type Asked, type Offers, type Setting } from "../../src/settings.js";
import type { ResolvedAgent } from "../../src/store.js";
import type { Team } from "../../src/workflow.js";

/** A list of models for Claude Code and one for Codex, as offerReader gives them. */
export const OFFERS: Offers = { claude: { models: ["default", "sonnet", "opus", "haiku"] }, codex: { models: ["gpt-6", "gpt-6-luna"] } };

type Options = Parameters<typeof checkedSettings>[3];

/** The settings checkedSettings reads when the programs it asks offer `offers`. */
export function settingsWith(sets: string[], team: Team, agents: Record<string, ResolvedAgent>, { offers, ...options }: Options & { offers: Offers }): Promise<Setting[]> {
  return checkedSettings(sets, team, agents, options, async () => offers);
}

/** What checkedSettings asks the programs for these settings, or {} when it asks none. Every program offers no problem and no list. */
export async function askedOf(sets: string[], team: Team, agents: Record<string, ResolvedAgent>, options: Options): Promise<Asked> {
  let asked: Asked = {};
  await checkedSettings(sets, team, agents, options, async (got) => {
    asked = got;
    return { claude: {}, codex: {} };
  });
  return asked;
}

/** The text of the Usage that `run` rejects with, as checkedSettings refuses a setting. */
export async function refusal(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof Usage, `a Usage, not ${String(error)}`);
    return error.message;
  }
  return "nothing was refused";
}
