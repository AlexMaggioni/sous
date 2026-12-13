// What the polling tests share: the scripted connector of test/fixtures/scripted, a trigger file of
// its triggers, the calls it logged, and a wait for a condition.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Setup } from "./part.js";

/** The scripted connector's folder, as an absolute path a trigger's connector key takes. */
export const SCRIPTED = fileURLToPath(new URL("../fixtures/scripted", import.meta.url));

/** The secret the scripted connector echoes in its error as {token}. */
export const TOKEN = "scripted-token-5f2c9a";

export interface Scripted {
  name: string;
  /** Left out, 10s. */
  poll?: string;
  /** Left out, [SCRIPTED_TOKEN]. */
  secrets?: string[];
  /** Left out, the scripted connector. */
  connector?: string;
  /** More settings, besides dir and name. */
  settings?: Record<string, unknown>;
}

/** A trigger file of scripted triggers that steer by files in `dir`. */
export function scriptedFile(dir: string, triggers: Scripted[]): string {
  const lines = ["triggers:"];
  for (const trigger of triggers) {
    lines.push(
      `  ${trigger.name}:`,
      `    connector: ${JSON.stringify(trigger.connector ?? SCRIPTED)}`,
      `    settings: ${JSON.stringify({ dir, name: trigger.name, ...trigger.settings })}`,
      `    secrets: ${JSON.stringify(trigger.secrets ?? ["SCRIPTED_TOKEN"])}`,
      `    poll: ${trigger.poll ?? "10s"}`,
      // The scripted connector knows only the poll, so its triggers report nowhere (design 3.1).
      "    report: none",
      "    workflow: build",
    );
  }
  return `${lines.join("\n")}\n`;
}

/** Each call the scripted connector logged in `dir`: its trigger, and start or end. */
export function calls(dir: string): Array<{ name: string; event: string }> {
  let text = "";
  try {
    text = readFileSync(`${dir}/calls.log`, "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name, event] = line.split(" ");
      return { name: name!, event: event! };
    });
}

/** How many calls of a trigger started. */
export const startsOf = (dir: string, name: string) => calls(dir).filter((call) => call.name === name && call.event === "start").length;

/** Waits until `check` gives true, or fails after `ms` with `what`. */
export async function until(check: () => boolean | Promise<boolean>, what: string, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) assert.fail(`Waited ${ms} ms for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Waits a short while, for a call the part should not start to show if it did. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

/** Turns the named triggers on. */
export async function turnOn(s: Setup, names: string[]): Promise<void> {
  const answer = await s.call("POST", ["on"], { body: { project: s.project, names } });
  assert.deepEqual(answer, { status: 200, json: { names } });
}

/** Sets the clock and ticks the part once. */
export async function tickAt(s: Setup, at: Date): Promise<void> {
  s.clock.now = at;
  await s.part.tick!();
}
